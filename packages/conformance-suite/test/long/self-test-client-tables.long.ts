// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The long run of the client self-test's tables: every seeded defect through one full assessment of the suite, about 25
// minutes. It belongs in a CI lane, not on a developer desktop, and the default test run (test/) never runs it.
//
//   node --import tsx --test test/long/self-test-client-tables.long.ts                         # check the committed tables
//   PDPP_CLIENT_TABLES_WRITE=1 node --import tsx --test test/long/self-test-client-tables.long.ts   # rewrite them
//
// It is the only code that may rewrite targets/self-test-client.{faults,fault-coverage,results}.tsv and
// targets/self-test-client.tables.json. A table row is only as true as the last time this ran, so the default test fails
// when the inputs of the tables change (see src/targets/self-test-client-verify.ts) until this has run and its output is committed.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { ALL_CASES, runAssessedSuite } from "../../src/suite.ts";
import { SelfTestClientAdapter } from "../../src/targets/self-test-client.ts";
import { coverageTsv, FAULT_DEFECTS, type FaultRow, faultRow, faultsTsv } from "../../src/targets/self-test-client-fault-table.ts";
import { clientVerdicts, measureCleanRun } from "../../src/targets/self-test-client-measure.ts";
import { classifyClientRecords, clientResultsTsv } from "../../src/targets/self-test-client-results.ts";
import { measureEvidence, tableDigest } from "../../src/targets/self-test-client-verify.ts";

const path = (name: string) => new URL(`../../targets/${name}`, import.meta.url);
const write = process.env.PDPP_CLIENT_TABLES_WRITE === "1";

async function verdictsUnder(defect: string) {
  const createClientTarget = () => new SelfTestClientAdapter([defect], defect);
  const { assessment } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget }, true);
  assert.ok(assessment, defect);
  return clientVerdicts(assessment);
}

test("every seeded defect, run in full, gives the committed tables", { timeout: 3 * 60 * 60 * 1000 }, async () => {
  const clean = await measureCleanRun();
  const verdicts = clientVerdicts(clean.assessment);
  const rows: FaultRow[] = [];
  for (const defect of FAULT_DEFECTS) {
    rows.push(faultRow(defect, verdicts, await verdictsUnder(defect)));
  }
  const { evidence, stale } = await measureEvidence(clean, rows);
  assert.deepEqual(stale, []);
  const files = {
    "self-test-client.faults.tsv": faultsTsv(rows),
    "self-test-client.fault-coverage.tsv": coverageTsv(rows, verdicts),
    "self-test-client.results.tsv": clientResultsTsv(classifyClientRecords(clean.assessment, evidence)),
    "self-test-client.tables.json": `${JSON.stringify(tableDigest(rows, verdicts, clean.assessment), null, 2)}\n`,
  };
  for (const [name, text] of Object.entries(files)) {
    if (write) {
      writeFileSync(path(name), text);
    } else {
      assert.equal(readFileSync(path(name), "utf8"), text, name);
    }
  }
});
