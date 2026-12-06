// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FamilyCase } from "../src/harness/runner.ts";
import { MissingFamilyInput, runFamilyAssertions } from "../src/harness/runner.ts";
import { decodeWireDecision, recordDecodedFailure, withSingleAssertionRecorder } from "../src/harness/verdict-policy.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { Observation } from "../src/tests/resource-family-kit.ts";

test("closed wire decoding rejects status-only success and names a missing decision", () => {
  const control = {
    accepted: ({ body }: { body: unknown }) => (body === "known" ? body : undefined),
    refused: ({ body }: { body: unknown }) => (body === "known_error" ? body : undefined),
  };
  for (const status of [0, 302, 408, 429, 502, 503, 504]) {
    assert.deepEqual(decodeWireDecision({ status, body: "known_error" }, control, "wire decision"), {
      decision: "non-decision",
      missingInput: "wire decision",
    });
  }
  assert.equal(decodeWireDecision({ status: 200, body: {} }, control, "wire decision").decision, "undecodable");
  assert.equal(decodeWireDecision({ status: 200, body: "known" }, control, "wire decision").decision, "accepted");
  assert.equal(decodeWireDecision({ status: 400, body: "known_error" }, control, "wire decision").decision, "refused");
});

test("a decoded failure survives a later thrown missing input without leaking across concurrent cases", async () => {
  const fixture = { families: { resources: {} } } as never;
  const oneCase = (broken: boolean): FamilyCase<"resources"> => ({
    caseId: "fixture/verdict-recording",
    requirements: requirementRecords(["RS-1"]),
    family: "resources",
    run: async () => {
      const observations = new Observation("Scoped synthetic fixture");
      observations.expectDecision({ decision: "decoded", matches: !broken }, "Correct", "Decoded mismatch");
      await Promise.resolve();
      throw new MissingFamilyInput("Later independent control is unavailable");
    },
  });
  const [failed, missing] = await Promise.all([
    runFamilyAssertions(oneCase(true), fixture),
    runFamilyAssertions(oneCase(false), fixture),
  ]);
  assert.equal(failed[0]?.outcome, "fail");
  assert.equal(missing[0]?.outcome, "not-verified");
});

test("a recorded decision survives cleanup exceptions without exposing raw error text", async () => {
  const known = "Decoded fixture mismatch";
  const value = await withSingleAssertionRecorder(async () => {
    recordDecodedFailure("Synthetic assertion", known);
    throw new TypeError("Raw runtime detail");
  }, () => false);
  assert.deepEqual(value, { outcome: "fail", detail: known, evidence: [{ source: "Synthetic assertion", observation: known }] });
});

test("an earlier observation from another case cannot swallow a harness error", async () => {
  const failure = new TypeError("Fixture setup failed");
  const [withDecision, withoutDecision] = await Promise.allSettled([
    withSingleAssertionRecorder(async () => {
      recordDecodedFailure("Synthetic assertion", "Decoded");
      throw new Error("Cleanup");
    }, () => false),
    withSingleAssertionRecorder(async () => { throw failure; }, () => true),
  ]);
  assert.equal(withDecision.status, "fulfilled");
  assert.equal(withoutDecision.status, "rejected");
  if (withoutDecision.status === "rejected") assert.equal(withoutDecision.reason, failure);
});

test("a missing decision must name the missing input", () => {
  const contract = { accepted: () => undefined, refused: () => undefined };
  assert.throws(() => decodeWireDecision({ body: null, status: 503 }, contract, "   "), /missing input/i);
});
