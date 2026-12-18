// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { judgeCorrelatedFieldLookup } from "../src/harness/field-lookup-trace.ts";

const ordered = ["syntax", "active-grant", "stream-authorized", "field-comparison"] as const;
const both = [...ordered, "source-schema", "record-data"] as const;

test("a clean field denial cannot establish both boundaries from a control exercising only one", () => {
  for (const branch of ["source-schema", "record-data"] as const) {
    const outcome = judgeCorrelatedFieldLookup([...ordered, branch], ordered, []);
    assert.equal(outcome.outcome, "not-run");
    if (outcome.outcome === "not-run") {
      assert.equal(outcome.reason.code, "fixture:granted-read-and-refusal-lookup-traces");
    }
  }
});

test("a clean but incomplete denial trace does not prove an inversion", () => {
  assert.equal(judgeCorrelatedFieldLookup(both, ordered.slice(0, 3), []).outcome, "not-run");
  assert.equal(judgeCorrelatedFieldLookup(both, ["syntax", "active-grant", "field-comparison"], []).outcome, "not-run");
});

test("a clean denial with both controls and the prerequisite order is observed", () => {
  assert.equal(judgeCorrelatedFieldLookup(both, ordered, []).outcome, "pass");
});

test("a witnessed forbidden lookup or inversion is not hidden by an unavailable control", () => {
  for (const branch of ["source-schema", "record-data"] as const) {
    assert.equal(judgeCorrelatedFieldLookup(null, [...ordered, branch], []).outcome, "fail");
  }
  assert.equal(
    judgeCorrelatedFieldLookup(null, ["syntax", "field-comparison", "active-grant", "stream-authorized"], []).outcome,
    "fail"
  );
});
