// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client self-test accounts for every client record of the catalog exactly once, and every committed table is what the
// reference client and the seeded defects produce now. Nothing is read from a file the same script wrote and nothing is
// digested:
//
// - the verdicts are from one clean assessment, run here;
// - the fault table is derived here: every counted defect against every case that decides a record the reference client
//   passes, so a row's kind and its fails and unrun lists are what the run gives, and a record with no verdict is unrun
//   (src/targets/self-test-client-verify.ts);
// - what each case took from the client, alone on the conforming client and alone under the defect that fails it, and the
//   peer exchanges its verdict rests on, are measured here, case by case.
//
// Several minutes (the defects run PDPP_CLIENT_TABLE_CONCURRENCY at a time; the default is 8). The long run that rewrites the
// tables and checks this derivation against full assessments is test/long/self-test-client-tables.long.ts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ALL_CASES } from "../src/suite.ts";
import { coverageTsv, faultsTsv } from "../src/targets/self-test-client-fault-table.ts";
import { clientVerdicts, measureCleanRun } from "../src/targets/self-test-client-measure.ts";
import {
  CLIENT_DISPOSITIONS,
  classifyClientRecords,
  clientResultsTsv,
  countClientBuckets,
} from "../src/targets/self-test-client-results.ts";
import { STATEMENT_REASONS } from "../src/targets/self-test-client-statements.ts";
import { deriveFaultRows, measureEvidence, tableMismatches } from "../src/targets/self-test-client-verify.ts";

const read = (name: string) => readFileSync(new URL(`../targets/${name}`, import.meta.url), "utf8");
const clean = await measureCleanRun();
const verdicts = clientVerdicts(clean.assessment);
const derived = await deriveFaultRows(clean);
const evidence = await measureEvidence(clean, derived);
const rows = classifyClientRecords(clean.assessment, evidence);
const committed = { coverage: read("self-test-client.fault-coverage.tsv"), faults: read("self-test-client.faults.tsv") };

test("the committed fault and coverage tables are what every defect does now", () => {
  assert.deepEqual(tableMismatches(derived, verdicts, committed), []);
});

test("a fault table that relabels a breaks-upstream row as on-duty, clears its unrun and regenerates the coverage does not pass", () => {
  const broken = derived.find((row) => row.kind === "breaks-upstream");
  assert.ok(broken, "some defect breaks a case upstream of its duty");
  const forged = derived.map((row) => (row === broken ? { ...row, kind: "on-duty" as const, unrun: [] } : row));
  const mismatches = tableMismatches(derived, verdicts, { coverage: coverageTsv(forged, verdicts), faults: faultsTsv(forged) });
  assert.ok(mismatches.length >= 1);
  assert.match(mismatches.join(" "), new RegExp(broken.defect, "u"));
});

test("every client record is in exactly one bucket, and the reference client fails none", () => {
  const clientRecords = clean.assessment.records.filter((row) => row.record.role === "client");
  assert.deepEqual(
    rows.map((row) => row.id).toSorted(),
    clientRecords.map((row) => row.record.id).toSorted()
  );
  assert.equal(countClientBuckets(rows)["tested-fail"], 0);
});

test("a pass is counted only for a record some on-duty defect fails, and as peer-pass only when no case takes a value from the client and the basis names the exchanges", () => {
  const covered = new Set(evidence.confirmedBy.keys());
  for (const row of rows.filter((candidate) => candidate.bucket === "peer-pass" || candidate.bucket === "oracle-pass")) {
    assert.ok(covered.has(row.id), row.id);
    const cleanReads = row.cases.flatMap((caseId) => evidence.caseReads.get(caseId.split("@")[0] ?? caseId) ?? []);
    const faultReads = (evidence.confirmedBy.get(row.id) ?? []).flatMap((defect) =>
      row.cases.flatMap((caseId) => evidence.faultReads.get(`${defect}|${caseId.split("@")[0] ?? caseId}`) ?? [])
    );
    const exchanges = evidence.exchanges.get(row.id) ?? [];
    const peerJudged = cleanReads.length === 0 && faultReads.length === 0 && exchanges.length > 0;
    assert.equal(row.bucket === "peer-pass", peerJudged, row.id);
    if (row.bucket === "peer-pass") {
      for (const exchange of exchanges) {
        assert.ok(row.basis.includes(exchange), `${row.id} basis does not name ${exchange}`);
      }
    }
    assert.notEqual(row.basis, "", row.id);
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
