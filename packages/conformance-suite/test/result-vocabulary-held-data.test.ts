// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { interimLegacyCaseVerdict, interimLegacyOutcome } from "../src/report/interim-legacy.ts";
import { ownerOf, reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { restartClient } from "../src/tests/held-data.ts";
import { outcomeOf } from "../src/tests/held-data-family-legacy.ts";

const record = requirementRecord("AS-1");

test("A4a: missing restart controls ask the maker for an operation, not for suite work", async () => {
  // No target, records, credentials or network. The branch returns before invoking any member.
  const result = await Reflect.apply(restartClient, undefined, [{}, 1]);
  assert.deepEqual(result, {
    outcome: "not-run" as const,
    reason: reason.control("interrupt", "No client restart controls or independent client identity probe."),
  });
  assert.equal(ownerOf(result.reason.code), "developer");
  assert.equal(interimLegacyCaseVerdict(result).outcome, "not-verified");
});

test("A4a: the held-data family projection keeps a typed reason without changing the legacy result", () => {
  const need = reason.fixture("ordered-resume-trace", "Provide an ordered resume trace.");
  const result = outcomeOf([record], "Collect the resume trace", { outcome: "not-run", reason: need });
  assert.deepEqual(result, { outcome: "not-run", reason: need });
  if (result.outcome !== "not-run") {
    assert.fail("Expected the typed missing fixture");
  }
  assert.equal(interimLegacyOutcome({ caseId: "fixture", ...result }).outcome, "not-verified");
});
