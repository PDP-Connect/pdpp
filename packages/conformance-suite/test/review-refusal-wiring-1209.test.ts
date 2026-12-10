// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { attributeProductAnswer } from "../src/harness/answer-attribution.ts";
import type { AnswerAttributionReceipt } from "../src/harness/product-answer.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { attributedReview } from "../src/tests/authorization-family-support.ts";
import { declaredSelectionRequest } from "../src/tests/retained-selection-names.ts";
import { caseNamed, family } from "./declaration-deferral-kit.ts";

const declaration = {
  source: { id: FIXTURE.source, kind: "connector" },
  declaration_version: FIXTURE.revision,
  streams: [{ name: FIXTURE.stream, views: [{ id: "owner-reading", fields: [FIXTURE.minimum] }] }],
  selection_presets: [{ id: "library-minimum", streams: [{ name: FIXTURE.stream, view: "owner-reading" }] }],
};
const familyFor = (document: unknown) => ({
  declarations: { admit: async () => "accepted" as const, read: async () => document, fetch: async () => null },
});
const request = (changes: Record<string, unknown>) => ({
  source: { id: FIXTURE.source },
  streams: [{ name: FIXTURE.stream }],
  ...changes,
});

test("a request is marked only when every preset and view it names is in the retained declaration", async () => {
  const marked = { kind: "valid", reviewResolution: "declared-selection" };
  const preset = { ...marked, declaredName: "preset" };
  const view = { ...marked, declaredName: "view" };
  const cases: readonly [string, Record<string, unknown>, unknown][] = [
    ["a declared preset", { streams: undefined, selection_preset: "library-minimum" }, preset],
    ["a declared view", { streams: [{ name: FIXTURE.stream, view: "owner-reading" }] }, view],
    ["a wildcard", { streams: [{ name: "*", fields: ["*"] }] }, marked],
    ["an undeclared preset", { streams: undefined, selection_preset: "invented" }, undefined],
    ["an undeclared view", { streams: [{ name: FIXTURE.stream, view: "invented" }] }, undefined],
    ["a plain field list", {}, undefined],
  ];
  for (const [label, changes, expected] of cases) {
    assert.deepEqual(await declaredSelectionRequest(familyFor(declaration), request(changes)), expected, label);
  }
});

test("a target that retains no declaration leaves the request unmarked", async () => {
  const preset = request({ streams: undefined, selection_preset: "library-minimum" });
  assert.equal(await declaredSelectionRequest(familyFor(undefined), preset), undefined);
  assert.equal(await declaredSelectionRequest({}, preset), undefined);
  const wrongRevision = { ...declaration, declaration_version: "another" };
  assert.equal(await declaredSelectionRequest(familyFor(wrongRevision), preset), undefined);
});

const receipt = (reviewResolution?: "declared-selection"): AnswerAttributionReceipt => ({
  request: reviewResolution ? { kind: "valid", reviewResolution } : { kind: "valid" },
  translation: { kind: "direct" },
});
const refused = () =>
  new ProductAnswer("authorization.review", { status: 400, body: { error: "invalid_authorization_details" } });

test("a bare owner-review 400 gets the built request's provenance and keeps its exchange and code", async () => {
  const bare = refused();
  const thrown = await attributedReview(async () => {
    throw bare;
  }, receipt("declared-selection")).catch((error: unknown) => error);
  assert.ok(thrown instanceof ProductAnswer);
  assert.equal(thrown.errorCode, "invalid_authorization_details");
  assert.equal(thrown.exchange, bare.exchange);
  const attribution = attributeProductAnswer(thrown);
  assert.ok(attribution && "fail" in attribution);
  assert.equal(attribution.fail.recordId, "6.13-1");
});

test("an unmarked request, no receipt, another status or member is passed through unchanged", async () => {
  const unmarked = await attributedReview(async () => {
    throw refused();
  }, receipt()).catch((error: unknown) => error);
  assert.ok(unmarked instanceof ProductAnswer);
  const unmarkedOutcome = attributeProductAnswer(unmarked);
  assert.ok(unmarkedOutcome && "outcome" in unmarkedOutcome);
  assert.equal(unmarkedOutcome.outcome, "not-run");

  const probe = refused();
  assert.equal(
    await attributedReview(async () => {
      throw probe;
    }, undefined).catch((error: unknown) => error),
    probe
  );
  const other = new ProductAnswer("authorization.review", { status: 403 });
  assert.equal(
    await attributedReview(async () => {
      throw other;
    }, receipt()).catch((error: unknown) => error),
    other
  );
  const member = new ProductAnswer("authorization.approve", { status: 400 });
  assert.equal(
    await attributedReview(async () => {
      throw member;
    }, receipt()).catch((error: unknown) => error),
    member
  );
});

// The whole path: a case builds a request, the adapter's review answers HTTP 400, and the report says what Core makes of it.
const REFUSING_REVIEW = () =>
  Promise.reject(
    new ProductAnswer("authorization.review", { status: 400, body: { error: "invalid_authorization_details" } })
  );

test("a declared selection refused in review is blamed on Core 1244; a plain request is only missing evidence", async () => {
  const refusing = { ...family(), review: REFUSING_REVIEW };
  const run = (caseId: string) => runFamilyAssertions(caseNamed(caseId), { families: { authorization: refusing } });

  const resolution = await run("AS-4/authorization-family-expanded-wildcard-and-preset");
  assert.deepEqual(
    resolution.map((row) => [row.outcome, "reason" in row ? row.reason.code : undefined]),
    [
      ["not-run", "blocked-by:6.13-1"],
      ["fail", undefined],
    ]
  );

  const plain = await run("AS-30a/authorization-family-field-and-time-minima");
  assert.ok(plain.length > 1);
  for (const row of plain) {
    assert.deepEqual(
      [row.outcome, "reason" in row ? row.reason.code : undefined],
      ["not-run", "input:owner-review-acceptance-evidence"]
    );
  }
});
