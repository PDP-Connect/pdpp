// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseContext } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";

// What a product's owner page shows when it disables Approve for a date-time window: its own text and the page it served.
const REFUSAL = {
  reason: "Choose valid dates: the start must be before the end.",
  url: "https://broker.invalid/pdpp/authorize?client_id=synthetic-client",
};

function run(caseId: string) {
  const scenario = SELECTION_RESOLUTION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(scenario, caseId);
  const fixture: SelectionFixture = {
    clientId: "synthetic-client",
    instanceId: "owner-selected",
    submit: () =>
      Promise.resolve({
        outcome: { status: 200 },
        choose: () =>
          Promise.resolve({
            review: {
              shown: {},
              approve: () => Promise.resolve({ outcome: { status: 0, ownerPageRefusal: REFUSAL } }),
            },
          }),
      }),
  } as never;
  return scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

for (const caseId of [
  "AS-27/instant-bounds-retain-precision-and-offset",
  "AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second",
]) {
  test(`${caseId}: a page that refuses approval of a Core-valid window fails the case for review`, async () => {
    const verdict = await run(caseId);
    assert.equal(verdict.outcome, "fail", JSON.stringify(verdict));
    assert.match(verdict.detail ?? "", /fail, under review: product page disables Approve for a Core-valid request/u);
    // The page's own text and address are the product's, so the public detail carries neither.
    assert.ok(!verdict.detail?.includes(REFUSAL.reason) && !verdict.detail?.includes(REFUSAL.url));
  });
}

test("a case that needs a grant or a denial stays inconclusive when the page refuses approval", async () => {
  // This case requires a denial after the owner declines a stream: the page's refusal is neither.
  const verdict = await run("AS-53/declining-required-stream-refuses-detail");
  assert.notEqual(verdict.outcome, "fail");
  assert.notEqual(verdict.outcome, "pass");
});

// Owner date narrowing: only the time-minimum case is about it; the others set up with fields alone.
function runWith(caseId: string, approved: Record<string, unknown>, chosen: unknown[] = []) {
  const scenario = SELECTION_RESOLUTION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(scenario, caseId);
  const fixture = {
    clientId: "synthetic-client",
    instanceId: "owner-selected",
    submit: () =>
      Promise.resolve({
        outcome: { status: 200 },
        choose: (choice: unknown) => {
          chosen.push(choice);
          return Promise.resolve({ review: { shown: {}, approve: () => Promise.resolve({ outcome: approved }) } });
        },
      }),
  } as never as SelectionFixture;
  return scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

const PAGE_REQUEST = { method: "GET", url: "https://broker.invalid/consent/s1/review", headerNames: ["cookie"] };

test("the page's refusal of the in-minimum time narrowing fails the time-minimum case, with the exchange recorded", async () => {
  const verdict = await runWith("AS-53/unmet-required-time-minimum-denies", {
    status: 400,
    errorCode: "invalid_request",
    body: { error: "invalid_request" },
    request: PAGE_REQUEST,
  });
  assert.equal(verdict.outcome, "fail", JSON.stringify(verdict));
  assert.match(verdict.detail ?? "", /Core 1250.*Core 1202/u);
  assert.ok((verdict.evidence?.length ?? 0) > 0, "the refused exchange is evidence");
});

test("a case whose duty is not date narrowing sets up with fields alone", async () => {
  const chosen: unknown[] = [];
  await runWith("AS-7/reviewed-client-display-bindings-match-issued-links", { status: 400, errorCode: "invalid_request" }, chosen);
  assert.ok(chosen.length > 0);
  // Since b2244c730f a case may approve the review as presented, choosing nothing: that narrows no dates either.
  for (const choice of chosen as ({ streams: { timeRange?: unknown }[] } | undefined)[]) {
    assert.ok(choice === undefined || choice.streams.every((stream) => stream.timeRange === undefined), JSON.stringify(choice));
  }
});

test("a 409 stale_review on the approval of a fresh review is inconclusive, not a fail", async () => {
  const verdict = await runWith("AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence", {
    status: 409,
    errorCode: "stale_review",
    request: PAGE_REQUEST,
  });
  assert.equal(verdict.outcome, "inconclusive", JSON.stringify(verdict));
});

// Since b2244c730f a narrowing-subject case reports every undecided approval as Not run, naming the owner's narrowing
// (narrowingSubject, selection-resolution.ts); a transient answer is still never judged.
for (const status of [408, 429, 503]) {
  test(`a ${status} on the approval is undecided before it is judged`, async () => {
    const verdict = await runWith("AS-53/optional-preview-choice-is-absent-from-final-approval", { status });
    assert.ok(verdict.outcome === "not-run", JSON.stringify(verdict));
    assert.equal(verdict.reason.code, "input:owner-narrowing-is-the-subject");
  });
}
