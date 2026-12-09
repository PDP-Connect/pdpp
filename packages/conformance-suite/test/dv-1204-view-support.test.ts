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
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "items", fields: ["id", "title"] } as unknown as SeededStream;

function caseNamed<T extends { readonly caseId: string }>(cases: readonly T[], id: string): T {
  const found = cases.find((c) => c.caseId === id);
  assert.ok(found, `missing case ${id}`);
  return found;
}

function viewAdapter(
  outcome: SelectionOutcome,
  views = [{ stream: "items", view: "summary", fields: ["id"] }]
): TargetAdapter {
  return {
    baseUrl: "http://127.0.0.1:1",
    capabilities: { views: true },
    declaredViews: () => Promise.resolve(views),
    submitSelection: () => Promise.resolve(outcome),
  } as unknown as TargetAdapter;
}

describe("AS-12 selected-view support judges the authorization outcome", () => {
  const viewCase = caseNamed(VIEW_CASES, "AS-12/view-within-declared-schema");
  const run = (outcome: SelectionOutcome) => runCase(viewCase, makeContext(viewAdapter(outcome), [STREAM]));
  it("a 302 carrying invalid_authorization_details fails", async () => {
    const result = await run({ status: 302, errorCode: "invalid_authorization_details" });
    assert.equal(legacyOutcomeName(result.outcome), "fail");
  });
  it("a 302 with no terminal outcome is not verified", async () => {
    const result = await run({ status: 302 });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
  it("a 200 acceptance still passes", async () => {
    const result = await run({ status: 200 });
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });

  it("fails when a later declared view includes a field outside its stream schema", async () => {
    const adapter = viewAdapter({ status: 200 }, [
      { stream: "items", view: "summary", fields: ["id"] },
      { stream: "items", view: "extended", fields: ["private"] },
    ]);
    const result = await runCase(viewCase, makeContext(adapter, [STREAM]));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
});

describe("AS-2 view and fields treats authorization redirects as decisions", () => {
  const caseWithBoth = caseNamed(VIEW_CASES, "AS-2/view-and-fields-mutually-exclusive");
  const acceptedPar = { status: 201, body: { request_uri: "urn:request:review" } };
  const run = (outcomes: readonly SelectionOutcome[]) => {
    let index = 0;
    const adapter = viewAdapter({ status: 200 });
    adapter.submitSelection = () => {
      const outcome = outcomes[index] ?? { status: 0 };
      index += 1;
      return Promise.resolve(outcome);
    };
    return runCase(caseWithBoth, makeContext(adapter, [STREAM]));
  };

  it("passes when the invalid combination redirects with the required error", async () => {
    const result = await run([acceptedPar, { status: 302, errorCode: "invalid_authorization_details" }]);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("does not fail a redirect with no authorization outcome", async () => {
    const result = await run([acceptedPar, { status: 302 }]);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});
