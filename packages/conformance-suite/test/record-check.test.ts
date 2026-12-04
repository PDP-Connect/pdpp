// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const lines = spec.split("\n");
const lineOf = (needle: string) => lines.findIndex((line) => line.includes(needle)) + 1;

const listLead = lineOf("An authorization server that issues a grant with `grantors` MUST:");
const listItem: RequirementRecord = {
  coreLine: listLead + 2,
  evidenceMethod: "exchange",
  id: "7.x-grantor-auth",
  leadInLine: listLead,
  level: "must",
  role: "authorization-server",
  text: "authenticate each listed grantor;",
  trigger: { kind: "core-condition", coreLine: listLead, condition: "The AS issues a grant with grantors." },
};

test("a keyword-free list item is sound when its lead-in carries the keyword", () => {
  assert.deepEqual(requirementRecordProblems(spec, listItem), []);
});

test("a keyword-free list item without its lead-in has no keyword", () => {
  const { leadInLine: _, ...withoutLeadIn } = listItem;
  assert.match(requirementRecordProblems(spec, withoutLeadIn).join(), /no must keyword/);
});

test("text that is not verbatim on its line is refused", () => {
  assert.match(requirementRecordProblems(spec, { ...listItem, text: "authenticate every grantor;" }).join(), /not verbatim/);
});

test("a MUST NOT sentence does not satisfy a must record", () => {
  const line = lineOf("A recipient MUST NOT transfer its token");
  const record: RequirementRecord = {
    coreLine: line,
    evidenceMethod: "signed-statement",
    id: "3.x-token-transfer",
    level: "must",
    role: "client",
    text: "A recipient MUST NOT transfer its token or let an ungranted party exercise it.",
    trigger: { kind: "unconditional" },
  };
  assert.match(requirementRecordProblems(spec, record).join(), /no must keyword/);
  assert.deepEqual(requirementRecordProblems(spec, { ...record, level: "must-not" }), []);
});

test("every token family record is sound", () => {
  assert.deepEqual(
    TOKEN_LIFECYCLE_CASES.flatMap((item) => requirementRecordProblems(spec, item.requirement)),
    [],
  );
});
