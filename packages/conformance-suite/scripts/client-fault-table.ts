// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Run every seeded defect on its own against the reference client and write the fault table.
//
//   node --import tsx scripts/client-fault-table.ts targets/self-test-client.faults.tsv targets/self-test-client.fault-coverage.tsv
//
// One assessment per defect, one at a time: each assessment starts the suite's own peer and takes about ten seconds.
import { writeFileSync } from "node:fs";
import type { AssessmentReport } from "../src/report/result.ts";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestClientAdapter } from "../src/targets/self-test-client.ts";
import {
  type ClientVerdicts,
  coverageTsv,
  FAULT_DEFECTS,
  type FaultRow,
  faultRow,
  faultsTsv,
} from "../src/targets/self-test-client-fault-table.ts";

const [faultsOut, coverageOut] = process.argv.slice(2);
if (!(faultsOut && coverageOut)) {
  throw new Error("usage: client-fault-table.ts <faults.tsv> <coverage.tsv>");
}

async function verdicts(defect?: string): Promise<ClientVerdicts> {
  const createClientTarget = () => new SelfTestClientAdapter(defect === undefined ? [] : [defect], defect);
  const { assessment } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget }, true);
  if (!assessment) {
    throw new Error(`The client self-test did not produce an assessment for ${defect ?? "the conforming client"}.`);
  }
  return clientVerdicts(assessment);
}

function clientVerdicts(assessment: AssessmentReport): ClientVerdicts {
  const map = new Map<string, string>();
  for (const row of assessment.records) {
    if (row.record.role === "client" && row.state === "selected") {
      map.set(row.record.id, row.verdict);
    }
  }
  return map;
}

const clean = await verdicts();
const rows: FaultRow[] = [];
for (const defect of FAULT_DEFECTS) {
  rows.push(faultRow(defect, clean, await verdicts(defect)));
}
writeFileSync(faultsOut, faultsTsv(rows));
writeFileSync(coverageOut, coverageTsv(rows, clean));
console.error(
  JSON.stringify({
    faults: rows.length,
    failNothing: rows.filter((row) => !row.fails.length).map((row) => row.defect),
  })
);
