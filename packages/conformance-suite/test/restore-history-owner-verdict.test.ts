// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { preflightCaseHistory } from "../src/harness/case-product-history.ts";
import { restoredHistoryVerdict } from "../src/tests/owner-lifecycle-restore.ts";

test("a restore history verdict requires the authenticated owner's decoded answer", () => {
  for (const status of [401, 403, 503, 200]) {
    const answer = restoredHistoryVerdict({
      status, decoded: false, current: false, notCurrent: false, reason: undefined,
    });
    assert.equal(answer.outcome, "error");
    if (answer.outcome === "error") {
      assert.equal(answer.reason.code, "suite-error");
      assert.match(answer.reason.text, status === 401 || status === 403 ? /owner credential/u : /no decoded current state/u);
    }
  }
  assert.equal(restoredHistoryVerdict({
    status: 200, decoded: true, current: true, notCurrent: false, reason: undefined,
  }).outcome, "fail");
  assert.equal(restoredHistoryVerdict({
    status: 200, decoded: true, current: false, notCurrent: true, reason: "fixture reason",
  }).outcome, "pass");
});

test("destructive preflight distinguishes a refused owner credential from decoded stale history and does not write", async () => {
  let writes = 0;
  const fixture = (status: number, current: boolean) => ({
    readRestoreHistory: async () => ({ status, body: { current } }),
    reestablishHistory: async () => { writes += 1; return { status: 200 }; },
  });
  assert.match((await preflightCaseHistory(fixture(401, false))) ?? "", /owner credential.*401/u);
  assert.match((await preflightCaseHistory(fixture(200, false))) ?? "", /reported current=false/u);
  assert.equal(await preflightCaseHistory(fixture(200, true)), undefined);
  assert.equal(writes, 0);
});
