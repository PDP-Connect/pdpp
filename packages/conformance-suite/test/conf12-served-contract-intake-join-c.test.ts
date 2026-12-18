// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { readVersionIntakeFixture, syntheticVersionFiles, witnessFile } from "./fixtures/conf11-version-intake-files.ts";
import { joinServedContractIntake, type CapturedSelection, type ContractParts } from "./fixtures/conf12-served-contract-intake.ts";

const original: CapturedSelection = {
  source: "synthetic-independent-selection-exchange",
  observationId: "fixture-captured-selection",
  releaseDigest: "c".repeat(64),
  requestAlias: "fixture-core",
  requestId: "fixture-request-original",
  requestedVersion: "0.1",
};
const unsupported: CapturedSelection = {
  ...original,
  observationId: "fixture-captured-refusal",
  requestAlias: "fixture-unknown",
  requestId: "fixture-request-unknown",
  requestedVersion: "2.0",
};

test("the exact independent version exchange joins both immutable fictional reports without promoting either", () => {
  for (const [scenario, capture] of [["original", original], ["unknown", unsupported]] as const) {
    const { files, payloads } = syntheticVersionFiles(scenario);
    const before = readVersionIntakeFixture(files);
    const separate = joinServedContractIntake(files, payloads, [capture]);
    assert.deepEqual(separate, {
      scope: "synthetic-only", plan11: before,
      controlled: { inventory: "fixture-consistent", routing: "fixture-consistent" },
      routingJoin: "agree",
    });
    assert.deepEqual(readVersionIntakeFixture(files), before);
    assert(!JSON.stringify(separate).includes(capture.requestId));
  }
});

test("release approval and the exact attempted route cannot be sourced from the capture, header, or replacement bytes", () => {
  const { files, payloads } = syntheticVersionFiles("original");
  const noApproval = joinServedContractIntake({ ...files, approval: files.served }, payloads, [original]);
  assert.deepEqual(noApproval.controlled, { inventory: "not-run", routing: "not-run" });
  const mismatched = { ...payloads, attempt: { ...payloads.attempt, observationId: "fixture-replaced-attempt" } };
  const { attempt: _missingAttempt, ...remaining } = files;
  const noAttempt = joinServedContractIntake(remaining, payloads, [original]);
  const wrongBytes = joinServedContractIntake(files, mismatched, [original]);
  for (const summary of [noAttempt, wrongBytes]) {
    assert.deepEqual(summary.controlled, { inventory: "fixture-consistent", routing: "not-run" });
    assert.equal(summary.routingJoin, "not-run");
  }
  const incomplete = { ...payloads.approval, inventoryComplete: false };
  const partial = joinServedContractIntake({ ...files, approval: witnessFile("approval", incomplete) },
    { ...payloads, approval: incomplete }, [original]);
  assert.equal(partial.controlled.inventory, "not-run");
});

test("a missing, ambiguous, stale, or co-attributed exchange leaves the controlled routing unobserved", () => {
  const { files, payloads } = syntheticVersionFiles("original");
  for (const captures of [
    [], [original, original], [{ ...original, requestId: "fixture-other-capture" }],
    [{ ...original, requestedVersion: "2.0" }], [{ ...original, releaseDigest: "0".repeat(64) }],
    [{ ...original, requestAlias: "fixture-other" }],
    [{ ...original, observationId: payloads.handlers.observationId }],
    [{ ...original, observationId: payloads.attempt.observationId }],
    [{ ...original, observationId: payloads.approval.approvalId }],
  ]) {
    const result = joinServedContractIntake(files, payloads, captures);
    assert.equal(result.plan11.routing, "fixture-consistent");
    assert.deepEqual(result.controlled, { inventory: "fixture-consistent", routing: "not-run" });
    assert.equal(result.routingJoin, "not-run");
  }
});

test("controlled contract substitution remains a separate adverse observation, not mere header agreement", () => {
  const { files, payloads } = syntheticVersionFiles("original");
  const attempt = { ...payloads.attempt, attempts: ["a".repeat(64), "b".repeat(64)] };
  const other = { requestAlias: "fixture-other", version: "1.0", contractDigest: "b".repeat(64), handlerDigest: "e".repeat(64) };
  const router = { ...payloads.router, attempts: [...payloads.router.attempts, other] };
  const substituted: ContractParts = { ...payloads, attempt, router };
  const result = joinServedContractIntake({ ...files, attempt: witnessFile("attempt", attempt),
    router: witnessFile("router", router) }, substituted, [original]);
  assert.equal(result.plan11.routing, "fixture-conflict");
  assert.equal(result.controlled.routing, "fixture-conflict");
  assert.equal(result.routingJoin, "agree");
});

test("a replaced handler under the same contract is an explicit fixture disagreement, not rewritten gate output", () => {
  const { files, payloads } = syntheticVersionFiles("original");
  const first = payloads.router.attempts[0];
  assert(first);
  const router = { ...payloads.router, attempts: [{ ...first, handlerDigest: "f".repeat(64) }] };
  const replacedHandler = joinServedContractIntake({ ...files, router: witnessFile("router", router) },
    { ...payloads, router }, [original]);
  assert.equal(replacedHandler.plan11.routing, "fixture-conflict");
  assert.equal(replacedHandler.controlled.routing, "fixture-consistent");
  assert.equal(replacedHandler.routingJoin, "disagree");
});
