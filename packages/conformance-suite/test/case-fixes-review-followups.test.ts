// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { GRANT_INTEGRITY_CASES } from "../src/tests/grant-integrity.ts";
import { legacyDetail, legacyOutcomeName, legacyWhy } from "./legacy-outcome-kit.ts";

const WILDCARD = "AS-4/wildcard-stream-name-expanded-before-issuance";
const SEED: SeededStream = {
  name: "notes",
  fields: ["id", "text"],
  expectedUnnarrowedWildcardFields: ["id", "text"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "mutable_state",
};
const INVENTORY = [
  { name: "notes", fields: ["id", "text"] },
  { name: "attachments", fields: ["id", "title"] },
] as const;
const EXPECTED_HANDLE = "fixture-wildcard-review";
type Review = Awaited<ReturnType<NonNullable<TargetAdapter["reviewedStreams"]>>>;

function target(reviewed: Review): TargetAdapter {
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.stageApproval = () =>
    Promise.resolve({
      handle: EXPECTED_HANDLE,
      approve: () => {
        throw new Error("Approval is not part of this review check.");
      },
    });
  adapter.reviewedStreams = () => Promise.resolve(reviewed);
  adapter.declaredStreams = () => Promise.resolve(INVENTORY.map(({ name }) => name));
  return adapter;
}

/** Use the staged handle to select the independently retained declaration, never the review answer. */
function withFields(adapter: TargetAdapter) {
  return Object.assign(adapter, {
    declaredStreamFields(handle: string) {
      assert.equal(handle, EXPECTED_HANDLE);
      return Promise.resolve(INVENTORY);
    },
  });
}

async function run(adapter: TargetAdapter) {
  const oracle = GRANT_INTEGRITY_CASES.find(({ caseId }) => caseId === WILDCARD);
  assert.ok(oracle);
  return await runCase(oracle, makeContext(adapter, [SEED]));
}

test("wildcard review compares the complete permitted field set of each retained stream", async () => {
  const reordered = INVENTORY.map(({ name, fields }) => ({ name, fields: [...fields].reverse() }));
  const clean = await run(withFields(target(reordered)));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));

  const wrong = await run(withFields(target([INVENTORY[0], { name: "attachments", fields: ["id", "unrelated"] }])));
  assert.equal(legacyOutcomeName(wrong.outcome), "fail", legacyDetail(wrong));
  assert.ok(legacyDetail(wrong).includes("attachments"));
});

test("names alone leave fields Not verified, but an unresolved field wildcard or missing stream still fails", async () => {
  const unknown = await run(target(INVENTORY));
  assert.equal(legacyOutcomeName(unknown.outcome), "not-verified", legacyDetail(unknown));
  assert.equal(legacyWhy(unknown).cause, "target");

  const wildcard = await run(target([INVENTORY[0], { name: "attachments", fields: ["*"] }]));
  assert.equal(legacyOutcomeName(wildcard.outcome), "fail", legacyDetail(wildcard));

  const omitted = await run(target([INVENTORY[0]]));
  assert.equal(legacyOutcomeName(omitted.outcome), "fail", legacyDetail(omitted));
});

test("a failing declaration inventory hook leaves the field and stream expansion Not verified", async () => {
  const adapter = target(INVENTORY);
  adapter.declaredStreams = () => Promise.reject(new Error("Synthetic retained inventory unavailable"));
  const result = await run(adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.equal(legacyWhy(result).cause, "target");
  assert.ok(legacyDetail(result).includes("declaredStreams"));
});
