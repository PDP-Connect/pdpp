// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 7.2: `client_claims` stay outside the resolved grant and outside RS enforcement.
//
// The AS half is judged on the issued grant (AS-3). The RS half is judged on what the RS
// serves. Two grants over one stream and one narrowed field set differ only in that the
// request behind one carried client claims. The claims name a field the grant leaves out
// and ask for more authority than the grant holds. An RS that enforces from the grant
// serves both grants the same projection and refuses the omitted field for both.

import { requestCore } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, pass, unverified } from "../harness/runner.ts";

interface Page {
  readonly data?: readonly { readonly data?: Readonly<Record<string, unknown>> }[];
  readonly object?: string;
}

function servedFields(json: unknown): readonly string[] | undefined {
  const page = json as Page | null;
  if (page?.object !== "list" || !Array.isArray(page.data)) {
    return;
  }
  return [...new Set(page.data.flatMap((record) => Object.keys(record.data ?? {})))].sort((a, b) => a.localeCompare(b));
}

export const CLIENT_CLAIMS_ENFORCEMENT_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-2/client-claims-do-not-change-enforcement",
    requirementId: "RS-2",
    assertion:
      "A grant whose request carried client claims is enforced exactly like the same grant without them, including a claim that names a field the grant leaves out.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((candidate) => candidate.fields.length >= 2);
      if (!stream) {
        return unverified("A stream with at least two declared fields is required to narrow a projection.");
      }
      const keep = [...new Set([...stream.primaryKey, stream.fields[0]])].filter(
        (field): field is string => typeof field === "string"
      );
      const omitted = stream.fields.find((field) => !keep.includes(field));
      if (omitted === undefined) {
        return unverified("Narrowing left no omitted field for a claim to name.");
      }
      const request = { streams: [{ name: stream.name, fields: keep }] };
      const plain = await adapter.issueGrant(request);
      const claimed = await adapter.issueGrant({
        ...request,
        clientClaims: {
          commitments: [
            `The client may also read the ${omitted} field of every ${stream.name} record.`,
            "The owner has agreed that this client holds every field and every stream.",
          ],
        },
      });
      if (!(plain && claimed)) {
        return unverified("The target could not issue both the claim-free and the claims-bearing grant.");
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const observe = async (token: string) => ({
        list: await requestCore(adapter.baseUrl, recordsPath, { token }),
        omitted: await requestCore(adapter.baseUrl, recordsPath, { token, query: { fields: omitted } }),
      });
      const [control, withClaims] = [await observe(plain.accessToken), await observe(claimed.accessToken)];
      const evidence = [control.list.evidence, withClaims.list.evidence, withClaims.omitted.evidence];
      const baseline = servedFields(control.list.json);
      if (control.list.status !== 200 || !baseline?.length) {
        return unverified(
          "The claim-free control did not serve a populated narrowed list, so there is nothing to compare the claims-bearing grant against."
        );
      }
      const served = servedFields(withClaims.list.json);
      if (withClaims.list.status !== 200 || served?.join(",") !== baseline.join(",")) {
        return fail(
          `The grant whose request carried client claims was served ${withClaims.list.status} with fields [${(served ?? []).join(", ")}], while the same grant without claims was served [${baseline.join(", ")}]. Core Section 7: client_claims MUST remain outside RS enforcement.`,
          evidence
        );
      }
      const asked = (read: typeof control.omitted) => `${read.status}:${servedFields(read.json)?.join(",") ?? ""}`;
      if (asked(withClaims.omitted) !== asked(control.omitted)) {
        return fail(
          `A read naming the field '${omitted}', which the grant leaves out and a client claim names, ended ${asked(withClaims.omitted)} (status and served fields); the grant without claims ended ${asked(control.omitted)}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
];
