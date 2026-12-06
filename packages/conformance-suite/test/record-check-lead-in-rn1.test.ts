// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A lead-in that says a section is NOT normative never makes its items binding, and a trigger
// condition cannot be borrowed from a line that states the opposite.
//
// Protected risk: the record check matched the bare word "normative" and the phrase "conformance
// requirement" even when negated ("non-normative", "not a conformance requirement"), so a record
// could invent a mandatory duty Core never states and the report would fail a conforming target
// for it. A condition naming a code span was accepted because the cited line merely contained the
// span, even when the line states the opposite ("`foo` is present" for the condition "`foo` is absent").

import assert from "node:assert/strict";
import { test } from "node:test";

import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";

const specWith = (leadIn: string) =>
  ["# Core", "", "## 3. Appendix", "", leadIn, "", "- The target stores nothing;", ""].join("\n");

const item = (leadInLine: number): RequirementRecord => ({
  coreLine: 7,
  evidenceMethod: "exchange",
  id: "T-1",
  leadInLine,
  level: "normative-statement",
  role: "resource-server",
  text: "The target stores nothing;",
  trigger: { kind: "unconditional" },
});

test("a table or list the lead-in affirms as normative gives its items force", () => {
  for (const lead of ["This appendix is normative.", "Each case below is a conformance requirement."]) {
    assert.deepEqual(requirementRecordProblems(specWith(lead), item(5)), [], lead);
  }
});

test("a lead-in that negates normative force gives its items none", () => {
  for (const lead of [
    "This appendix is non-normative.",
    "This appendix is not normative.",
    "Each case below is not a conformance requirement.",
  ]) {
    assert.notDeepEqual(requirementRecordProblems(specWith(lead), item(5)), [], lead);
  }
});

const conditionSpec = [
  "# Core",
  "",
  "## 3. Rules",
  "",
  "When `foo` is present the server MUST reject the request.",
  "",
].join("\n");
const withCondition = (condition: string): RequirementRecord => ({
  coreLine: 5,
  evidenceMethod: "exchange",
  id: "T-2",
  level: "must",
  role: "resource-server",
  text: "When `foo` is present the server MUST reject the request.",
  trigger: { kind: "core-condition", coreLine: 5, condition },
});

test("a condition that restates the cited line is sound", () => {
  assert.deepEqual(requirementRecordProblems(conditionSpec, withCondition("`foo` is present")), []);
});

test("a condition that names the same code span but inverts the cited line is refused", () => {
  assert.notDeepEqual(requirementRecordProblems(conditionSpec, withCondition("`foo` is absent")), []);
});
