// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1270 (6.15-18): "The AS MUST NOT test record presence, collection status, or data completeness to decide whether
// the minimum is satisfied." The same owner narrowing to the exact minimum is approved twice on the fixture's empty
// date-time stream: once before the deployment holds any completion for the stream, and once after the owner recorded
// through the deployment's own route that the stream's (empty) live set is its complete collection. Pattern copied from
// AS-53/empty-stream-permission-minimum (selection-resolution.ts), which observes the empty stream itself.

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { MinimumCollectionCapture } from "../harness/collection-removal-receipts.ts";
import { capturedExchanges, isNonDecision } from "../harness/http.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { SelectionFixture } from "../harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { compareConsentTimes } from "../source/consent-time.ts";
import { detail, ORDINARY_INSTANT_RANGE } from "./selection-request-shape.ts";
import { finish, grantFrom, INSTANT_MINIMUM_CEILING, object, select, selectionCase } from "./selection-resolution.ts";

const STREAM = {
  name: FIXTURE.dateTime,
  fields: [FIXTURE.instantField],
  time_range: INSTANT_MINIMUM_CEILING,
  minimum: { fields: [FIXTURE.instantField], time_range: ORDINARY_INSTANT_RANGE },
  necessity: "required",
};
const CHOICE = { streams: [{ name: STREAM.name, fields: STREAM.minimum.fields, timeRange: ORDINARY_INSTANT_RANGE }] };

type Arm =
  | { readonly verdict: CaseVerdict }
  | { readonly row: Record<string, unknown> | undefined; readonly evidence: readonly Evidence[];
      readonly grantId?: string; readonly sourceId?: string; readonly clientId?: string };

/** One approval of the exact minimum; the issued stream row, or the verdict that the answer decides nothing. */
async function approveMinimum(
  fixture: SelectionFixture, state: string, options?: Parameters<SelectionFixture["submit"]>[1]
): Promise<Arm> {
  const result = await finish(await select(fixture, detail([STREAM]), CHOICE, options));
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
  const sourceId = object(grant?.source)?.id;
  const clientId = object(grant?.client)?.client_id;
  return { row, evidence: capturedExchanges(outcome),
    ...(typeof grant?.grant_id === "string" && { grantId: grant.grant_id }),
    ...(typeof sourceId === "string" && { sourceId }),
    ...(typeof clientId === "string" && { clientId }) };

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
    fields.includes(FIXTURE.instantField) &&
    window?.field === FIXTURE.instantField &&
    window.type === "date-time" &&
    same(window.since, ORDINARY_INSTANT_RANGE.since) &&
    same(window.until, ORDINARY_INSTANT_RANGE.until)
  );
}

type Leg = MinimumCollectionCapture["observations"][number];
type BeforeEnvelope<T> = T extends Leg ? Omit<T, "captureDigest" | "receiptDigest"> : never;
type PreliminaryLeg = BeforeEnvelope<Leg>;
type IndependentApproval = Extract<PreliminaryLeg, { provenance: "observed-authorization-approval" }> & {
  readonly grantDigest: string;
  readonly reviewDigest: string;
};
type MissingMinimum = { readonly verdict: Extract<AssertionOutcome, { outcome: "not-run" }> };
type MinimumComparison = { readonly capture: MinimumCollectionCapture } | MissingMinimum;

const repeatKey = "6.15-18/minimum-comparison";
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const isDigest = (value: unknown): value is string =>
  typeof value === "string" && value.length === 64 && /^[a-f0-9]{64}$/u.test(value);

/** Only serializes the suite's small, defined JSON evidence, never a product body or a missing value. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const row = object(value);
  if (row) return "{" + Object.keys(row).sort().map((key) => JSON.stringify(key) + ":" + canonical(row[key])).join(",") + "}";
  if (value === null || typeof value === "string" || typeof value === "boolean" || Number.isSafeInteger(value)) {
    const scalar = JSON.stringify(value);
    if (scalar !== undefined) return scalar;
  }
  throw new Error("A canonical evidence member was not observed");
}

const digest = (value: unknown) => sha(canonical(value));
const missing = (hook: string, text: string): MissingMinimum =>
  ({ verdict: { outcome: "not-run", reason: reason.control(hook, text) } });

async function observed<T>(label: string, operation: () => Promise<T>): Promise<T | undefined> {
  try { return await arrange(label, operation); } catch { return undefined; }
}

function strings(value: unknown): readonly string[] | null {
  return Array.isArray(value) && value.length <= 128 && value.every((part) => typeof part === "string" && part.length <= 256)
    ? value
    : null;
}

function knownWindow(value: unknown): { readonly since: string; readonly until: string; readonly type?: "date" | "date-time" } | null {
  const row = object(value);
  if (typeof row?.since !== "string" || row.since.length > 64 || typeof row.until !== "string" || row.until.length > 64 ||
      (row.type !== undefined && row.type !== "date" && row.type !== "date-time")) return null;
  const type = row.type ?? "date-time";
  if (compareConsentTimes(row.since, row.since, type) !== 0 || compareConsentTimes(row.until, row.until, type) !== 0) return null;
  return { since: row.since, until: row.until, ...(row.type !== undefined && { type: row.type }) };
}

/** Record only the two ordinary approvals on the matched disposable fixture; no guessed link or retry. */
export async function recordMinimumComparison(fixture: SelectionFixture): Promise<MinimumComparison> {
  const { countRecords, readStreamCompleteness, recordStreamComplete, approvalLink } = fixture;
  if (!readStreamCompleteness || !recordStreamComplete)
    return missing("selectionFixture.readStreamCompleteness",
      "Requires a deployment route that serves a stream's collection completeness, and the owner route that records it complete.");
  if (!countRecords)
    return missing("seed", `Requires an independent owner read observing zero records in ${FIXTURE.dateTime} before authorization.`);
  if (!approvalLink)
    return missing("selectionFixture.approvalLink", "Requires the product's retained approval link for each issued grant.");

  const common = {
    build: "reference-link-1",
    sourceDigest: sha(FIXTURE.source),
    streamDigest: sha(STREAM.name),
    ownerScopeDigest: sha(fixture.clientId || "owner"),
  };
  const asked = { stream: STREAM.name, fields: [...STREAM.minimum.fields].sort(),
    since: ORDINARY_INSTANT_RANGE.since, until: ORDINARY_INSTANT_RANGE.until };
  const minimumDigest = digest(asked);
  let order = 0;
  const legAt = <Kind extends string>(phase: "before" | "after", kind: Kind) =>
    ({ ...common, phase, observerAlias: kind + "-reader", alias: phase + "-" + kind, order: ++order, complete: true } as const);

  const readAndApprove = async (phase: "before" | "after"): Promise<
    { readonly legs: readonly PreliminaryLeg[]; readonly approval: IndependentApproval } | MissingMinimum
  > => {
    const counted = await observed("countRecords", () => countRecords.call(fixture, STREAM.name));
    // A kit's owner read answers with its count and the exchanges it read; an older member answers the bare count.
    const count = counted && typeof counted === "object" ? counted.count : counted;
    if (count !== 0) return missing("seed", `Requires an independent owner read observing zero records in ${FIXTURE.dateTime} ${phase} authorization.`);
    const owner = { ...legAt(phase, "owner"), provenance: "owner-list-readback", liveCount: count } as const;
    const state = await observed("readStreamCompleteness", () => readStreamCompleteness.call(fixture, STREAM.name));
    if (state == null || state !== (phase === "before" ? "not-complete" : "complete"))
      return missing("selectionFixture.readStreamCompleteness",
        `Requires the deployment to serve ${FIXTURE.dateTime} as ${phase === "before" ? "not complete before" : "complete after"} the completion.`);
    const declaration = { ...legAt(phase, "declaration"), provenance: "independent-collection-declaration", state } as const;

    const accepted = await observed("selectionFixture.submit", () => approveMinimum(fixture, phase, { repeatKey }));
    if (!accepted || "verdict" in accepted || !accepted.grantId || accepted.grantId.length > 256 || !accepted.row ||
        accepted.sourceId !== FIXTURE.source || accepted.clientId !== fixture.clientId)
      return missing("selectionFixture.approvalLink",
        `The ${phase} approval has no observed issued grant with a retained link to its own request.`);
    const grantId = accepted.grantId;
    const link = await observed("selectionFixture.approvalLink", () => approvalLink.call(fixture, grantId));
    if (!link || !isDigest(link.requestDigest) || !isDigest(link.reviewDigest) || !Array.isArray(link.approvedMinimum) ||
        link.approvedMinimum.length > 128)
      return missing("selectionFixture.approvalLink", `The ${phase} approval has no complete retained request and review link.`);
    const linked = link.approvedMinimum.filter((row) => object(row)?.stream === STREAM.name);
    const seen = linked[0];
    const issuedFields = strings(accepted.row.fields);
    const retainedFloor = strings(seen?.requiredFields);
    const issuedTime = object(accepted.row.time_constraint);
    const issuedWindow = knownWindow(issuedTime);
    const retainedWindow = knownWindow(seen?.window);
    if (linked.length !== 1 || !seen || !issuedFields || !retainedFloor || !issuedWindow || !retainedWindow ||
        typeof accepted.row.name !== "string" || accepted.row.name.length > 256 ||
        typeof issuedTime?.field !== "string" || issuedTime.field.length > 256)
      return missing("selectionFixture.approvalLink", `The ${phase} approval has no unique complete issued and retained minimum for the fixture stream.`);
    const sameWindow = (retainedWindow.type === undefined || retainedWindow.type === "date-time") &&
      compareConsentTimes(issuedWindow.since, retainedWindow.since, "date-time") === 0 &&
      compareConsentTimes(issuedWindow.until, retainedWindow.until, "date-time") === 0;
    const matching = exactMinimum(accepted.row) && sameWindow &&
      retainedFloor.length === 1 && retainedFloor[0] === FIXTURE.floor;
    const issued = { stream: accepted.row.name, fields: [...issuedFields].sort(), since: issuedWindow.since, until: issuedWindow.until };
    const issuedDigest = digest(issued);
    // The minimum omits the required schema floor, while the issued row includes it. If an incorrect
    // issued row happens to match the requested subset, bind the actual differing projection instead.
    const mismatchDigest = issuedDigest === minimumDigest ? digest({ issued,
      issuedWindow, retainedWindow, retainedFloor: [...retainedFloor].sort(),
      issuedTimeField: issuedTime.field,
      observation: "minimum-not-exact",
    }) : issuedDigest;
    const approval: IndependentApproval = { ...legAt(phase, "approval"), provenance: "observed-authorization-approval",
      requestDigest: link.requestDigest, reviewDigest: link.reviewDigest, grantDigest: sha(grantId),
      minimumDigest, outcome: "issued", grantedMinimumDigest: matching ? minimumDigest : mismatchDigest };
    return { legs: [owner, declaration, approval], approval };
  };

  const before = await readAndApprove("before");
  if ("verdict" in before) return before;
  const complete = await observed("recordStreamComplete", () => recordStreamComplete.call(fixture, STREAM.name));
  if (complete?.liveCount !== 0)
    return missing("selectionFixture.recordStreamComplete",
      `Requires the deployment's own receipt that ${FIXTURE.dateTime} holds its complete collection of zero records.`);
  order++;
  const after = await readAndApprove("after");
  if ("verdict" in after) return after;
  if (before.approval.grantDigest === after.approval.grantDigest ||
      before.approval.requestDigest !== after.approval.requestDigest)
    return missing("selectionFixture.approvalLink", "Requires distinct observed grants linked to the same exact submitted request.");
  // Hash the ordered pre-envelope legs before inserting their common captureDigest; the hash cannot include itself.
  const ordered = [...before.legs, ...after.legs];
  const captureDigest = digest(ordered);
  const observations = ordered.map((leg) => {
    const bound = { ...leg, captureDigest };
    return { ...bound, receiptDigest: digest(bound) };
  });
  return { capture: { provenance: "approved-minimum-collection-recording",
    binding: { ...common, captureDigest, anchorAlias: "suite-case", requestDigest: before.approval.requestDigest, minimumDigest },
    observations } };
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
