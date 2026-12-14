// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CORE_RECORDS, requirementRecord, requirementRecords } from "../src/requirements/records/index.ts";
import { INPUT } from "../src/report/verdict.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { RECORD_DISCLOSURE_CASES } from "../src/tests/record-disclosure.ts";

function ids(prefix: string): string[] {
  return CORE_RECORDS.filter((record) => record.id.startsWith(prefix)).map((record) => record.id);
}

function triggerCondition(id: string): string {
  const { trigger } = requirementRecord(id);
  if (trigger.kind === "unconditional") {
    assert.fail(`${id} must have an explicit Core condition`);
  }
  return trigger.condition;
}

test("fx20 requirement records split duties at their evidence boundaries", () => {
  const expectedIds = [
    "RS-19",
    "RS-19-expired",
    "RS-19-revoked",
    "RS-15b",
    "RS-15c",
    "RS-9a",
    "RS-9a-lookup-order",
    "S10-token-security-21a",
    "S10-token-security-21b",
    "5.5-4",
    "6.11-1a",
    "6.11-1b",
    "5.R942-3a",
    "5.R942-3b",
    "6.R1090-5a",
    "6.R1090-5b",
    "6.8-12a",
    "6.8-12b",
    "4.2-2a",
    "4.2-2b",
    "4.3-1",
    "8.4-4a",
    "8.4-4b",
    "8.3-17a",
    "8.3-17b",
    "8.L1959a",
    "8.L1959b",
    "8.L1959c",
    "8.L1960a",
    "8.L1960b",
    "8.L1961a",
    "7-1650-0",
    "7.18-20",
    "7.2-13",
  ];
  for (const id of expectedIds) {
    assert.ok(
      CORE_RECORDS.some((record) => record.id === id),
      id
    );
  }

  assert.deepEqual(requirementRecord("RS-19").trigger, {
    kind: "core-condition",
    coreLine: 2036,
    condition: "when a token was presented and rejected",
  });
  assert.equal(requirementRecord("RS-19-expired").trigger.kind, "core-condition");
  assert.equal(requirementRecord("RS-19-revoked").trigger.kind, "core-condition");
  assert.equal(requirementRecord("RS-15b").trigger.kind, "core-condition");
  assert.equal(requirementRecord("RS-15c").trigger.kind, "core-condition");
  assert.equal(requirementRecord("RS-9a-lookup-order").trigger.kind, "unconditional");
  assert.ok(triggerCondition("RS-15b").includes("client-token"));
  assert.ok(triggerCondition("RS-15c").includes("after grant issuance"));
  assert.equal(requirementRecord("RS-9a").text, requirementRecord("RS-9a-lookup-order").text);
  assert.equal(requirementRecord("S10-token-security-21a").trigger.kind, "core-condition");
  assert.equal(requirementRecord("S10-token-security-21b").trigger.kind, "core-condition");
  assert.ok(triggerCondition("5.5-4").includes("language map"));
  assert.ok(triggerCondition("6.11-1a").includes("optional stream"));
  assert.equal(triggerCondition("6.11-1b"), "a `required` stream");
  assert.ok(triggerCondition("5.R942-3a").includes("remote schema"));
  assert.ok(triggerCondition("5.R942-3b").includes("check fails"));
  assert.ok(triggerCondition("6.R1090-5a").includes("lacks a non-empty"));
  assert.ok(triggerCondition("6.R1090-5b").includes("outside Appendix A"));
  assert.equal(requirementRecord("5.5-4").role, "declaration-publisher");
  assert.equal(requirementRecord("6.8-12b").role, "client");
  assert.equal(requirementRecord("4.2-2a").role, "collection-runtime");
  assert.equal(requirementRecord("4.2-2b").role, "collection-runtime");
  assert.equal(requirementRecord("4.3-1").trigger.kind, "core-condition");
  assert.ok(triggerCondition("4.3-1").includes("stored record version has a value"));
  assert.equal(requirementRecord("8.4-4a").trigger.kind, "unconditional");
  assert.equal(requirementRecord("8.4-4b").trigger.kind, "unconditional");
  assert.equal(requirementRecord("8.3-17a").trigger.kind, "core-condition");
  assert.equal(requirementRecord("8.3-17b").trigger.kind, "core-condition");
  assert.equal(triggerCondition("8.3-17a"), "A separated RS");
  assert.equal(triggerCondition("8.3-17b"), "A separated RS");
  for (const id of ["8.L1959a", "8.L1959b", "8.L1959c"]) {
    assert.equal(requirementRecord(id).trigger.kind, "core-condition", id);
  }
  for (const id of ["8.L1960a", "8.L1960b"]) {
    assert.equal(requirementRecord(id).trigger.kind, "core-condition", id);
  }
  for (const id of ["8.L1961a"]) {
    assert.equal(requirementRecord(id).trigger.kind, "core-condition", id);
  }
  assert.equal(triggerCondition("8.L1959a"), "Client");
  assert.equal(triggerCondition("8.L1960a"), "Owner");
  assert.equal(triggerCondition("8.L1961a"), "Any other kind");
  assert.equal(requirementRecord("7-1650-0").trigger.kind, "core-condition");
  assert.ok(triggerCondition("7-1650-0").includes("effective time"));
  assert.equal(requirementRecord("7.18-20").trigger.kind, "core-condition");

  const envelopeCase = RECORD_DISCLOSURE_CASES.find(
    (item) => item.caseId === "4.3-6/declined-envelope-omits-optional-stream-or-blocks-required-stream"
  );
  assert.equal(envelopeCase?.clauseId, "4.3-6");
  assert.deepEqual(
    requirementRecords(["4.3-6"]).map((record) => record.id),
    ["4.3-6a", "4.3-6b"]
  );
  assert.throws(() => requirementRecords(["4.3-6", "4.3-6a"]));
  const earlierDisplayCase = registeredFamilyCaseList().find(
    (item) => item.caseId === "7.2-13/authorization-family-earlier-consent-text-retained"
  );
  assert.deepEqual(
    earlierDisplayCase?.requirements.map((record) => record.id),
    ["7.2-13", "AS-34d"]
  );

  const registeredRequirementIds = new Set(
    registeredFamilyCaseList().flatMap((item) => item.requirements.map((record) => record.id))
  );
  for (const id of ["RS-19-expired", "RS-19-revoked"]) {
    assert.equal(registeredRequirementIds.has(id), false, `${id} must remain unjudged until a case observes it`);
  }
  const decidingCase = "8.12-11/captured-first-lookup-order";
  const registered = registeredFamilyCaseList();
  for (const [lookupRow, oldWireCase] of [
    ["8.L2234a", "RS-5b/client-request-predicates-rejected"],
    ["RS-9a-lookup-order", "RS-9a/filter-rejected-before-declaration"],
  ] as const) {
    const citing = registered.filter((item) => item.requirements.some((record) => record.id === lookupRow));
    const deciding = citing.filter((item) => item.unjudged?.[lookupRow] === undefined);
    assert.deepEqual(deciding.map((item) => item.caseId), [decidingCase]);
    assert.equal(deciding[0]?.receiptOnly, true);
    assert.equal(deciding[0]?.verdict, "per-record");
    assert.ok(!deciding[0]?.statementResidue?.includes(lookupRow));
    const wire = citing.find((item) => item.caseId === oldWireCase);
    assert.ok(wire, `${oldWireCase} must retain its statement-residue record`);
    assert.deepEqual(wire.statementResidue, [lookupRow]);
    assert.equal(wire.recordNeeds?.[lookupRow]?.code, `input:${INPUT.statementList}`);
    for (const item of citing.filter((candidate) => candidate.caseId !== decidingCase)) {
      assert.ok(item.unjudged?.[lookupRow], `${lookupRow} must remain unjudged in unobserving ${item.caseId}`);
    }
  }
});

test("fx20 record text matches Core plain text after Markdown emphasis normalization", () => {
  const coreLines = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8").split("\n");
  for (const id of ["3.0-2a", "3.0-2b", "4.6-9a", "4.7-5", "4.7-11", "4.7-24", "4.7-28", "4.7-31"]) {
    const record = requirementRecord(id);
    const sourceLine = coreLines[record.coreLine - 1];
    assert.ok(sourceLine, id);
    const sourceText = sourceLine.replaceAll("**", "");
    assert.equal(sourceText.slice(0, record.text.length), record.text, id);
  }
  assert.deepEqual(ids("8.L1961"), ["8.L1961a"]);
});
