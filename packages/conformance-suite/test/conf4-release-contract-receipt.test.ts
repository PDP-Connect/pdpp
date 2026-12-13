// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeOriginalRoute, judgeReleaseInventory, type ReleaseContractReceipt } from "../src/harness/release-contract-receipt.ts";

const core = { digest: "a".repeat(64), version: "0.1", compatibleWithCore01: true };
const next = { digest: "b".repeat(64), version: "1.0", compatibleWithCore01: false };
const release = "c".repeat(64);
const route = { requestAlias: "synthetic-a", requestedVersion: "0.1", originalContractDigest: core.digest };
const receipt = {
  provenance: "independently-observed-release", releaseDigest: release, inventoryComplete: true, served: [core, next],
  approved: { provenance: "release-owner-approved-inventory", releaseDigest: release, contracts: [core, next], routes: [route] },
} as const satisfies ReleaseContractReceipt;

test("incompatible contracts require separate identifiers on the approved exact release", () => {
  assert.equal(judgeReleaseInventory(receipt).outcome, "pass");
  assert.equal(judgeReleaseInventory({ ...receipt, served: [core, { ...next, version: "0.1" }] }).outcome, "fail");
  assert.equal(judgeReleaseInventory({ ...receipt, served: [core] }).outcome, "not-run");
  assert.equal(judgeReleaseInventory({ ...receipt, releaseDigest: "d".repeat(64) }).outcome, "not-run");
});

test("the observed route must retain the original request identity and exact ordered attempts", () => {
  const sample = { ...route, provenance: "independent-router-capture" as const, complete: true, releaseDigest: release, attempts: [core.digest] };
  assert.equal(judgeOriginalRoute({ ...receipt, routing: [sample] }, route.requestAlias).outcome, "pass");
  assert.equal(judgeOriginalRoute({ ...receipt, routing: [{ ...sample, attempts: [core.digest, next.digest] }] }, route.requestAlias).outcome, "fail");
  assert.equal(judgeOriginalRoute({ ...receipt, routing: [{ ...sample, requestAlias: "another" }] }, route.requestAlias).outcome, "not-run");
});
