// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { requiredFieldsWithRecordDerivationStatement } from "../src/tests/authorization-family-grants.ts";

test("an observed floor is not proof the floor was independent of record contents", () => {
  const evidence = [{ source: "synthetic", observation: "requested and issued floor match" }] as const;
  const observed = requiredFieldsWithRecordDerivationStatement({ outcome: "pass", evidence });
  assert.equal(observed.outcome, "not-run");
  assert.ok("observedPass" in observed && observed.observedPass);
  assert.ok("evidence" in observed);
  assert.equal(observed.evidence, evidence);
  const wrong = { outcome: "fail", detail: "wrong field floor", evidence } as const;
  assert.equal(requiredFieldsWithRecordDerivationStatement(wrong), wrong);
});
