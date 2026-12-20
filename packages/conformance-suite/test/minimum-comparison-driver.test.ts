// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DisposableTarget, TargetAdapter } from "../src/harness/adapter.ts";
import { judgeMinimumCollection, recordMinimumCollection } from "../src/harness/collection-removal-receipts.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { ApprovalLinkRead, OwnerSelectionResult, SelectionDecision, SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { CAPTURED_MINIMUM_COLLECTION_CASE as probe } from "../src/tests/collection-removal-evidence.ts";
import { recordMinimumComparison } from "../src/tests/minimum-collection-independence.ts";
import { DATA_ACCESS, ORDINARY_INSTANT_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";

type Condition = "unlinked" | "bad-digest" | "other-request" | "nonempty" | "not-changed" | "completion-unproven" |
  "different-window" | "different-floor" | "missing-issued-floor" | "refused-after" | "same-grant";

const clientId = "synthetic-minimum-client";
const sha = (value: string) => value.repeat(64);
const requestDigest = sha("a");
const minimumFields = [FIXTURE.floor, FIXTURE.instantField];
const notRunOutcome = "not-run";
const passingOutcome = "pass";

function fakeFixture(condition?: Condition) {
  let completed = false;
  const order: string[] = [];
  const submissions: { readonly repeatKey: string | undefined; readonly details: string }[] = [];
  const phase = () => completed ? "after" : "before";
  const fixture: SelectionFixture = {
    clientId,
    instanceId: "synthetic-minimum-instance",
    countRecords: async (stream) => {
      assert.equal(stream, FIXTURE.dateTime);
      order.push("count " + phase());
      return condition === "nonempty" && !completed ? 1 : 0;
    },
    readStreamCompleteness: async (stream) => {
      assert.equal(stream, FIXTURE.dateTime);
      order.push("read " + phase());
      return completed && condition !== "not-changed" ? "complete" : "not-complete";
    },
    recordStreamComplete: async (stream) => {
      assert.equal(stream, FIXTURE.dateTime);
      order.push("complete");
      completed = true;
      return { liveCount: condition === "completion-unproven" ? 1 : 0 };
    },
    submit: async (details, options) => {
      const at = phase();
      submissions.push({ details: JSON.stringify(details), repeatKey: options?.repeatKey });
      order.push("submit " + at);
      const decision: SelectionDecision = condition === "refused-after" && completed
        ? { outcome: { status: 403, errorCode: "access_denied" } }
        : { outcome: { status: 200, body: {
          authorization_details: [{ type: DATA_ACCESS, grant: {
            grant_id: condition === "same-grant" ? "synthetic-before" : "synthetic-" + at,
            source: { id: FIXTURE.source },
            source_declaration: { version: FIXTURE.revision },
            streams: [{
              name: FIXTURE.dateTime,
              fields: condition === "missing-issued-floor" && completed ? [FIXTURE.instantField] : minimumFields,
              time_constraint: { field: FIXTURE.instantField, type: "date-time", ...ORDINARY_INSTANT_RANGE },
            }],
            purpose_code: PURPOSE_CODE, client: { client_id: clientId }, retention: RETENTION, access_mode: "continuous",
          } }],
        } } };
      return {
        outcome: { status: 200 },
        choose: async () => ({
          review: { shown: {}, approve: async () => { order.push("approve " + at); return decision; } },
        } as OwnerSelectionResult),
      };
    },
    approvalLink: async (grantId): Promise<ApprovalLinkRead | null> => {
      assert.equal(grantId, condition === "same-grant" ? "synthetic-before" : "synthetic-" + phase());
      order.push("link " + phase());
      if (completed && condition === "unlinked") return null;
      return {
        requestDigest: completed && condition === "other-request" ? sha("b") : requestDigest,
        reviewDigest: completed && condition === "bad-digest" ? "unproved" : sha(completed ? "d" : "c"),
        approvedMinimum: [{
          stream: FIXTURE.dateTime,
          requiredFields: completed && condition === "different-floor" ? ["different-fixture-floor"] : [FIXTURE.floor],
          window: { type: "date-time", ...ORDINARY_INSTANT_RANGE,
            ...(completed && condition === "different-window" && { until: "2026-01-01T02:00:00.000Z" }) },
        }],
      };
    },
  };
  return { fixture, order, submissions };
}

test("the driver records the two ordinary approvals and exact retained same-request links in order", async () => {
  const { fixture, order, submissions } = fakeFixture();
  const result = await recordMinimumComparison(fixture);
  assert.ok("capture" in result, JSON.stringify(result));
  assert.equal(judgeMinimumCollection(recordMinimumCollection(result.capture)).outcome, passingOutcome);
  assert.deepEqual(order, ["count before", "read before", "submit before", "approve before", "link before", "complete",
    "count after", "read after", "submit after", "approve after", "link after"]);
  assert.equal(submissions.length, 2);
  assert.equal(submissions[0]?.repeatKey, "6.15-18/minimum-comparison");
  assert.deepEqual(submissions[1], submissions[0]);
  assert.equal(result.capture.binding.requestDigest, requestDigest);
  assert.deepEqual(result.capture.observations.map((row) => row.order), [1, 2, 3, 5, 6, 7]);
  assert.equal(new Set(result.capture.observations.map((row) => row.receiptDigest)).size, 6);
  assert(result.capture.observations.every((row) => row.captureDigest === result.capture.binding.captureDigest));
  assert(!JSON.stringify(result).includes("synthetic-before"));
  assert(!JSON.stringify(result).includes("synthetic-after"));
});

test("each missing independent link or empty-stream precondition stays Not run, never substitutes evidence", async () => {
  for (const condition of ["unlinked", "bad-digest", "other-request", "nonempty", "not-changed", "completion-unproven",
    "refused-after", "same-grant"] as const) {
    const { fixture, order } = fakeFixture(condition);
    const result = await recordMinimumComparison(fixture);
    assert.ok("verdict" in result, condition);
    assert.equal(result.verdict.outcome, notRunOutcome, condition);
    if (condition === "nonempty") assert.deepEqual(order, ["count before"]);
    if (condition === "completion-unproven") assert.equal(order.at(-1), "complete");
    if (condition === "refused-after") assert.equal(order.at(-1), "approve after", "a refusal supplies no guessed grant link");
  }
  const { fixture, order } = fakeFixture();
  const { approvalLink: _unused, ...missingLink } = fixture;
  const stopped = await recordMinimumComparison(missingLink);
  assert.ok("verdict" in stopped);
  assert.equal(stopped.verdict.reason.code, "control:selectionFixture.approvalLink");
  assert.deepEqual(order, []);
});

test("complete links make a changed retained window or floor, or an incorrect issued floor, adverse", async () => {
  for (const condition of ["different-window", "different-floor", "missing-issued-floor"] as const) {
    const result = await recordMinimumComparison(fakeFixture(condition).fixture);
    assert.ok("capture" in result, condition);
    const joined = recordMinimumCollection(result.capture);
    assert.ok(joined?.after, condition);
    assert.notEqual(joined.after.approval.grantedMinimumDigest, joined.after.approval.minimumDigest);
    assert.equal(judgeMinimumCollection(joined).outcome, "fail", condition);
  }
});

const noAction = (): never => { throw new Error("This offline test has no transport or unrelated target action"); };
const family = (): AuthorizationFamily => ({ ...createAuthorizationStandIn(), request: noAction });

test("only the matching arranged disposable fixture can fill an absent capture through the runner", async () => {
  const calls: string[] = [];
  const prepared = fakeFixture();
  const disposable = { ...family(), beforeCase: async () => { calls.push("beforeCase"); } };
  const opened: Pick<TargetAdapter, "baseUrl" | "families" | "selectionFixture"> = {
    baseUrl: "https://fictional.invalid",
    families: { ["authorization"]: disposable },
    selectionFixture: async () => { calls.push("fixture"); return prepared.fixture; },
  };
  const measured = { families: { ["authorization"]: family() }, selectionFixture: noAction };
  const matched: DisposableTarget = {
    matches: (caseId) => caseId === probe.caseId,
    open: async () => {
      calls.push("open");
      return {
        // Deliberately partial like the in-process disposable runner fixture; it has no live transport.
        adapter: opened as never,
        streams: [],
        arrange: async () => { calls.push("arrange"); return []; },
        close: async () => { calls.push("close"); },
      };
    },
  };
  const [passed] = await runFamilyAssertions(probe, { ...measured, disposableTarget: matched });
  assert.equal(passed?.outcome, passingOutcome);
  assert.deepEqual(calls, ["open", "arrange", "beforeCase", "fixture", "close"]);
  assert.equal(prepared.submissions.length, 2);

  const neverOpens: DisposableTarget = { matches: () => false, open: noAction };
  for (const disposableTarget of [undefined, neverOpens]) {
    const [result] = await runFamilyAssertions(probe, { ...measured, ...(disposableTarget && { disposableTarget }) });
    assert.equal(result?.outcome, notRunOutcome, "measured selectionFixture must not be read");
  }
  assert.equal(prepared.submissions.length, 2);

  const saved = await recordMinimumComparison(fakeFixture().fixture);
  assert.ok("capture" in saved);
  const [fromMeasured] = await runFamilyAssertions(probe, {
    ...measured, families: { ["authorization"]: { ...family(), minimumCollectionCapture: saved.capture } },
  });
  assert.equal(fromMeasured?.outcome, passingOutcome, "measured capture needs no fixture action");

  const badSaved: typeof saved.capture = { ...saved.capture, observations: [] };
  const [fromDisposable] = await runFamilyAssertions(probe, { ...measured, disposableTarget: { ...matched,
    open: async (caseId) => {
      const target = await matched.open(caseId);
      return { ...target, adapter: { ...target.adapter, selectionFixture: noAction,
        families: { ["authorization"]: { ...disposable, minimumCollectionCapture: badSaved } } } };
    },
  } });
  assert.equal(fromDisposable?.outcome, notRunOutcome, "supplied incomplete capture never triggers fallback effects");
});

test("a count the kit's owner read answers with its exchanges is read as the count, not as a missing seed", async () => {
  const { fixture } = fakeFixture();
  const counted: SelectionFixture = { ...fixture, countRecords: async () => ({ count: 0, evidence: [] }) };
  const result = await recordMinimumComparison(counted);
  assert.ok("capture" in result, JSON.stringify(result));
});
