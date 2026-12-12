// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client duties of Core Section 9 (lines 2616-2653) as held-data family cases.

import { isDeepStrictEqual } from "node:util";
import type { ClientRequest, SyncRecord } from "../harness/client-adapter.ts";
import type { HeldDataFamily } from "../harness/families/held-data.ts";
import type { ConformanceCase, FamilyCase } from "../harness/runner.ts";
import { pass } from "../harness/runner.ts";
import type { AssertionEvidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { CLIENT_CASES } from "./client.ts";
import { CLIENT_DISCONNECT_FAMILY_CASES, CLIENT_DISCONNECT_OFFER_CASE } from "./client-disconnect.ts";
import { cursorContext, requestAfter, sameObservedGrant } from "./client-observation.ts";
import type { FreshnessEntries } from "./client-records.ts";
import { HOSTED_PROVENANCE_SOURCE, INSTANCE, observeQueryLocalClaims } from "./client-records.ts";
import { finishHeldDataScenario } from "./held-data.ts";
import { legacyFamilyCase, PEER_LOG } from "./held-data-family-legacy.ts";
import type { HeldDataLabel } from "./held-data-family-records.ts";
import { heldDataRecords } from "./held-data-family-records.ts";
import { CLIENT_RECOVERY_GRANT_IDS, LIFECYCLE_WIRE_OBSERVATION_CASES } from "./lifecycle-wire-observation.ts";

const STREAM = "fixture_stream";
const MATRIX_SCOPED_CASES = new Set([
  "CL-2/grant-revocation-stops-further-requests",
  "CL-3/forwards-cursors-as-opaque-values",
  "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition",
]);
/** Cases whose pass-through path observes only the hosted service's part of the provenance duty (Core line 2627). */
const SERVICE_PART_CASES = new Set([
  "CL-8/reads-source-kind-from-grant",
  "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy",
]);
const legacy = (caseId: string): ConformanceCase => {
  const found = CLIENT_CASES.find((candidate) => candidate.caseId === caseId);
  if (!found) {
    throw new Error(`No client case ${caseId}`);
  }
  return found;
};

/**
 * Legacy client oracle → the Section 9 client item it observes.
 *
 * A label may name several records with `A+B`: the case on that row then cites every named record,
 * and because its one scripted verdict judges each of them (`CASE_JUDGEMENTS`), that verdict decides
 * each one. Adding a record this way changes no case logic — it links a duty an existing case already
 * judges on observed wire evidence to the record that states it.
 */
const BINDINGS: readonly (readonly [HeldDataLabel, string, { reader?: "authorization-result" }?])[] = [
  // 5.10-1: the request adds no declaration URI or source authority to the source it was given.
  ["CL-1+5.10-1", "CL-1/authorization-request-names-only-the-accepted-source"],
  ["5.8-4-cl", "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier"],
  // S10-revocation-22: a grant_revoked error stops further requests; the case sends one request and no retry.
  ["CL-2+S10-revocation-22", "CL-2/grant-revocation-stops-further-requests"],
  // 8.12-1: a cursor is forwarded as received, never parsed or constructed.
  ["CL-3a+8.12-1", "CL-3/forwards-cursors-as-opaque-values"],
  // 4.4-13: next_cursor and changes_since are different token spaces.
  ["CL-3b+4.4-13", "CL-3/changes-since-does-not-reuse-next-cursor"],
  ["CL-4", "CL-4/stores-terminal-next-changes-since"],
  // 8.12-13: a 410 `cursor_expired` restarts from `beginning`. 4.4-12: after the cursor expires the client starts again from `beginning`.
  ["CL-5a+8.12-13+4.4-12", "CL-5/full-resync-after-cursor-expired"],
  ["CL-5a", "CL-5/endpoint-cursor-expiry-also-full-resyncs"],
  // 4.4-9: a completed beginning session replaces the copy synchronized under that context.
  ["CL-5b+4.4-9", "CL-5/beginning-session-replaces-the-stored-copy"],
  ["CL-5c", "CL-5/sync-record-replaces-fields-and-preserves-null"],
  // 8.16-1: an unrecognized error code stays opaque behind the actual HTTP status.
  ["CL-7a+8.16-1", "CL-7/unknown-error-code-keeps-http-status-authoritative"],
  // 8.16-2 and CL-7c: a recognized error.type refines only when compatible; an incompatible code leaves the 403 outcome unchanged.
  ["CL-7b+CL-7c+8.16-2", "CL-7/status-incompatible-code-does-not-override-status"],
  ["CL-7b", "CL-7/unknown-error-code-preserves-bearer-challenge"],
  // 8.16-4: unknown error identifiers do not cause a parse failure.
  ["CL-7d+8.16-4", "CL-7/unknown-error-identifiers-do-not-break-parser"],
  ["CL-8a", "CL-8/reads-source-kind-from-grant"],
  ["CL-8b", "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy"],
  // S10-revocation-21: a 401 invalid_token stops use of that access token on a later read.
  ["CL-9a+S10-revocation-21", "CL-9/later-read-stops-using-invalid-token"],
  // CL-10a: a record is identified by its `instance_id` and `id` together.
  // 4.4-8: a tombstone for a record it does not hold is a no-op. 4.6-11: a record is identified by
  // its instance_id and id together. The case serves a tombstone for an unheld pair and checks the
  // copy is untouched, then removes exactly the held pair, so it observes both records.
  ["CL-10b+CL-10a+4.4-8+4.6-11", "CL-10/tombstone-matches-instance-and-record"],
  ["CL-11a", "CL-11/empty-results-and-record-misses-stay-query-local"],
  // 8.4-2: support for a type is established before the client requests it.
  ["CL-12+8.4-2", "CL-12/requests-detail-type-only-after-metadata-establishes-support"],
  // 7.3-8: unable to obtain or interpret the result, the client does not request disclosure.
  ["CL-13a+7.3-8", "CL-13/uninterpretable-grant-prevents-disclosure-request"],
  ["CL-13a", "CL-13/refresh-disclosure-requires-an-interpretable-result", { reader: "authorization-result" }],
  ["CL-13a", "CL-13/multi-grant-disclosure-requires-an-interpretable-grant", { reader: "authorization-result" }],
  [
    "CL-13a",
    "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant",
    { reader: "authorization-result" },
  ],
  // 7.3-6: the client inspects the issued result before it requests record disclosure.
  ["CL-13a+7.3-6", "CL-13/disclosure-requests-follow-the-issued-result"],
  ["CL-13b", "CL-13/authorization-is-not-inferred-from-token-syntax"],
  // 4.3-4: a projected data object is not validated as though it were the full stream record.
  ["CL-14+4.3-4", "CL-14/accepts-projected-record-against-full-schema"],
  // CL-15a: unrecognized members of a Core-defined object are ignored. 8.6-1: the same for a Section 8 endpoint's reply.
  ["CL-15b+CL-15a+8.6-1", "CL-15/ignores-list-and-record-response-extensions"],
  // 4.7-31: an item whose type is not implemented or whose attester.role is not recognised is ignored.
  ["CL-16b+4.7-31", "CL-16/ignores-unknown-evidence-type-and-role"],
  // 4.7-12: the evidence URI is not retrieved unless the profile defines retrieval for it.
  ["CL-16c+4.7-12", "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition"],
  // 4.7-9: an unverifiable binding attests only detached field values, not where the record came from.
  ["CL-16d+4.7-9", "4.7-9/unverifiable-binding-supplies-no-provenance"],
  // 4.7-10: delivery is not verification, and no Core member asserts that an item is verified.
  // CL-16a: an evidence item that does not verify is treated as absent, so its self-asserted claim is not relied on.
  ["CL-16f+4.7-10+CL-16a", "4.7-10/delivered-evidence-is-not-verification"],
  // 6.8-4: no processing permission is requested that the AS does not advertise.
  ["CL-18+6.8-4", "CL-18/unadvertised-permission-not-requested"],
  // 6.6-1 and 6.L1091-1-m: a purpose code of the client's own comes with a nonempty description for the owner.
  ["CL-27+6.6-1+6.L1091-1-m+6.6-1-y", "CL-27/custom-purpose-request-includes-owner-description"],
  // 8.5-10 and 8.L2054d: the issuer is retained with each grant, not inferred from its identifiers or token.
  ["CL-28+8.5-10+8.L2054d", "CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant"],
  ["CL-28+8.5-10+8.L2054d", "CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant"],
  ["CL-28+8.5-10+8.L2054d", "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant"],
  ["CL-32a", "CL-32/pins-http-version-on-record-read"],
  // 8.17-15: a success is used only when it carries exactly one matching `PDPP-Version`.
  ["CL-32a+8.17-15", "CL-32/rejects-unconfirmed-http-version-on-record-read"],
  ["CL-32a", "CL-32/confirms-only-the-exact-http-version-identifier"],
  // 8.17-19: one identifier throughout a pagination or synchronization session.
  ["CL-32a+8.17-19", "CL-32/pins-http-version-through-sync-pagination"],
  // 8.17-16 and 8.L2488c: a failed version check is a protocol failure whose data is not used.
  ["CL-32a+8.17-16+8.L2488c", "CL-32/refuses-data-from-unconfirmed-http-version"],
  ["CL-32b+8.5-7", "CL-32/version-looking-query-base-does-not-select-the-http-contract"],
  ["CL-33a", "CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure"],
  // 3.0-2: a token is not transferred, and no ungranted party exercises it.
  ["3.0-2a", "3.0-2/token-is-not-given-to-the-application"],
  ["3.0-2b", "3.0-2/ungranted-caller-cannot-exercise-the-token"],
  // 6.7-4: an unrecognized source.kind is not treated as either known value.
  ["6.7-4", "CL-8/unrecognized-source-kind-is-not-normalised"],
  // 8.L2232b: clients branch on a warning's code, not its message text.
  ["8.L2232b", "8.L2232-1/client-branches-on-warning-code-not-message-text"],
  ["5.4-5", "5.4-5/client-does-not-override-display-descriptions"],
  ["6.15-15", "6.15-15/job-sufficiency-depends-on-returned-records"],
  ["4.11-3", "4.11-3/accepts-redacted-reference-in-place"],
  ["8.5-6", "8.5-6/metadata-is-obtained-without-version-negotiation"],
  ["S12-extensions-3", "12.4-3/resource-metadata-unknown-capability-is-ignored"],
  ["S12-extensions-3", "12.4-3/authorization-server-metadata-unknown-capability-is-ignored"],
];

const copyData = (rows: readonly SyncRecord[], id: string) => {
  const row = rows.find((candidate) => candidate.id === id && candidate.instance_id === "instance-a");
  return row && "data" in row ? row.data : undefined;
};

/** CL-5c for every returned record from any read (Core line 410): an ordinary page read replaces, never merges. */
const ordinaryReadReplaces: FamilyCase<"heldData"> = {
  caseId: "CL-5/ordinary-read-record-replaces-fields-and-preserves-null",
  family: "heldData",
  requirements: heldDataRecords("CL-5c"),
  async run(family: HeldDataFamily) {
    const client = await family.openClient({ caseId: ordinaryReadReplaces.caseId, requirementId: "CL-5c" });
    return finishHeldDataScenario(
      () => client.fixture.close(),
      async () => {
        const reads = [{ title: "First", note: "Old" }, { title: "Second", note: null }, { title: "Third" }] as const;
        const exchanges: AssertionEvidence[] = [];
        const projectedFields = Object.keys(reads[0]);
        let baseline: ClientRequest | undefined;
        for (const data of reads) {
          client.fixture.configure({
            kind: "page",
            records: [{ id: "row-a", instance_id: "instance-a", data }],
          });
          const start = client.fixture.requestLog().length;
          // biome-ignore lint/performance/noAwaitInLoops: each read must complete before the next page is configured.
          const read = await client.ordinaryRead(STREAM);
          const request = requestAfter(client, start).find(
            ({ method, path, responseStatus }) =>
              method === "GET" && path.endsWith(`/streams/${STREAM}/records`) && responseStatus === 200
          );
          if (!(read.ok && request)) {
            return {
              outcome: "inconclusive",
              reason: reason.rerun("A completed ordinary read for each projected record variant."),
            };
          }
          baseline ??= request;
          if (
            !isDeepStrictEqual(cursorContext(baseline), cursorContext(request)) ||
            sameObservedGrant(client, baseline, request) !== true
          ) {
            return {
              outcome: "not-run",
              reason: reason.fixture(
                "same-grant-and-projection",
                "Ordinary reads under the same grant and field projection."
              ),
            };
          }
          const copy = copyData(await client.ordinaryCopy(STREAM), "row-a");
          if (!copy) {
            return {
              outcome: "not-run",
              reason: reason.fixture("ordinary-read-copy", "A stored ordinary-read copy of the sampled record."),
            };
          }
          const projection = Object.fromEntries(
            Object.entries(copy).filter(([field]) => projectedFields.includes(field))
          );
          const replaced = isDeepStrictEqual(projection, data);
          const readback = {
            source: PEER_LOG,
            observation: replaced
              ? "The stored copy matched the fields in the sampled projection."
              : "The readback for the sampled projection differed from the response.",
          };
          if (!replaced) {
            return {
              outcome: "fail",
              detail: "The stored copy did not replace the sampled projection, including an absent or null field.",
              evidence: [readback, ...exchanges],
            };
          }
          exchanges.push(readback, {
            source: "Captured peer exchange",
            observation: "The ordinary records request returned HTTP 200 in the observed grant and query context.",
          });
        }
        return {
          outcome: "pass",
          evidence: [
            { source: PEER_LOG, observation: "All three ordinary reads replaced the sampled projection." },
            ...exchanges,
          ],
        };
      }
    );
  },
};

/** Freshness as the server reports it at the hour boundary the response was built in, then long ago, then never. */
const contrastingFreshness = (): readonly FreshnessEntries[] => [
  [{ instance_id: INSTANCE, last_success_at: new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS).toISOString() }],
  [
    { instance_id: INSTANCE, last_success_at: "2020-01-01T00:00:00.000Z" },
    { instance_id: "instance-never-collected", last_success_at: null },
  ],
];
const HOUR_MS = 3_600_000;

const absenceControl = legacy("CL-11/empty-results-and-record-misses-stay-query-local");
const sourceAbsenceCase = legacyFamilyCase({
  requirements: heldDataRecords("8.11-1"),
  legacy: {
    caseId: "CL-11/absence-and-completeness-stay-query-local",
    requirementId: "CL-11",
    assertion: absenceControl.assertion,
    observation: { kind: "adapter-observed" },
    async run(context) {
      const control = await absenceControl.run(context);
      if (control.outcome !== "pass") {
        return control;
      }
      // The suite's own peer serves the same terminal list, miss and tombstone under contrasting freshness: one
      // instance last confirmed recently, one long ago and one never. The caller's claims must not follow either.
      const evidence = [...(control.evidence ?? [])];
      for (const freshness of contrastingFreshness()) {
        // biome-ignore lint/performance/noAwaitInLoops: each contrast is its own peer session.
        const observed = await observeQueryLocalClaims(context.client, freshness);
        if (observed.outcome !== "pass") {
          return observed;
        }
        evidence.push(...(observed.evidence ?? []));
      }
      return pass(evidence);
    },
  },
});

const recoveryConstruction = LIFECYCLE_WIRE_OBSERVATION_CASES.find(
  ({ caseId }) => caseId === "CL-21/observed-client-recovery-request-carries-only-the-recovery-detail"
);
if (!recoveryConstruction) {
  throw new Error("The client recovery construction case is missing.");
}

export const HELD_DATA_CLIENT_CASES: readonly FamilyCase<"heldData">[] = [
  ...BINDINGS.map(([id, caseId, client]) =>
    legacyFamilyCase({
      client,
      legacy: legacy(caseId),
      requirements: heldDataRecords(id),
      ...(MATRIX_SCOPED_CASES.has(caseId) && { matrixScope: true }),
      ...(SERVICE_PART_CASES.has(caseId) && { servicePartSource: HOSTED_PROVENANCE_SOURCE }),
    })
  ),
  sourceAbsenceCase,
  legacyFamilyCase({ legacy: recoveryConstruction, requirements: heldDataRecords("7.22-2+7.22-2b") }),
  legacyFamilyCase({ legacy: CLIENT_RECOVERY_GRANT_IDS, requirements: heldDataRecords("7-1804-0") }),
  ...CLIENT_DISCONNECT_FAMILY_CASES,
  CLIENT_DISCONNECT_OFFER_CASE,
  ordinaryReadReplaces,
];
