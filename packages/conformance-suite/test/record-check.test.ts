// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { requirementLevelCoverageProblems, requirementRecordProblems } from "../src/requirements/record-check.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const NO_MUST_KEYWORD = /no must keyword/u;
const NUMBERED_ITEM_PREFIX = /^\s*\d+\.\s+/u;
const NOT_VERBATIM = /not verbatim/u;
const NEEDS_LEAD_IN_LINE = /needs a leadInLine/u;
const CONFORMANCE_REQUIREMENT = /conformance requirement/u;
const MANDATORY_KEYWORD = /\b(?:MUST|REQUIRED|SHALL)\b/u;
const MISSING_CONDITION_SOURCE = /cites no Core line|does not state the condition/u;
const DISCONNECT_SHOULD_SENTENCE = /An AS that offers clients a way to disconnect SHOULD support[^.]*\./u;
const CONDITION_NOT_STATED = /does not state the condition/u;
const NOT_AT_CORE_LINE = /does not start at coreLine/u;
const LIST_ITEM_PREFIX = /^\s*(?:\d+\.|[-*])\s+/u;
const LEAD_IN_DOES_NOT_GOVERN = /lead-in does not govern/u;
const NO_SHOULD_KEYWORD = /no should keyword/u;
const NOT_AT_SENTENCE_END = /does not end at a sentence boundary/u;
const NOT_AT_SENTENCE_START = /does not start at coreLine at a sentence start/u;
const OTHER_SECTION = /another section/u;
const MIXED_LINE_2110_UNCOVERED = /8\.L2110e\/8\.L2110f: line 2110 holds a must-not keyword/u;
const MUST_NOT_LEVEL = /must-not/u;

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
  assert.match(requirementRecordProblems(spec, withoutLeadIn).join(), NO_MUST_KEYWORD);
});

test("text that is not verbatim on its line is refused", () => {
  assert.match(
    requirementRecordProblems(spec, { ...listItem, text: "authenticate every grantor;" }).join(),
    NOT_VERBATIM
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
  assert.match(requirementRecordProblems(spec, record).join(), NO_MUST_KEYWORD);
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
  const next = lines[start + 3]?.replace(NUMBERED_ITEM_PREFIX, "").slice(0, 40) ?? "";
  assert.match(requirementRecordProblems(spec, { ...record, text: `before approval. ${next}` }).join(), NOT_VERBATIM);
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
  assert.match(requirementRecordProblems(spec, unbound).join(), NEEDS_LEAD_IN_LINE);
  assert.match(requirementRecordProblems(spec, { ...record, leadInLine: row - 3 }).join(), NEEDS_LEAD_IN_LINE);
});

test("a line naming the cases below conformance requirements binds their rows", () => {
  const force = lineOf("Each case below is a conformance requirement on the roles it names");
  assert.ok(force > 0);
  assert.match(lines[force - 1] ?? "", CONFORMANCE_REQUIREMENT);
  assert.doesNotMatch(lines[force - 1] ?? "", MANDATORY_KEYWORD);
});

// Oracle strictness: a record cannot sit on the wrong Core sentence or carry a made-up condition.

const aliasLine = lineOf("A recipient MUST NOT transfer its token");
const tokenRecord: RequirementRecord = {
  coreLine: aliasLine,
  evidenceMethod: "signed-statement",
  id: "3.x-token-transfer",
  level: "must-not",
  role: "client",
  text: "A recipient MUST NOT transfer its token or let an ungranted party exercise it.",
  trigger: { kind: "unconditional" },
};

test("an unconditional duty cannot be made conditional with an unrelated Core line", () => {
  const unrelated = lineOf("The owner MAY revoke a grant at the AS by a deployment-defined means.");
  assert.ok(unrelated > 0);
  const record: RequirementRecord = {
    ...tokenRecord,
    trigger: { kind: "core-condition", coreLine: unrelated, condition: "The deployment is a test deployment." },
  };
  assert.match(requirementRecordProblems(spec, record).join(), MISSING_CONDITION_SOURCE);
});

test("a condition line that is a heading or blank states nothing", () => {
  const heading = lineOf("### Revocation {#revocation}");
  const record: RequirementRecord = {
    ...tokenRecord,
    trigger: { kind: "core-condition", coreLine: heading, condition: "The owner revokes a grant." },
  };
  assert.match(requirementRecordProblems(spec, record).join(), MISSING_CONDITION_SOURCE);
});

test("a condition Core states in the governing sentence is accepted", () => {
  const line = lineOf("An AS that offers clients a way to disconnect SHOULD support");
  const record: RequirementRecord = {
    ...tokenRecord,
    id: "9.x-rfc7009",
    coreLine: line,
    level: "should",
    role: "authorization-server",
    text: lines[line - 1]?.match(DISCONNECT_SHOULD_SENTENCE)?.[0] ?? "",
    trigger: { kind: "core-condition", coreLine: line, condition: "The AS offers clients a way to disconnect." },
  };
  assert.deepEqual(requirementRecordProblems(spec, record), []);
});

test("a condition that inverts the Core sentence it cites is refused", () => {
  const line = lineOf("An AS that offers clients a way to disconnect SHOULD support");
  const record: RequirementRecord = {
    ...tokenRecord,
    id: "9.x-rfc7009",
    coreLine: line,
    level: "should",
    role: "authorization-server",
    text: lines[line - 1]?.match(DISCONNECT_SHOULD_SENTENCE)?.[0] ?? "",
    trigger: {
      kind: "core-condition",
      coreLine: line,
      condition: "The AS does not offer clients a way to disconnect.",
    },
  };
  assert.match(requirementRecordProblems(spec, record).join(), CONDITION_NOT_STATED);
});

test("text that starts mid-sentence is refused", () => {
  assert.match(
    requirementRecordProblems(spec, {
      ...tokenRecord,
      text: "MUST NOT transfer its token or let an ungranted party exercise it.",
    }).join(),
    NOT_AT_CORE_LINE
  );
});

test("text that stops before its sentence ends is refused", () => {
  assert.match(
    requirementRecordProblems(spec, { ...tokenRecord, text: "A recipient MUST NOT transfer its token" }).join(),
    NOT_AT_SENTENCE_END
  );
});

test("a lead-in from an earlier section cannot give a list item its keyword", () => {
  const farLead = lineOf("An authorization server that issues a grant with `grantors` MUST:");
  const stray = lineOf("Support is OPTIONAL.");
  assert.ok(stray > 0);
  const record: RequirementRecord = {
    ...listItem,
    coreLine: stray + 4,
    leadInLine: farLead,
    text: lines[stray + 3]?.replace(LIST_ITEM_PREFIX, "").trim() ?? "",
  };
  assert.match(requirementRecordProblems(spec, record).join(), LEAD_IN_DOES_NOT_GOVERN);
});

test("a lead-in separated from its item by a heading does not govern it", () => {
  const force = lineOf("A conformant resource server MUST implement this interface");
  const later = lineOf("### Revocation {#revocation}") + 2;
  const record: RequirementRecord = {
    coreLine: later,
    evidenceMethod: "exchange",
    id: "9.x-other-section",
    leadInLine: force,
    level: "normative-statement",
    role: "resource-server",
    text: lines[later - 1]?.trim() ?? "",
    trigger: { kind: "unconditional" },
  };
  assert.match(requirementRecordProblems(spec, record).join(), LEAD_IN_DOES_NOT_GOVERN);
});

test("NOT RECOMMENDED is a should-not duty and not a should duty", () => {
  const synthetic = "## Caching\n\nA server is NOT RECOMMENDED to cache grants.\n";
  const base: RequirementRecord = {
    coreLine: 3,
    evidenceMethod: "exchange",
    id: "x.not-recommended",
    level: "should-not",
    role: "authorization-server",
    text: "A server is NOT RECOMMENDED to cache grants.",
    trigger: { kind: "unconditional" },
  };
  assert.deepEqual(requirementRecordProblems(synthetic, base), []);
  assert.match(requirementRecordProblems(synthetic, { ...base, level: "should" }).join(), NO_SHOULD_KEYWORD);
});

test("a duty with MUST and a recommendation does not let one keyword certify the other level", () => {
  const record: RequirementRecord = { ...tokenRecord, level: "should" };
  assert.match(requirementRecordProblems(spec, record).join(), NO_SHOULD_KEYWORD);
});

test("a clause of a sentence is not a sentence: a duty inside a longer sentence cites the whole sentence", () => {
  const synthetic = "## Tokens\n\n1. SHOULD give every token a finite expiration and SHOULD issue it from a family.\n";
  const whole: RequirementRecord = {
    coreLine: 3,
    evidenceMethod: "exchange",
    id: "x.first",
    level: "should",
    role: "authorization-server",
    text: "SHOULD give every token a finite expiration and SHOULD issue it from a family.",
    trigger: { kind: "unconditional" },
  };
  assert.deepEqual(requirementRecordProblems(synthetic, whole), []);
  assert.match(
    requirementRecordProblems(synthetic, { ...whole, text: "SHOULD give every token a finite expiration" }).join(),
    NOT_AT_SENTENCE_END
  );
  assert.match(
    requirementRecordProblems(synthetic, { ...whole, text: "SHOULD issue it from a family." }).join(),
    NOT_AT_SENTENCE_START
  );
});

test("a condition that Core states in another section is accepted only when the duty names it", () => {
  const synthetic = [
    "## A",
    "",
    "A server that offers widgets MAY list them.",
    "",
    "## B",
    "",
    "The duty is stated here and MUST hold.",
    "",
  ].join("\n");
  const duty: RequirementRecord = {
    coreLine: 7,
    evidenceMethod: "exchange",
    id: "x.cross",
    level: "must",
    role: "authorization-server",
    text: "The duty is stated here and MUST hold.",
    trigger: { kind: "core-condition", coreLine: 3, condition: "The server offers widgets." },
  };
  assert.match(requirementRecordProblems(synthetic, duty).join(), OTHER_SECTION);
});

// A mixed sentence (MAY ... but MUST NOT ...) is covered only when each keyword has a record of its level.
test("every Core record set covers each keyword occurrence of the sentences it quotes", () => {
  assert.deepEqual(requirementLevelCoverageProblems(CORE_RECORDS), []);
});

test("downgrading the MUST NOT record of a mixed sentence leaves its prohibition uncovered", () => {
  const downgraded = CORE_RECORDS.map((record) =>
    record.id === "8.L2110f" ? { ...record, level: "may" as const } : record
  );
  const target = CORE_RECORDS.find((record) => record.id === "8.L2110f");
  assert.ok(target);
  assert.deepEqual(
    requirementRecordProblems(spec, { ...target, level: "may" }),
    [],
    "the per-record oracle cannot see it"
  );
  assert.match(requirementLevelCoverageProblems(downgraded).join(), MIXED_LINE_2110_UNCOVERED);
});

test("a MUST sentence is not covered by a MUST NOT record, and the reverse", () => {
  const base: RequirementRecord = {
    coreLine: 1,
    evidenceMethod: "exchange",
    id: "x-1",
    level: "must",
    role: "client",
    text: "A client MUST NOT keep data, and MUST report it.",
    trigger: { kind: "unconditional" },
  };
  assert.match(requirementLevelCoverageProblems([{ ...base, level: "must" }]).join(), MUST_NOT_LEVEL);
  assert.deepEqual(
    requirementLevelCoverageProblems([
      { ...base, level: "must" },
      { ...base, id: "x-2", level: "must-not" },
    ]),
    []
  );
});

const receiptSpec = "## Receipts\n\nIf the client has verified the grant, the server MUST issue a receipt.\n";
const receiptRecord = (condition: string): RequirementRecord => ({
  coreLine: 3,
  evidenceMethod: "exchange",
  id: "x.receipt",
  level: "must",
  role: "authorization-server",
  text: "If the client has verified the grant, the server MUST issue a receipt.",
  trigger: { kind: "core-condition", coreLine: 3, condition },
});

test("a condition that inverts Core with extra words that leave no exact overlap is refused", () => {
  const problems = requirementRecordProblems(
    receiptSpec,
    receiptRecord("The client has not yet fully and independently verified the grant.")
  );
  assert.match(problems.join(), CONDITION_NOT_STATED);
});

test("a paraphrase that keeps Core's polarity is accepted", () => {
  assert.deepEqual(
    requirementRecordProblems(
      receiptSpec,
      receiptRecord("The client has already fully and independently verified the grant.")
    ),
    []
  );
});
