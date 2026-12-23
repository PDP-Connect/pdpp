// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// D4-4 and D4-7 rest on what the product itself returned, not on the adapter's reading of it.

import assert from "node:assert/strict";
import test from "node:test";
import { judgePairwiseAfterCrash, judgeShownPending } from "../src/tests/owner-lifecycle-durability.ts";
import { judgeEvidenceRefusal } from "../src/tests/owner-lifecycle-restore.ts";

const action = (id: string, kind: string, grant: string) => ({
  id,
  recordedAt: "2027-01-01T00:00:00.000Z",
  kind,
  grants: [grant],
  dispositions: {},
});
const REQUESTS = [
  { grantId: "g1", kind: "end" },
  { grantId: "g2", kind: "end" },
  { grantId: "g3", kind: "erasure" },
];
const ALL = [action("a1", "end", "g1"), action("a2", "end", "g2"), action("a3", "erasure", "g3")];

test("D4-4: the pending stage the adapter reports is backed by the product's own history listing", () => {
  const verdict = judgeShownPending(["pending", "pending", "pending"], { status: 200, current: false, pending: ALL }, REQUESTS);
  assert.equal(verdict.outcome, "pass");
});

test("D4-4: a review that says pending while the product's listing does not hold the request is a fail", () => {
  const verdict = judgeShownPending(
    ["pending", "pending", "pending"],
    { status: 200, current: false, pending: ALL.slice(0, 2) },
    REQUESTS
  );
  assert.equal(verdict.outcome, "fail");
  assert.match(verdict.outcome === "fail" ? verdict.detail : "", /did not list 1 of them/u);
});

test("D4-4: a request listed under the wrong kind is not a pending erasure", () => {
  const verdict = judgeShownPending(
    ["pending", "pending", "pending"],
    { status: 200, current: false, pending: [...ALL.slice(0, 2), action("a3", "end", "g3")] },
    REQUESTS
  );
  assert.equal(verdict.outcome, "fail");
});

test("D4-4: a review stage other than pending fails whatever the listing holds, and an unreadable listing decides nothing", () => {
  assert.equal(
    judgeShownPending(["pending", "recorded", "pending"], { status: 200, current: false, pending: ALL }, REQUESTS).outcome,
    "fail"
  );
  assert.equal(
    judgeShownPending(["pending", "pending", "pending"], { status: 503, current: undefined, pending: [] }, REQUESTS).outcome,
    "inconclusive"
  );
});

const served = (status: number, body: unknown, retryAfter: string | null = null) => ({ status, retryAfter, body });
const acknowledged = { acknowledged: true, reply: served(200, { result: { complete: true } }) };

test("D4-7: the product's own not-complete answer to an accepted erasure is the refusal", () => {
  const verdict = judgeEvidenceRefusal(acknowledged, {
    acknowledged: false,
    reply: served(503, { result: { complete: false } }, "5"),
  });
  assert.equal(verdict.outcome, "pass");
  assert.match(
    verdict.outcome === "pass" ? verdict.evidence.map(({ observation }) => observation).join(" ") : "",
    /HTTP 503 \(Retry-After 5\) with result\.complete false/u
  );
  assert.equal(
    judgeEvidenceRefusal(acknowledged, { acknowledged: false, reply: served(202, { result: { complete: false } }) }).outcome,
    "pass"
  );
});

test("D4-7: any other non-acknowledgement (unknown grant, refused token, 503 without Retry-After) proves nothing", () => {
  for (const reply of [
    served(404, { error: "not_found" }),
    served(400, { error: "invalid_request" }),
    served(401, { error: "invalid_token" }),
    served(503, { result: { complete: false } }),
    served(503, { error: "temporarily_unavailable" }, "5"),
  ]) {
    const verdict = judgeEvidenceRefusal(acknowledged, { acknowledged: false, reply });
    assert.equal(verdict.outcome, "inconclusive", JSON.stringify(reply));
  }
});

test("D4-7: an adapter that returns no raw reply leaves the record not run, and an acknowledged faulted request fails", () => {
  const silent = judgeEvidenceRefusal(acknowledged, { acknowledged: false });
  assert.equal(silent.outcome, "not-run");
  assert.equal(silent.outcome === "not-run" ? silent.reason.code : "", "control:tokens.openOwnerLifecycle.ownerErase.reply");
  assert.equal(
    judgeEvidenceRefusal(acknowledged, { acknowledged: true, reply: served(200, { result: { complete: true } }) }).outcome,
    "fail"
  );
});

test("D4-7: when the same request with no fault armed is not acknowledged either, a refusal shows nothing about the evidence write", () => {
  const verdict = judgeEvidenceRefusal(
    { acknowledged: false, reply: served(503, { result: { complete: false } }, "5") },
    { acknowledged: false, reply: served(503, { result: { complete: false } }, "5") }
  );
  assert.equal(verdict.outcome, "inconclusive");
  assert.equal(judgeEvidenceRefusal({ acknowledged: true }, { acknowledged: false, reply: served(503, { result: { complete: false } }, "5") }).outcome, "inconclusive");
});

test("7.23-17: the pair keeps the pairwise identifier disclosed before the kill; a new one fails; an unshown one decides nothing", () => {
  assert.equal(judgePairwiseAfterCrash("pw-1", "pw-1").outcome, "pass");
  const changed = judgePairwiseAfterCrash("pw-1", "pw-2");
  assert.equal(changed.outcome, "fail");
  assert.match(changed.outcome === "fail" ? changed.detail : "", /pairwise identifier for the same owner and client changed/u);
  assert.equal(judgePairwiseAfterCrash(undefined, "pw-1").outcome, "not-run");
  assert.equal(judgePairwiseAfterCrash("pw-1", undefined).outcome, "not-run");
});
