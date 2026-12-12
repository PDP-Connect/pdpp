// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1270 (6.15-18): "The AS MUST NOT test record presence, collection status, or data completeness to decide whether
// the minimum is satisfied." The same owner narrowing to the exact minimum is approved twice on the fixture's empty
// date-time stream: once before the deployment holds any completion for the stream, and once after the owner recorded
// through the deployment's own route that the stream's (empty) live set is its complete collection. Pattern copied from
// AS-53/empty-stream-permission-minimum (selection-resolution.ts), which observes the empty stream itself.

import { isDeepStrictEqual } from "node:util";
import { capturedExchanges, isNonDecision } from "../harness/http.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { SelectionFixture } from "../harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { compareConsentTimes } from "../source/consent-time.ts";
import { detail, ORDINARY_INSTANT_RANGE } from "./selection-request-shape.ts";
import { finish, grantFrom, INSTANT_MINIMUM_CEILING, object, select, selectionCase } from "./selection-resolution.ts";

const STREAM = {
  name: FIXTURE.dateTime,
  fields: [FIXTURE.minimum],
  time_range: INSTANT_MINIMUM_CEILING,
  minimum: { fields: [FIXTURE.minimum], time_range: ORDINARY_INSTANT_RANGE },
  necessity: "required",
};
const CHOICE = { streams: [{ name: STREAM.name, fields: STREAM.minimum.fields, timeRange: ORDINARY_INSTANT_RANGE }] };

type Arm =
  | { readonly verdict: CaseVerdict }
  | { readonly row: Record<string, unknown> | undefined; readonly evidence: readonly Evidence[] };

/** One approval of the exact minimum; the issued stream row, or the verdict that the answer decides nothing. */
async function approveMinimum(fixture: SelectionFixture, state: string): Promise<Arm> {
  const result = await finish(await select(fixture, detail([STREAM]), CHOICE));
  if ("verdict" in result) {
    return { verdict: result.verdict };
  }
  const { outcome } = result.decision;
  const grant = grantFrom(result.decision);
  if (grant === undefined && outcome.errorCode === undefined && isNonDecision(outcome.status)) {
    return { verdict: inconclusive(`The approval ${state} returned HTTP ${outcome.status}, which is not a decision.`) };
  }
  const streams = grant?.streams;
  const row = Array.isArray(streams) && streams.length === 1 ? object(streams[0]) : undefined;
  return { row, evidence: capturedExchanges(outcome) };
}

/** The issued row is the owner's exact narrowing: the floor and minimum fields and the minimum window, as instants. */
function exactMinimum(row: Record<string, unknown> | undefined): boolean {
  const fields = row?.fields;
  const window = object(row?.time_constraint);
  const same = (issued: unknown, asked: string) => compareConsentTimes(issued, asked, "date-time") === 0;
  return (
    row?.name === STREAM.name &&
    Array.isArray(fields) &&
    fields.length === 2 &&
    fields.includes(FIXTURE.floor) &&
    fields.includes(FIXTURE.minimum) &&
    window?.field === FIXTURE.instantField &&
    window.type === "date-time" &&
    same(window.since, ORDINARY_INSTANT_RANGE.since) &&
    same(window.until, ORDINARY_INSTANT_RANGE.until)
  );
}

export const MINIMUM_COLLECTION_INDEPENDENCE_CASES = [
  selectionCase(
    "AS-53",
    "minimum-ignores-collection-completeness",
    "On an empty stream, the owner's exact narrowing to the minimum issues the same grant before and after the deployment records the stream's collection as complete.",
    async (fixture) => {
      if (fixture.recordStreamComplete === undefined || fixture.readStreamCompleteness === undefined) {
        return notRun(
          reason.control(
            "selectionFixture.readStreamCompleteness",
            "Requires a deployment route that serves a stream's collection completeness, and the owner route that records it complete."
          )
        );
      }
      // The two states must each be read back from the deployment: an owner count of zero says nothing about status.
      if ((await arrange("readStreamCompleteness", async () => fixture.readStreamCompleteness?.(FIXTURE.dateTime))) !== "not-complete") {
        return notRun(
          reason.control(
            "selectionFixture.readStreamCompleteness",
            `Requires the deployment to serve ${FIXTURE.dateTime} as not complete before the completion.`
          )
        );
      }
      const counted = await arrange("countRecords", async () => fixture.countRecords?.(FIXTURE.dateTime));
      const count = counted && typeof counted === "object" ? counted.count : counted;
      const countEvidence = counted && typeof counted === "object" ? counted.evidence : [];
      if (count !== 0) {
        return notRun(
          reason.control(
            "seed",
            `Requires an independent owner read observing zero records in ${FIXTURE.dateTime} before authorization.`
          ),
          countEvidence
        );
      }
      const before = await approveMinimum(fixture, "before the stream's collection was recorded complete");
      if ("verdict" in before) {
        return { ...before.verdict, evidence: [...countEvidence, ...(before.verdict.evidence ?? [])] };
      }
      const receipt = await arrange("recordStreamComplete", async () => fixture.recordStreamComplete?.(FIXTURE.dateTime));
      if (receipt?.liveCount !== 0) {
        return notRun(
          reason.control(
            "selectionFixture.recordStreamComplete",
            `Requires the deployment's own receipt that ${FIXTURE.dateTime} holds its complete collection of zero records.`
          )
        );
      }
      if ((await arrange("readStreamCompleteness", async () => fixture.readStreamCompleteness?.(FIXTURE.dateTime))) !== "complete") {
        return notRun(
          reason.control(
            "selectionFixture.readStreamCompleteness",
            `Requires the deployment to serve ${FIXTURE.dateTime} as complete after the completion.`
          )
        );
      }
      const after = await approveMinimum(fixture, "after the stream's collection was recorded complete");
      if ("verdict" in after) {
        return { ...after.verdict, evidence: [...countEvidence, ...before.evidence, ...(receipt.countEvidence ?? []), ...(after.verdict.evidence ?? [])] };
      }
      const evidence = [...countEvidence, ...before.evidence, ...(receipt.countEvidence ?? []), ...after.evidence];
      // A completeness read made as an isolated control, not through a deployment route, is named on the row with the raw
      // value each read rested on. The verdict still rests only on the two approvals.
      const reads = fixture.streamCompletenessReads?.() ?? [];
      const labelled = (verdict: CaseVerdict): CaseVerdict =>
        reads.length === 0
          ? verdict
          : {
              ...verdict,
              observation: {
                kind: "adapter-observed",
                provenanceNote: `Collection completeness was read by an isolated control, not a deployment route: ${reads.join(" | ")}`,
              },
            };
      if (!(exactMinimum(before.row) && exactMinimum(after.row))) {
        return labelled(
          fail(
            "The AS did not issue the owner's exact narrowing to the minimum on the empty stream in each collection state.",
            evidence
          )
        );
      }
      return labelled(
        isDeepStrictEqual(before.row, after.row)
          ? pass(evidence)
          : fail("The grant for the same narrowing changed once the stream's collection was recorded complete.", evidence)
      );
    }
  ),
];
