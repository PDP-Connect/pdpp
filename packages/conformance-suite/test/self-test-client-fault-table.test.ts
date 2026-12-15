// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fault table of the client self-test, checked without the 25 minutes it takes to write. Every defect names the duty it
// breaks (chosen by hand in FAULT_DUTIES); the coverage table is recomputed from the fault table; the digest of both tables and of
// what they were computed from must match, so a change to the defects, the cases, the clean verdicts or the code that
// gives a defect its behaviour fails here until test/long/self-test-client-tables.long.ts has run and its output is committed.
// The live check that a defect fails the records its row names is in self-test-client-results.test.ts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ADMITTED_NO_OPS,
  coverageTsv,
  FAULT_DEFECTS,
  FAULT_DUTIES,
  faultsTsv,
  parseFaultsTsv,
} from "../src/targets/self-test-client-fault-table.ts";
import { CLIENT_SINGLE_DEFECTS } from "../src/targets/self-test-client-faults.ts";
import { clientVerdicts, measureCleanRun } from "../src/targets/self-test-client-measure.ts";
import { tableDigest } from "../src/targets/self-test-client-verify.ts";

const read = (name: string) => readFileSync(new URL(`../targets/${name}`, import.meta.url), "utf8");
const rows = parseFaultsTsv(read("self-test-client.faults.tsv"));
const clean = await measureCleanRun();
const verdicts = clientVerdicts(clean.assessment);

test("every counted defect is in the table once; the switches that do nothing are not counted", () => {
  assert.deepEqual(
    rows.map((row) => row.defect).toSorted(),
    [...FAULT_DEFECTS].toSorted()
  );
  assert.deepEqual(
    CLIENT_SINGLE_DEFECTS.filter((defect) => !FAULT_DEFECTS.includes(defect)).toSorted(),
    [...ADMITTED_NO_OPS].toSorted()
  );
  assert.deepEqual(Object.keys(FAULT_DUTIES).toSorted(), [...FAULT_DEFECTS].toSorted());
});

test("an on-duty defect fails the duty it names; every record a defect fails is one the reference client passes", () => {
  const recordIds = new Set(verdicts.keys());
  for (const row of rows) {
    assert.ok(recordIds.has(row.duty), `${row.defect} names ${row.duty}, which is not a client record`);
    if (row.kind === "on-duty") {
      assert.ok(row.fails.includes(row.duty), `${row.defect} is on-duty for ${row.duty} and does not fail it`);
      assert.equal(row.unrun.length, 0, row.defect);
    }
    if (row.kind === "breaks-upstream") {
      assert.ok(row.unrun.length > 0, row.defect);
    }
    if (row.kind === "no-effect") {
      assert.deepEqual([...row.fails, ...row.unrun], [], row.defect);
    }
    for (const id of [...row.fails, ...row.unrun]) {
      assert.equal(verdicts.get(id), "pass", `${row.defect}: ${id} is not a pass on the reference client`);
    }
  }
});

test("the coverage table is the on-duty rows of the fault table", () => {
  assert.equal(faultsTsv(rows), read("self-test-client.faults.tsv"));
  assert.equal(coverageTsv(rows, verdicts), read("self-test-client.fault-coverage.tsv"));
});

test("the tables are those of the current defects, cases, verdicts and defect code", () => {
  assert.deepEqual(tableDigest(rows, verdicts, clean.assessment), JSON.parse(read("self-test-client.tables.json")));
});
