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

import type { PdppResponse } from "../harness/http.ts";
import { errorBody, requestCore } from "../harness/http.ts";
import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

interface Published {
  readonly views?: readonly { readonly id?: unknown }[];
}

/** A view-specific refusal: a structured 4xx, which is never a 401, 403 or 429 (they say nothing about the view). */
function viewRefusal(response: PdppResponse): { status: number; code: string } | undefined {
  const code = errorBody(response)?.code;
  return response.status >= 400 &&
    response.status < 500 &&
    ![401, 403, 429].includes(response.status) &&
    typeof code === "string" &&
    code !== ""
    ? { status: response.status, code }
    : undefined;
}

/** A decoded list read: a 200 whose body carries a `data` array, not a bare status. */
const servesList = (response: PdppResponse): boolean =>
  response.status === 200 && Array.isArray((response.json as { data?: unknown } | null)?.data);

function missingPublishedViewRead(status: number, text: string, evidence?: readonly Evidence[]) {
  return status >= 400 && status < 500 && !isProductAnswerNonDecision(status)
    ? notRun(reason.productAnswered("owner-read.published-view", text), evidence)
    : inconclusive(text, evidence);
}

/** `base` with a counter added until no published id equals it, so the candidate is unrecognized by construction. */
function unpublished(base: string, publishedIds: readonly string[], contains = false): string {
  const clash = (name: string) => publishedIds.some((id) => (contains ? name.includes(id) : name === id));
  let candidate = base;
  for (let count = 2; clash(candidate); count += 1) {
    candidate = `${base}-${count}`;
  }
  return candidate;
}

export const VIEW_URI_RESOURCE_SERVER_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-14/owner-view-uri-is-opaque",
    requirementId: "RS-14",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner read that names an unrecognized view URI is refused as a plain unknown view id is, even when the URI contains the id of a view the RS publishes (the published id itself is served when the RS publishes one).",
    async run({ adapter, streams, path }) {
      const owner = await adapter.ownerToken();
      const [stream] = streams;
      if (!(owner && stream)) {
        return owner
          ? notRun(reason.fixture("seeded-stream-with-published-view", "Requires an owner token and a seeded stream."))
          : notRun(reason.control("ownerToken", "Requires an owner token and a seeded stream."));
      }
      const query = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};
      const metadata = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}`), {
        token: owner,
        query,
      });
      const publishedIds = ((metadata.json as Published | null)?.views ?? []).flatMap(({ id }) =>
        typeof id === "string" && id ? [id] : []
      );
      // Core 5 makes views optional: with none published there is no served control, and opacity is judged by
      // comparing the refusal of a view URI with the refusal of a plain unknown view id.
      const publishedId = publishedIds[0];
      if (metadata.status !== 200) {
        return notRun(reason.input("capability:views", "The owner stream metadata was not readable."));
      }
      const published = { id: publishedId ?? "view" };
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const control =
        publishedId === undefined
          ? undefined
          : await requestCore(adapter.baseUrl, recordsPath, {
              token: owner,
              query: { ...query, view: publishedId },
            });
      if (control && !servesList(control)) {
        return missingPublishedViewRead(
          control.status,
          `The RS publishes view '${published.id}' but did not serve an owner read that names it as a list (${control.status}), so there is no control for the opaque URI.`
        );
      }
      const opaque = unpublished(`https://pdpp.dev/views/${published.id}/v2#${published.id}`, publishedIds);
      const response = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, view: opaque },
      });
      const evidence = control ? [control.evidence, response.evidence] : [response.evidence];
      if (response.status >= 200 && response.status < 300) {
        const verdict = fail(
          `An owner read naming the unrecognized view URI '${opaque}' was served (${response.status}). Core Section 5: implementations MUST treat unrecognized view URIs as opaque identifiers. The URI merely contains the published id '${published.id}', so the RS either resolved a parsed identifier or ignored an unknown view.`,
          evidence
        );
        return { ...verdict, byRecord: { "5.8-4-rs": verdict } };
      }
      // Core names no status or error code for an unknown view, so any 4xx with a
      // structured error code is a refusal. 401, 403 and 429 say nothing about the
      // view, and an unstructured or 5xx answer is no refusal.
      const refusal = viewRefusal(response);
      if (!refusal) {
        return inconclusive(
          `The unrecognized view URI was answered ${response.status} without a structured 4xx error refusal (other than 401, 403 or 429), so it is not shown to have been refused as an unknown view.`,
          evidence
        );
      }
      // A refusal alone does not show the URI was opaque: a server that parsed it and rejected a part
      // answers with a structured 4xx too. An opaque server refuses a plain unknown id the same way.
      const plain = unpublished("unpublished-view", publishedIds, true);
      const plainResponse = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, view: plain },
      });
      evidence.push(plainResponse.evidence);
      const plainRefusal = viewRefusal(plainResponse);
      if (!plainRefusal) {
        return inconclusive(
          `A plain unknown view id '${plain}' was answered ${plainResponse.status} without a structured 4xx refusal, so there is no unknown-view answer to compare the URI's refusal against.`,
          evidence
        );
      }
      if (plainRefusal.status !== refusal.status || plainRefusal.code !== refusal.code) {
        const verdict = fail(
          `The unrecognized view URI '${opaque}' was refused ${refusal.status} ${refusal.code}, but a plain unknown view id '${plain}' was refused ${plainRefusal.status} ${plainRefusal.code}. Core Section 5: implementations MUST treat unrecognized view URIs as opaque identifiers; answering them differently shows the URI was parsed rather than treated as an unknown name.`,
          evidence
        );
        return { ...verdict, byRecord: { "5.8-4-rs": verdict } };
      }
      if (!control) {
        const verdict = pass(evidence);
        return { ...verdict, byRecord: { "5.8-4-rs": verdict } };
      }
      const after = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, view: published.id },
      });
      evidence.push(after.evidence);
      const verdict = servesList(after)
        ? pass(evidence)
        : missingPublishedViewRead(
            after.status,
            `The refusal was structured, but the published view '${published.id}' no longer serves a list in the same session (${after.status}), so the refusal is not isolated from a session-wide failure.`,
            evidence
          );
      return { ...verdict, byRecord: { "5.8-4-rs": verdict } };
    },
  },
];
