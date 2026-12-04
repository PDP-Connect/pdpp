// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 5.8: implementations treat an unrecognized view URI as an opaque identifier.
//
// The AS half is judged at issuance (AS-13). A resource server meets a view only on an
// owner-token current-capability read, since a client-token read rejects `view` outright.
// The control reads the view name the RS itself publishes. The test then names a URI
// that merely contains that name. An RS that parses or prefix-matches the identifier
// serves the real view for it. An RS that ignores the unknown view serves the whole
// stream. Either way the read is answered where it should have been refused.

import { errorBody, requestCore } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, pass, unverified } from "../harness/runner.ts";

interface Published {
  readonly views?: readonly { readonly id?: unknown }[];
}

export const VIEW_URI_RESOURCE_SERVER_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-14/owner-view-uri-is-opaque",
    requirementId: "RS-14",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner read that names an unrecognized view URI is refused, even when the URI contains the id of a view the RS publishes, while the published id itself is served.",
    async run({ adapter, streams, path }) {
      const owner = await adapter.ownerToken();
      const [stream] = streams;
      if (!(owner && stream)) {
        return unverified("Requires an owner token and a seeded stream.");
      }
      const query = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};
      const metadata = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}`), {
        token: owner,
        query,
      });
      const published = (metadata.json as Published | null)?.views?.find(({ id }) => typeof id === "string" && id);
      if (metadata.status !== 200 || typeof published?.id !== "string") {
        return unverified("The owner stream metadata publishes no view to test against.");
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const control = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, view: published.id },
      });
      if (control.status !== 200) {
        return unverified(
          `The RS publishes view '${published.id}' but did not serve an owner read that names it (${control.status}), so there is no control for the opaque URI.`
        );
      }
      const opaque = `https://pdpp.dev/views/${published.id}/v2#${published.id}`;
      const response = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, view: opaque },
      });
      const evidence = [control.evidence, response.evidence];
      if (response.status >= 200 && response.status < 300) {
        return fail(
          `An owner read naming the unrecognized view URI '${opaque}' was served (${response.status}). Core Section 5: implementations MUST treat unrecognized view URIs as opaque identifiers. The URI merely contains the published id '${published.id}', so the RS either resolved a parsed identifier or ignored an unknown view.`,
          evidence
        );
      }
      // Core names no status or error code for an unknown view, so any 4xx with a
      // structured error code is an opacity refusal. 401, 403 and 429 say nothing
      // about the view, and an unstructured or 5xx answer is no refusal. A refusal
      // also means little unless the published view still works afterwards in the
      // same session.
      const code = errorBody(response)?.code;
      const refusedAsUnknownView =
        response.status >= 400 &&
        response.status < 500 &&
        ![401, 403, 429].includes(response.status) &&
        typeof code === "string" &&
        code !== "";
      if (!refusedAsUnknownView) {
        return unverified(
          `The unrecognized view URI was answered ${response.status} without a structured 4xx error refusal (other than 401, 403 or 429), so it is not shown to have been refused as an unknown view.`,
          evidence
        );
      }
      const after = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, view: published.id },
      });
      evidence.push(after.evidence);
      return after.status === 200
        ? pass(evidence)
        : unverified(
            `The refusal was structured, but the published view '${published.id}' no longer serves in the same session (${after.status}), so the refusal is not isolated from a session-wide failure.`,
            evidence
          );
    },
  },
];
