// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  readVersionIntakeFixture,
  syntheticVersionFiles,
  witnessFile,
} from "./fixtures/conf11-version-intake-files.ts";

const yes = { scope: "synthetic-only", inventory: "fixture-consistent", routing: "fixture-consistent" };
const inventoryOnly = { ...yes, routing: "not-run" };
const missing = { ...inventoryOnly, inventory: "not-run" };

test("the version intake needs distinct file-shaped release approval and same-request attempted-route records", () => {
  const { files } = syntheticVersionFiles("original");
  assert.deepEqual(readVersionIntakeFixture(files), yes);
  assert.deepEqual(readVersionIntakeFixture({ request: files.request }), missing);
  const { router: _router, ...noRouter } = files;
  assert.deepEqual(readVersionIntakeFixture(noRouter), inventoryOnly);
  const { attempt: _attempt, ...noPriorAttempt } = files;
  assert.deepEqual(readVersionIntakeFixture(noPriorAttempt), inventoryOnly);
  assert.deepEqual(readVersionIntakeFixture({ ...files, approval: files.attempt }), missing);
  assert.deepEqual(readVersionIntakeFixture({ ...files, attempt: files.approval }), inventoryOnly);
});
test("the version intake refuses incomplete owner inventory, malformed bytes and stale or unrelated attempts", () => {
  const { files, payloads } = syntheticVersionFiles("original");
  const owner = payloads.approval;
  assert.deepEqual(readVersionIntakeFixture({ ...files, approval: witnessFile("approval", {
    ...owner, contracts: owner.contracts.slice(0, 1),
  }) }), missing);
  assert.deepEqual(readVersionIntakeFixture({ ...files, approval: "{incomplete" }), missing);
  assert.deepEqual(readVersionIntakeFixture({ ...files, router: "null" }), inventoryOnly);
  assert.deepEqual(readVersionIntakeFixture({ ...files, router: witnessFile("router", {
    ...payloads.router, releaseDigest: "1".repeat(64),
  }) }), inventoryOnly);
  assert.deepEqual(readVersionIntakeFixture({ ...files, attempt: witnessFile("attempt", {
    ...payloads.attempt, requestId: "fixture-other-request",
  }) }), inventoryOnly);
  assert.deepEqual(readVersionIntakeFixture({ ...files, router: witnessFile("router", {
    ...payloads.router, observationId: owner.approvalId,
  }) }), inventoryOnly);
});
test("an unknown requested version requires both affirmative complete no-attempt receipts", () => {
  const { files, payloads } = syntheticVersionFiles("unknown");
  assert.deepEqual(readVersionIntakeFixture(files), yes);
  const { router: _router, ...noRouter } = files;
  assert.deepEqual(readVersionIntakeFixture(noRouter), inventoryOnly);
  assert.deepEqual(readVersionIntakeFixture({ ...files, attempt: witnessFile("attempt", {
    ...payloads.attempt, complete: false,
  }) }), inventoryOnly);
  assert.deepEqual(readVersionIntakeFixture({ ...files, request: witnessFile("request", {
    ...payloads.request, requestId: "fixture-header-only",
  }) }), inventoryOnly);
});
