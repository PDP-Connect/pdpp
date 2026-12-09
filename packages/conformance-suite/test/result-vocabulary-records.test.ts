// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { interimLegacyCaseVerdict } from "../src/report/interim-legacy.ts";
import { ownerOf } from "../src/report/verdict.ts";
import { evidenceVerdict } from "../src/tests/passive-operator-evidence.ts";

const MISSING_RECORDS = /Missing independently retained operator records/u;

test("a missing operator record asks for a fixture without judging the product", () => {
  const result = evidenceVerdict({ findings: [], problems: ["Missing independently retained operator records"] });
  assert.equal(result.outcome, "not-run");
  if (result.outcome !== "not-run") {
    assert.fail("Missing operator records are not a suite defect or a verdict on the product.");
  }
  assert.equal(result.reason.code, "fixture:passive-operator-records");
  assert.equal(ownerOf(result.reason.code), "developer");
  assert.match(result.reason.text, MISSING_RECORDS);
  assert.equal(interimLegacyCaseVerdict(result).outcome, "not-verified");
});
