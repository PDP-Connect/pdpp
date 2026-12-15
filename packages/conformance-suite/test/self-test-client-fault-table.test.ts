// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fault table of the client self-test: every seeded defect names the one duty it breaks, and the records it turns to a
// failure are the records recorded in targets/self-test-client.faults.tsv. The table is checked in full against the
// committed file. Three defects are run live in every test run; set PDPP_CLIENT_FAULT_TABLE=all to run every defect
// (one assessment each, about ten seconds apiece), which is also how scripts/client-fault-table.ts writes the table.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { AssessmentReport } from "../src/report/result.ts";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestClientAdapter } from "../src/targets/self-test-client.ts";
import {
  type ClientVerdicts,
  dutyOf,
  FAULT_DEFECTS,
  faultRow,
  parseFaultsTsv,
} from "../src/targets/self-test-client-fault-table.ts";

const read = (name: string) => readFileSync(new URL(`../targets/${name}`, import.meta.url), "utf8");
const rows = parseFaultsTsv(read("self-test-client.faults.tsv"));
const results = read("self-test-client.results.tsv")
  .trimEnd()
  .split("\n")
  .slice(1)
  .map((line) => line.split("\t"));
// Every record the reference client passes has a row; it is a tested pass only when some defect fails it.
const testedPass = new Set(results.filter(([, , verdict]) => verdict === "pass").map(([id]) => id));

function verdictsOf(assessment: AssessmentReport | undefined): ClientVerdicts {
  assert.ok(assessment);
  return new Map(
    assessment.records.flatMap((row) =>
      row.record.role === "client" && row.state === "selected" ? [[row.record.id, row.verdict] as const] : []
    )
  );
}

async function assess(defect?: string): Promise<ClientVerdicts> {
  const createClientTarget = () => new SelfTestClientAdapter(defect === undefined ? [] : [defect], defect);
  const { assessment } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget }, true);
  return verdictsOf(assessment);
}

test("every seeded defect is in the table once, names one duty, and fails only records the reference client passes", () => {
  assert.deepEqual(
    rows.map((row) => row.defect).toSorted(),
    [...FAULT_DEFECTS].toSorted()
  );
  for (const row of rows) {
    assert.equal(row.duty, dutyOf(row.fails), row.defect);
    assert.ok(row.duty === "" || row.fails.includes(row.duty), row.defect);
    for (const id of row.fails) {
      assert.ok(testedPass.has(id), `${row.defect} fails ${id}, which the reference client does not pass`);
    }
  }
});

test("the coverage table agrees with the fault table", () => {
  const lines = read("self-test-client.fault-coverage.tsv").trimEnd().split("\n").slice(1);
  assert.equal(lines.length, testedPass.size);
  for (const line of lines) {
    const [id = "", count = "", faults = ""] = line.split("\t");
    const expected = rows.filter((row) => row.fails.includes(id)).map((row) => row.defect);
    assert.equal(Number(count), expected.length, id);
    assert.equal(faults, expected.join(" ") || "(no fault)", id);
  }
});

test("a defect run now fails what the table says it fails", async () => {
  const clean = await assess();
  const all = process.env.PDPP_CLIENT_FAULT_TABLE === "all";
  const sampled = all ? rows : [rows.find((row) => row.fails.length === 1), rows.find((row) => row.fails.length > 3)];
  const chosen = [...sampled, rows.find((row) => !row.fails.length)].filter((row) => row !== undefined);
  assert.ok(chosen.length);
  for (const row of chosen) {
    assert.deepEqual(faultRow(row.defect, clean, await assess(row.defect)), row, row.defect);
  }
});
