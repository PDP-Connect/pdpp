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
  assert.match(requirementRecordProblems(spec, withoutLeadIn).join(), /no must keyword/u);
});

test("text that is not verbatim on its line is refused", () => {
  assert.match(
    requirementRecordProblems(spec, { ...listItem, text: "authenticate every grantor;" }).join(),
    /not verbatim/u
  );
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
  assert.match(requirementRecordProblems(spec, record).join(), /no must keyword/u);
  assert.deepEqual(requirementRecordProblems(spec, { ...record, level: "must-not" }), []);
});

test("every token family record is sound", () => {
  assert.deepEqual(
    TOKEN_LIFECYCLE_CASES.flatMap((item) =>
      item.requirements.flatMap((record) => requirementRecordProblems(spec, record))
    ),
    []
  );
});

test("a list item wrapped over several Core lines is read whole, and stops at the next item", () => {
  const start = lineOf("15. For Core `data-access` details, resolves omitted instance IDs");
  const record: RequirementRecord = {
    coreLine: start,
    evidenceMethod: "exchange",
    id: "AS-15",
    leadInLine: lineOf("A conformant authorization server:"),
    level: "normative-statement",
    role: "authorization-server",
    text: "Binds exact resolved instances and all final decision fields to an immutable review revision or digest.",
    trigger: { kind: "unconditional" },
  };
  assert.deepEqual(requirementRecordProblems(spec, record), []);
  const next = lines[start + 3]?.replace(/^\s*\d+\.\s+/u, "").slice(0, 40) ?? "";
  assert.match(
    requirementRecordProblems(spec, { ...record, text: `before approval. ${next}` }).join(),
    /not verbatim/u
  );
});

test("a section's conformance statement can give a keyword-free duty its force", () => {
  const force = lineOf("A conformant resource server MUST implement this interface");
  const item = lineOf("3. If all checks pass, returns records filtered accordingly.");
  const record: RequirementRecord = {
    coreLine: item,
    evidenceMethod: "exchange",
    id: "8.x-filtered-return",
    leadInLine: force,
    level: "normative-statement",
    role: "resource-server",
    text: "If all checks pass, returns records filtered accordingly.",
    trigger: { kind: "unconditional" },
  };
  assert.ok(force > 0 && item > force);
  assert.deepEqual(requirementRecordProblems(spec, record), []);
});

test("a row of a table Core declares normative is a normative statement", () => {
  const force = lineOf("**The following field table is normative.**");
  const row = lineOf("| `version` | string | yes | Protocol metadata |");
  const record: RequirementRecord = {
    coreLine: row,
    evidenceMethod: "exchange",
    id: "7.x-grant-version",
    leadInLine: force,
    level: "normative-statement",
    role: "authorization-server",
    text: "This contract requires exactly `0.1.0`.",
    trigger: { kind: "unconditional" },
  };
  assert.deepEqual(requirementRecordProblems(spec, record), []);
  const { leadInLine: _, ...unbound } = record;
  assert.match(requirementRecordProblems(spec, unbound).join(), /needs a leadInLine/u);
  assert.match(requirementRecordProblems(spec, { ...record, leadInLine: row - 3 }).join(), /needs a leadInLine/u);
});

test("a line naming the cases below conformance requirements binds their rows", () => {
  const force = lineOf("Each case below is a conformance requirement on the roles it names");
  assert.ok(force > 0);
  assert.match(lines[force - 1] ?? "", /conformance requirement/u);
  assert.doesNotMatch(lines[force - 1] ?? "", /\b(?:MUST|REQUIRED|SHALL)\b/u);
});
