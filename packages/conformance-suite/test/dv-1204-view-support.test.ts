// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Four oracle judgements that counted weak evidence as a pass or a fail:
//   - AS-16 declaration cases accepted any `accepted:false` (including a 503) as a refusal;
//   - AS-16 mismatch used a fixed URI that can equal the configured resource id;
//   - AS-12 selected-view support passed on any status < 400 (a 302 error redirect passed);
//   - RS-14 opacity counted a 429 or unrelated 401 as a refusal.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SeededStream, SelectionOutcome, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { VIEW_CASES } from "../src/tests/views.ts";

const STREAM = { name: "items", fields: ["id", "title"] } as unknown as SeededStream;

function caseNamed<T extends { readonly caseId: string }>(cases: readonly T[], id: string): T {
  const found = cases.find((c) => c.caseId === id);
  assert.ok(found, `missing case ${id}`);
  return found;
}

function viewAdapter(outcome: SelectionOutcome): TargetAdapter {
  return {
    baseUrl: "http://127.0.0.1:1",
    capabilities: { views: true },
    declaredViews: () => Promise.resolve([{ stream: "items", view: "summary", fields: ["id"] }]),
    submitSelection: () => Promise.resolve(outcome),
  } as unknown as TargetAdapter;
}

describe("AS-12 selected-view support judges the authorization outcome", () => {
  const viewCase = caseNamed(VIEW_CASES, "AS-12/view-within-declared-schema");
  const run = (outcome: SelectionOutcome) => runCase(viewCase, makeContext(viewAdapter(outcome), [STREAM]));
  it("a 302 carrying invalid_authorization_details fails", async () => {
    const result = await run({ status: 302, errorCode: "invalid_authorization_details" });
    assert.equal(result.outcome, "fail");
  });
  it("a 302 with no terminal outcome is not verified", async () => {
    const result = await run({ status: 302 });
    assert.equal(result.outcome, "not-verified");
  });
  it("a 200 acceptance still passes", async () => {
    const result = await run({ status: 200 });
    assert.equal(result.outcome, "pass");
  });
});
