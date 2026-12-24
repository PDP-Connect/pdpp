// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1814 and 1739. A server that declares no lost history detected leaves the history-loss cases at that declaration,
// and the rule for an answer it cannot compute is decided on a history it cannot read for a while.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { lifecycleTarget, runWithWireEdit, unchanged } from "./fixtures/lifecycle-target.ts";

const LOSS = "D4-history-loss-pends-owner-action-and-fails-closed";
const RECORD_WRITE = "D4-pending-action-record-failure-is-not-acknowledged";

const run = (suffix: string, options: { defect?: LifecycleDefect; without?: { readonly [K in keyof LifecycleFixture]?: undefined }; detected?: readonly "history-loss"[]; replicas?: true } = {}) => {
  const found = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  const target = lifecycleTarget(() => ({ restoreAuthoritativeHistory: undefined, ...options.without }) as never, options.defect);
  assert.ok(target.lifecycleDeployment);
  const undetected = {
    ...target,
    lifecycleDeployment: {
      ...target.lifecycleDeployment,
      detectedRestorePaths: options.detected ?? [],
      ...(!options.replicas && { singleStoreNoReplica: { source: "The product keeps one store and no replica." } }),
    },
  };
  return runWithWireEdit(found, undetected as never, unchanged);
};

it("a history loss the server declares undetected leaves both cases at the declaration", async () => {
  for (const suffix of [LOSS, RECORD_WRITE]) {
    const result = await run(suffix);
    assert.equal(result.outcome, "not-applicable", `${suffix}: ${result.detail ?? ""}`);
    assert.match(JSON.stringify(result), /history-loss restore path/u);
  }
});

it("an empty list alone does not excuse a server that may have a replica from its owner's actions while history is lost", async () => {
  for (const suffix of [LOSS, RECORD_WRITE]) {
    const result = await run(suffix, { replicas: true });
    assert.equal(result.outcome, "not-run", `${suffix}: ${result.detail ?? ""}`);
    assert.match(JSON.stringify(result), /singleStoreNoReplica/u, suffix);
  }
  assert.equal(await answerRule({ replicas: true }), "pass");
  assert.equal(await answerRule({ replicas: true, defect: "answer-from-unreadable-history" }), "fail");
});

it("a history loss the server declares detected still needs its controls", async () => {
  for (const suffix of [LOSS, RECORD_WRITE]) {
    const result = await run(suffix, { detected: ["history-loss"] });
    assert.equal(result.outcome, "not-run", `${suffix}: ${result.detail ?? ""}`);
  }
});

const answerRule = async (options: Parameters<typeof run>[1]) => {
  const result = await run(LOSS, options);
  const byRecord = (result as { byRecord?: Record<string, { outcome: string }> }).byRecord;
  return byRecord?.["7-1739-3"]?.outcome;
};

it("an unreadable history must be answered 503 temporarily_unavailable with Retry-After", async () => {
  assert.equal(await answerRule({}), "pass");
  assert.equal(await answerRule({ defect: "answer-from-unreadable-history" }), "fail");
  assert.equal(await answerRule({ defect: "unreadable-history-without-retry-after" }), "fail");
  assert.notEqual(await answerRule({ without: { interruptHistoryReads: undefined } }), "pass");
});
