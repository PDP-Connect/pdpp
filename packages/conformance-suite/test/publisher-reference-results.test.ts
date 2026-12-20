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
  // The conforming references fail nothing (a tested-fail would be a defect of a reference, never an expectation).
  assert.deepEqual(countPublisherBuckets(rows), {
    "tested-pass": 24,
    "tested-fail": 0,
    "statement-only": 19,
    "out-of-role": 3,
    "not-yet-tested": 26,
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
    // Every open row says which kind of open it is: nothing decides it, no form is chosen, or the input is synthetic.
    if (row.bucket !== "out-of-role") {
      assert.ok(row.whyOpen, `${row.id} has no why_open`);
    }
  }
  // A pass is credited only when EVERY form a publisher may publish passes: no form fails and none is incomplete.
  for (const row of rows.filter((candidate) => candidate.bucket === "tested-pass")) {
    assert.ok(row.forms.length > 0, row.id);
    assert.ok(row.forms.every((form) => form.endsWith(":pass")), `${row.id}: ${row.forms.join(" ")}`);
  }
  // A record that passes on one form and is incomplete on another is open, and says why.
  const split = rows.filter((candidate) => candidate.whyOpen === "form-incomplete");
  assert.equal(split.length, 7);
  for (const row of split) {
    assert.equal(row.bucket, "not-yet-tested", row.id);
    assert.equal(row.verdict, "pass", row.id);
    assert.ok(row.forms.some((form) => form.endsWith(":incomplete")), row.id);
    assert.match(row.basis, /incomplete on/u, row.id);
  }
});

test("no record whose pass rests on a form the suite invented is credited as tested", () => {
  const row = rows.find((candidate) => candidate.id === "C7-6");
  assert.equal(row?.bucket, "not-yet-tested");
  assert.equal(row?.whyOpen, "form-not-chosen");
  assert.equal(row?.verdict, "pass");
});

test("every twin fails exactly the records it declares, and none fails nothing", () => {
  assert.deepEqual(faultMismatches(faults), []);
  const counts = countFaults(faults);
  assert.equal(counts.failNothing, 0);
  assert.equal(counts.faults, 119);
  assert.equal(counts.exactlyOne, 51);
  assert.equal(counts.moreThanOne, 68);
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
        // A shareable report omits the deployment and applicability evidence seven verdict rules read.
        assert.equal(result.status, "incomplete", key);
      } else {
        assert.equal(result.status, "pass", `${key} ${check}`);
      }
    }
  }
});

test("a permission names its governing duties and a twin that fails the bound", () => {
  const ids = new Set(CORE_RECORDS.map((record) => record.id));
  const faultNames = new Set(faults.map((fault) => fault.fault));
  for (const row of rows.filter((candidate) => candidate.governedBy.length)) {
    assert.equal(row.bucket, "out-of-role", row.id);
    for (const duty of row.governedBy) {
      assert.ok(ids.has(duty), `${row.id} names ${duty}, which is not a record of the catalogue`);
    }
    if (row.failableBy) {
      assert.ok(faultNames.has(row.failableBy), `${row.id} names ${row.failableBy}, which is not a twin`);
      const twin = faults.find((fault) => fault.fault === row.failableBy);
      assert.ok(
        row.governedBy.some((duty) => twin?.fails.includes(duty)),
        `${row.failableBy} fails none of ${row.governedBy.join(", ")}`
      );
    } else {
      // A permission with no failing twin says no twin composes a binding or defines a partial update.
      assert.ok(["4.6-14", "4.7-32"].includes(row.id), row.id);
      assert.match(row.basis, /No twin (composes a binding|defines a partial update)/u, row.id);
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
