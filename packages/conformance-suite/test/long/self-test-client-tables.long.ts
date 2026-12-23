// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The long run of the client self-test's tables: every seeded defect through one full assessment of the suite, one at a
// time, about 25 minutes. It belongs in a CI lane (see docs/client-reference-target.md), never on a developer desktop.
//
//   node --import tsx --test test/long/self-test-client-tables.long.ts                         # check the committed tables
//   PDPP_CLIENT_TABLES_WRITE=1 node --import tsx --test test/long/self-test-client-tables.long.ts   # rewrite them
//
// It does two things the default test (test/self-test-client-results.test.ts) does not:
//
// - it checks the derivation the default test uses (a group run of only the cases that decide a passing record, several
//   defects at once) against the plain definition: a full assessment per defect, serial. If the two ever differ, the
//   default test's rows are not the rows of a full run, and this stops;
// - it is the only code that rewrites targets/self-test-client.{faults,fault-coverage,results}.tsv.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { ALL_CASES, runAssessedSuite } from "../../src/suite.ts";
import { SelfTestClientAdapter } from "../../src/targets/self-test-client.ts";
import { coverageTsv, FAULT_DEFECTS, type FaultRow, faultRow, faultsTsv } from "../../src/targets/self-test-client-fault-table.ts";
import { clientVerdicts, measureCleanRun } from "../../src/targets/self-test-client-measure.ts";
import { classifyClientRecords, clientResultsTsv } from "../../src/targets/self-test-client-results.ts";
import { deriveFaultRows, measureEvidence } from "../../src/targets/self-test-client-verify.ts";

const path = (name: string) => new URL(`../../targets/${name}`, import.meta.url);
const write = process.env.PDPP_CLIENT_TABLES_WRITE === "1";

async function verdictsUnder(defect: string) {
  const createClientTarget = () => new SelfTestClientAdapter([defect], defect);
  const { assessment } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget }, true);
  assert.ok(assessment, defect);
  return clientVerdicts(assessment);
}

test("every seeded defect, run in full, gives the committed tables and the rows the default test derives", { timeout: 3 * 60 * 60 * 1000 }, async () => {
  const clean = await measureCleanRun();
  const verdicts = clientVerdicts(clean.assessment);
  const rows: FaultRow[] = [];
  for (const defect of FAULT_DEFECTS) {
    rows.push(faultRow(defect, verdicts, await verdictsUnder(defect)));
  }
  assert.equal(faultsTsv(await deriveFaultRows(clean)), faultsTsv(rows), "the group derivation is not the full run");
  const evidence = await measureEvidence(clean, rows);
  const files = {
    "self-test-client.faults.tsv": faultsTsv(rows),
    "self-test-client.fault-coverage.tsv": coverageTsv(rows, verdicts),
    "self-test-client.results.tsv": clientResultsTsv(classifyClientRecords(clean.assessment, evidence)),
  };
  for (const [name, text] of Object.entries(files)) {
    if (write) {
      writeFileSync(path(name), text);
    } else {
      assert.equal(readFileSync(path(name), "utf8"), text, name);
    }
  }
});
