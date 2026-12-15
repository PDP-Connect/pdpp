// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client self-test accounts for every client record of the catalog exactly once, and the committed result table is
// what the reference client produces now, with nothing taken from a file the same script wrote:
//
// - the verdicts are from one clean assessment, run here;
// - the records a seeded defect fails are re-run here for every on-duty row, in group runs of only the cases that decide
//   the record (src/targets/self-test-client-verify.ts), so a row that no longer fails its record stops the test;
// - which cases read the client's own account is measured here, case by case.
//
// About three minutes. The long run that writes the tables is test/long/self-test-client-tables.long.ts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ALL_CASES } from "../src/suite.ts";
import { parseFaultsTsv } from "../src/targets/self-test-client-fault-table.ts";
import { measureCleanRun } from "../src/targets/self-test-client-measure.ts";
import {
  CLIENT_DISPOSITIONS,
  classifyClientRecords,
  clientResultsTsv,
  countClientBuckets,
} from "../src/targets/self-test-client-results.ts";
import { STATEMENT_REASONS } from "../src/targets/self-test-client-statements.ts";
import { measureEvidence } from "../src/targets/self-test-client-verify.ts";

const read = (name: string) => readFileSync(new URL(`../targets/${name}`, import.meta.url), "utf8");
const clean = await measureCleanRun();
const faultRows = parseFaultsTsv(read("self-test-client.faults.tsv"));
const { evidence, stale } = await measureEvidence(clean, faultRows);
const rows = classifyClientRecords(clean.assessment, evidence);

test("every row of the fault table that says a defect fails a record is true now", () => {
  assert.deepEqual(stale, []);
});

test("every client record is in exactly one bucket, and the reference client fails none", () => {
  const clientRecords = clean.assessment.records.filter((row) => row.record.role === "client");
  assert.deepEqual(
    rows.map((row) => row.id).toSorted(),
    clientRecords.map((row) => row.record.id).toSorted()
  );
  assert.equal(countClientBuckets(rows)["tested-fail"], 0);
});

test("a pass is counted only for a record some on-duty defect fails, and as peer-observed only when no case reads the client's own account", () => {
  const covered = new Set(evidence.faultCovered);
  for (const row of rows.filter((candidate) => candidate.bucket === "peer-pass" || candidate.bucket === "oracle-pass")) {
    assert.ok(covered.has(row.id), row.id);
    const reads = row.cases.flatMap((caseId) => evidence.caseBasis.get(caseId)?.reads ?? []);
    assert.equal(row.bucket === "oracle-pass", reads.length > 0, row.id);
  }
  // A passing record with no covering defect is not a pass.
  for (const row of rows.filter((candidate) => candidate.verdict === "pass" && !covered.has(candidate.id))) {
    assert.equal(row.bucket, "not-yet-tested", row.id);
  }
});

test("a permission is out of role only when its named case, run alone, is failed by a defect that breaks a governing duty", () => {
  const caseIds = new Set(ALL_CASES.map(({ caseId }) => caseId));
  for (const row of rows.filter((candidate) => CLIENT_DISPOSITIONS[candidate.id]?.governedBy)) {
    assert.ok(caseIds.has(row.failableBy) || row.cases.includes(row.failableBy), `${row.id} names ${row.failableBy}, which is not a case`);
    assert.equal(row.bucket === "out-of-role", evidence.governingFailed.has(row.id), row.id);
  }
});

test("every statement-only record gives its own reason", () => {
  const statements = rows.filter((row) => row.bucket === "statement-only");
  assert.ok(statements.length > 0);
  assert.equal(new Set(statements.map((row) => row.basis)).size, statements.length);
  for (const row of statements) {
    assert.equal(row.basis, STATEMENT_REASONS[row.id], row.id);
  }
});

test("the committed result table is what the reference client produces", () => {
  assert.equal(clientResultsTsv(rows), read("self-test-client.results.tsv"));
});
