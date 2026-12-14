// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { RecordResult } from "../src/report/record-result.ts";
import type { AssessmentReport } from "../src/report/result.ts";
import { countRecords, withStatementAnswers } from "../src/report/result.ts";
import { INPUT, reason } from "../src/report/verdict.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import type { StatementAnswer } from "../src/requirements/statements.ts";
import {
  assertStatementSubject,
  buildStatementList,
  isStatementRecommendation,
  readStatementAnswers,
} from "../src/requirements/statements.ts";

const release = "fixture-release";
const list = buildStatementList(release);
const answerFile = (answers: readonly StatementAnswer[]) => ({
  schemaVersion: 1,
  suiteRelease: release,
  listDigest: list.listDigest,
  product: "fixture-product",
  revision: "fixture-revision",
  answers,
});
const signed = CORE_RECORDS.filter(({ evidenceMethod }) => evidenceMethod === "signed-statement");
function requireRecord(
  testRecord: (record: RequirementRecord) => boolean,
  records: readonly RequirementRecord[] = signed
): RequirementRecord {
  const record = records.find(testRecord);
  assert.ok(record, "the locked catalog supplies the fixture");
  return record;
}
const isRequired = (record: RequirementRecord) => record.level === "must" || record.level === "must-not";
const firstRequired = requireRecord(isRequired);
const anotherRequired = requireRecord((record) => isRequired(record) && record.id !== firstRequired.id);
const should = requireRecord(isStatementRecommendation);
const conditional = requireRecord((record) => isRequired(record) && record.trigger.kind !== "unconditional");
const unconditional = requireRecord((record) => isRequired(record) && record.trigger.kind === "unconditional");
const aggregate = requireRecord((record) => record.evidenceMethod === "aggregate", CORE_RECORDS);

test("current catalog produces one deterministic statement item per signed-statement record, excluding the aggregate", () => {
  assert.equal(list.schemaVersion, 1);
  assert.equal(list.coreRevision, SPEC_SOURCE.revision);
  assert.ok(signed.length > 0);
  assert.equal(list.statements.length, signed.length);
  assert.deepEqual(
    list.statements.map(({ recordId, coreLine, coreText }) => [recordId, coreLine, coreText]),
    signed.map(({ id, coreLine, text }) => [id, coreLine, text])
  );
  assert.equal(
    list.statements.some(({ recordId }) => recordId === aggregate.id),
    false
  );
  const canonical = list.statements.map(({ recordId, coreLine, coreText, statement }) => [
    recordId,
    coreLine,
    coreText,
    statement,
  ]);
  assert.equal(list.listDigest, createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex"));
});

test("binding, completeness and inapplicability are checked without requesting evidence", () => {
  const empty = answerFile([]);
  assert.deepEqual(readStatementAnswers(empty, release).answers, []);
  assert.throws(() => readStatementAnswers({ ...empty, schemaVersion: 2 }, release), /schemaVersion/u);
  assert.throws(() => readStatementAnswers({ ...empty, suiteRelease: "old" }, release), /release and list digest/u);
  assert.throws(() => readStatementAnswers({ ...empty, listDigest: "other" }, release), /release and list digest/u);
  assert.throws(
    () => assertStatementSubject(readStatementAnswers(empty, release), "another product", empty.revision),
    /product and revision/u
  );
  const meets = { recordId: firstRequired.id, status: "meets" } as const;
  assert.throws(() => readStatementAnswers(answerFile([meets, meets]), release), /Duplicate/u);
  assert.throws(
    () => readStatementAnswers(answerFile([meets, { ...meets, recordId: aggregate.id }]), release),
    /Unknown recordId/u
  );
  assert.throws(() => readStatementAnswers(answerFile([{ ...meets, evidenceUrl: "/fixture" }]), release), /absolute/u);
  assert.throws(
    () => readStatementAnswers(answerFile([{ recordId: should.id, status: "does-not-meet" }]), release),
    /reason/u
  );
  assert.throws(
    () =>
      readStatementAnswers(
        answerFile([{ recordId: unconditional.id, status: "not-applicable", reason: "Absent" }]),
        release
      ),
    /unconditional/u
  );
  const valid = [
    {
      recordId: conditional.id,
      status: "not-applicable",
      reason: "Synthetic condition absent",
      evidenceUrl: "https://example.invalid/fixture",
    },
  ] as const;
  assert.deepEqual(readStatementAnswers(answerFile(valid), release).answers, valid);
});

function slot(record: RequirementRecord): Extract<RecordResult, { readonly state: "selected" }> {
  return {
    state: "selected",
    record,
    verdict: "not-run",
    evidenceMode: "attested",
    reasons: [reason.input(INPUT.statementList, "Fixture statement slot")],
    caseIds: [],
  };
}

function assessment(records: readonly RecordResult[]): AssessmentReport {
  return {
    assessmentVersion: "3",
    subject: { id: "fixture-product", version: "fixture-revision", limits: [] },
    spec: SPEC_SOURCE,
    records,
    counts: countRecords(records),
    required: [],
    should: [],
    may: [],
    signedStatements: [],
    exitCode: 2,
  };
}

test("answers do not add a Pass, decide an unanswered record, or promote an aggregate", () => {
  const aggregateRow = {
    record: aggregate,
    caseIds: [],
    state: "uncovered",
    why: "no-case",
    text: "Fixture aggregate coverage gap",
  } as const;
  const unanswered = slot(anotherRequired);
  const base = assessment([slot(firstRequired), unanswered, slot(should), aggregateRow]);
  const file = readStatementAnswers(
    answerFile([
      { recordId: firstRequired.id, status: "meets" },
      { recordId: should.id, status: "does-not-meet", reason: "Synthetic recommendation departure" },
    ]),
    release
  );
  const report = withStatementAnswers(base, file);
  assert.equal(report.records[0]?.declaredAnswer?.status, "meets");
  assert.equal(report.counts.selected.pass, 0);
  assert.equal(report.counts.selected.warning, 1);
  assert.equal(report.records[1], unanswered);
  assert.equal(report.records[3], aggregateRow);
  assert.equal(report.exitCode, 2);
});

test("a declared Fail stays separate and a case observation takes precedence", () => {
  const observed = { ...slot(firstRequired), caseIds: ["synthetic-case"] };
  const file = readStatementAnswers(
    answerFile([
      { recordId: firstRequired.id, status: "does-not-meet" },
      { recordId: anotherRequired.id, status: "does-not-meet" },
    ]),
    release
  );
  const base = assessment([observed, slot(anotherRequired)]);
  const report = withStatementAnswers(
    {
      ...base,
      required: [
        {
          caseId: "synthetic-case",
          requirement: firstRequired,
          outcome: "pass",
          evidence: [{ source: "Fixture", observation: "Observed ordinary result" }],
        },
      ],
    },
    file
  );
  assert.equal(report.records[0], observed);
  assert.equal(report.records[1]?.declaredAnswer?.status, "does-not-meet");
  assert.equal(report.counts.selected.fail, 1);
  assert.equal(report.exitCode, 1);
});
