// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CaseRecoveryError } from "../src/harness/case-lifecycle-fence.ts";
import { restoreCaseHistory } from "../src/harness/case-product-history.ts";
import { budgetRestartSteps } from "../src/harness/case-time-limit.ts";
import { splitDisruptiveCases } from "../src/harness/runner.ts";
import { privacyEquivalenceStatement } from "../src/harness/selection-fixture.ts";

test("disruptive cases are partitioned stably, independently of case ID", () => {
  const input = [{ caseId: "same-words-a", disruptive: true as const }, { caseId: "same-words-b" }, { caseId: "c", disruptive: true as const }, { caseId: "d" }];
  const { ordinary, disruptive } = splitDisruptiveCases(input);
  assert.deepEqual(ordinary.map(({ caseId }) => caseId), ["same-words-b", "d"]);
  assert.deepEqual(disruptive.map(({ caseId }) => caseId), ["same-words-a", "c"]);
});

test("protected history failure identifies the step and status, never the reply body", async () => {
  await assert.rejects(
    restoreCaseHistory({ readRestoreHistory: async () => ({ status: 401, body: { error: "fixture-private-marker" } }) }),
    (error: unknown) => error instanceof CaseRecoveryError && error.message === "history read: HTTP 401"
  );
  await assert.rejects(
    restoreCaseHistory({
      readRestoreHistory: async () => ({ status: 200, body: { current: false } }),
      reestablishHistory: async () => ({ status: 503, body: { error: "different-private-marker" } }),
    }),
    (error: unknown) => error instanceof CaseRecoveryError && error.message === "history re-establish: HTTP 503"
  );
  await assert.rejects(
    restoreCaseHistory({
      readRestoreHistory: async () => ({ status: 200, body: { current: false } }),
      reestablishHistory: async () => ({ status: 204 }),
    }, 0),
    (error: unknown) => error instanceof CaseRecoveryError && error.message === "history read: still not current"
  );
});

test("restart sweep reserves room for prior observed duration before arming a next restart", async () => {
  let time = 0;
  let crashes = 0;
  let remaining = 90_000;
  const restart = budgetRestartSteps(async () => {
    crashes++;
    time += 54_000;
  }, (_extra, previous) => remaining > (previous ?? 0) * 1.5 + 15_000, () => time);
  assert.equal(await restart(), true);
  remaining = 80_000;
  assert.equal(await restart(), false);
  assert.equal(crashes, 1);
});

test("an unobservable privacy-equivalence duty requests a signed statement without a pass", () => {
  const need = privacyEquivalenceStatement(["one public entry"]);
  assert.equal(need.code, "input:statement-list");
  assert.match(need.text, /signed operator statement/u);
  assert.match(need.text, /every supported entry point/u);
});
