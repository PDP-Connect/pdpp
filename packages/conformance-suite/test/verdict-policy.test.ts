// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FamilyCase } from "../src/harness/runner.ts";
import { MissingFamilyInput, runFamilyAssertions } from "../src/harness/runner.ts";
import { decodeWireDecision } from "../src/harness/verdict-policy.ts";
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
