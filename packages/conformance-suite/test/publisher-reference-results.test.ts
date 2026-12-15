// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The publisher and collection-runtime reference targets account for every record of their six roles exactly once, every
// seeded twin fails exactly the records it declares, and the committed tables are what the references produce now. Every
// reference is a few milliseconds of in-process work, so every twin runs on every test run.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  countFaults,
  faultMismatches,
  publisherCoverageTsv,
  publisherFaultRows,
  publisherFaultsTsv,
} from "../src/publisher/fault-table.ts";
import {
  classifyPublisherRecords,
  countPublisherBuckets,
  PUBLISHER_DISPOSITIONS,
  PUBLISHER_ROLES,
  publisherResultsTsv,
  statementListRemovals,
} from "../src/publisher/records.ts";
import { observeAll, referenceBreaks } from "../src/publisher/run.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const observations = await observeAll();
const breaks = referenceBreaks();
const faults = publisherFaultRows(observations, breaks);
const rows = classifyPublisherRecords(observations);
const read = (name: string) => readFileSync(new URL(`../targets/publisher-reference.${name}.tsv`, import.meta.url), "utf8");

test("the catalogue holds 72 records of the six roles and each is in exactly one bucket", () => {
  const records = CORE_RECORDS.filter((record) => (PUBLISHER_ROLES as readonly string[]).includes(record.role));
  assert.equal(records.length, 72);
  assert.equal(rows.length, records.length);
  assert.deepEqual(rows.map((row) => row.id).toSorted(), records.map((record) => record.id).toSorted());
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  const counts = countPublisherBuckets(rows);
  assert.equal(
    Object.values(counts).reduce((sum, count) => sum + count, 0),
    rows.length
  );
  // The conforming references fail nothing.
  assert.equal(counts["tested-fail"], 0);
  assert.deepEqual(counts, {
    "tested-pass": 32,
    "tested-fail": 0,
    "statement-only": 26,
    "out-of-role": 3,
    "not-yet-tested": 11,
  });
});

test("a record is a tested pass only when a seeded twin fails it", () => {
  for (const row of rows.filter((candidate) => candidate.bucket === "tested-pass")) {
    assert.equal(row.verdict, "pass", row.id);
    assert.ok(row.faults.length > 0, row.id);
    assert.ok(row.checks.length > 0, row.id);
  }
  for (const row of rows.filter((candidate) => candidate.bucket !== "tested-pass")) {
    assert.ok(row.basis.length > 20, `${row.id} has no basis`);
  }
});

test("every twin fails exactly the records it declares, and none fails nothing", () => {
  assert.deepEqual(faultMismatches(faults), []);
  const counts = countFaults(faults);
  assert.equal(counts.failNothing, 0);
  assert.equal(counts.faults, 42);
  assert.equal(counts.exactlyOne, 27);
  assert.equal(counts.moreThanOne, 15);
  // A twin only fails records of the roles it targets.
  for (const fault of faults) {
    for (const id of fault.fails) {
      assert.ok(
        rows.some((row) => row.id === id),
        `${fault.fault} fails ${id}, which is not a record of the six roles`
      );
    }
  }
});

test("every conforming reference passes everything it decides, except a synthetic observation file", () => {
  for (const [key, { results }] of Object.entries(observations)) {
    if (!key.endsWith("/conforming")) {
      continue;
    }
    for (const [check, result] of Object.entries(results)) {
      assert.ok(!Object.values(result.findings).includes("fail"), `${key} ${check}`);
      if (key.startsWith("profile-")) {
        // The check caps a synthetic file at incomplete; the rows for these records say so.
        assert.equal(result.status, "incomplete", key);
      } else if (key.startsWith("report-shareable/") && check === "report-verdicts") {
        // A shareable report omits the deployment evidence five verdict rules read.
        assert.equal(result.status, "incomplete", key);
      } else {
        assert.equal(result.status, "pass", `${key} ${check}`);
      }
    }
  }
});

test("a permission names its governing duties and a twin that fails the bound", () => {
  const ids = new Set(rows.map((row) => row.id));
  const faultNames = new Set(faults.map((fault) => fault.fault));
  for (const row of rows.filter((candidate) => candidate.governedBy.length)) {
    assert.equal(row.bucket, "out-of-role", row.id);
    for (const duty of row.governedBy) {
      assert.ok(ids.has(duty), `${row.id} names ${duty}, which is not a record of the six roles`);
    }
    if (row.failableBy) {
      assert.ok(faultNames.has(row.failableBy), `${row.id} names ${row.failableBy}, which is not a twin`);
      const twin = faults.find((fault) => fault.fault === row.failableBy);
      assert.ok(
        row.governedBy.some((duty) => twin?.fails.includes(duty)),
        `${row.failableBy} fails none of ${row.governedBy.join(", ")}`
      );
    } else {
      // The only permission with no failing twin says its governing duty is not yet tested.
      assert.equal(row.id, "4.6-14");
      assert.ok(row.governedBy.every((duty) => rows.find((other) => other.id === duty)?.bucket === "not-yet-tested"));
    }
  }
  for (const [id, disposition] of Object.entries(PUBLISHER_DISPOSITIONS)) {
    assert.ok(disposition.basis.length > 20, `${id} has no basis`);
  }
});

test("statement-only records are on the suite's signed statement list, and a check now decides three entries", () => {
  for (const row of rows.filter((candidate) => candidate.bucket === "statement-only")) {
    assert.equal(row.inStatementList, true, row.id);
  }
  assert.deepEqual(statementListRemovals(rows).toSorted(), ["6.8-10", "6.8-12a", "6.8-9"]);
  // The three whose twins fail but whose conforming file is synthetic stay on the list.
  for (const id of ["7.3-11", "7.8-2", "8.17-2"]) {
    const row = rows.find((candidate) => candidate.id === id);
    assert.equal(row?.bucket, "not-yet-tested", id);
    assert.equal(row?.inStatementList, true, id);
    assert.equal(row?.faults.length, 1, id);
  }
});

test("the committed tables are what the references produce", () => {
  assert.equal(publisherResultsTsv(rows), read("results"));
  assert.equal(publisherFaultsTsv(faults), read("faults"));
  assert.equal(publisherCoverageTsv(faults, rows), read("fault-coverage"));
});

test("the references are deterministic: a second run gives the same digests and verdicts", async () => {
  assert.deepEqual(await observeAll(), observations);
});
