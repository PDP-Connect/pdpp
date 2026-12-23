// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fault table of the client self-test, checked from the committed files alone (about 20 seconds). Every defect names the
// duty it breaks (chosen by hand in FAULT_DUTIES); the rows agree with themselves and with the conforming client's verdicts;
// a record with no verdict under a defect is unrun. What a defect does now, and so whether the committed rows and the
// coverage table are still true, is run in self-test-client-results.test.ts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ADMITTED_NO_OPS,
  coverageTsv,
  FAULT_DEFECTS,
  FAULT_DUTIES,
  faultRow,
  faultsTsv,
  parseFaultsTsv,
} from "../src/targets/self-test-client-fault-table.ts";
import { CLIENT_SINGLE_DEFECTS } from "../src/targets/self-test-client-faults.ts";
import { clientVerdicts, measureCleanRun } from "../src/targets/self-test-client-measure.ts";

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

test("a record with no verdict under a defect is unrun, so the defect cannot be on-duty", () => {
  const clean = new Map([
    ["R-1", "pass"],
    ["R-2", "pass"],
  ]);
  const duty = Object.keys(FAULT_DUTIES)[0] as string;
  // R-2 is absent: its case was not run (a deselected case, or one that never produced a record).
  const row = faultRow(duty, clean, new Map([["R-1", "fail"]]));
  assert.deepEqual({ fails: row.fails, kind: row.kind, unrun: row.unrun }, { fails: ["R-1"], kind: "breaks-upstream", unrun: ["R-2"] });
  assert.equal(faultRow(duty, clean, new Map([["R-1", "fail"], ["R-2", "pass"]])).kind, "on-duty");
  assert.equal(faultRow(duty, clean, clean).kind, "no-effect");
});

test("a record that fails in the defect-free group run is never credited to a defect", () => {
  const clean = new Map([
    ["R-1", "pass"],
    ["R-2", "pass"],
  ]);
  const duty = Object.keys(FAULT_DUTIES)[0] as string;
  const faulty = new Map([
    ["R-1", "fail"],
    ["R-2", "fail"],
  ]);
  // R-2 fails in the group context with no defect at all (setup, order, timing): that failure is not the defect's.
  const row = faultRow(duty, clean, faulty, new Map([["R-1", "pass"], ["R-2", "fail"]]));
  assert.deepEqual({ fails: row.fails, kind: row.kind, unrun: row.unrun }, { fails: ["R-1"], kind: "breaks-upstream", unrun: ["R-2"] });
});
