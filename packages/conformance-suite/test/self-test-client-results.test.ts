// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client self-test accounts for every client record of the catalog exactly once, and the committed result table is
// what the conforming reference client produces now. One clean assessment, about ten seconds.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestClientAdapter } from "../src/targets/self-test-client.ts";
import {
  CLIENT_DISPOSITIONS,
  classifyClientRecords,
  clientResultsTsv,
  countClientBuckets,
  faultCoveredIds,
} from "../src/targets/self-test-client-results.ts";

const createClientTarget = () => new SelfTestClientAdapter();
const { assessment } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget }, true);
assert.ok(assessment);
const coverage = readFileSync(new URL("../targets/self-test-client.fault-coverage.tsv", import.meta.url), "utf8");
const rows = classifyClientRecords(assessment, faultCoveredIds(coverage));

test("every client record is in exactly one bucket", () => {
  const clientRecords = assessment.records.filter((row) => row.record.role === "client");
  assert.equal(rows.length, clientRecords.length);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  const counts = countClientBuckets(rows);
  assert.equal(
    Object.values(counts).reduce((sum, count) => sum + count, 0),
    rows.length
  );
  // The conforming reference client fails nothing.
  assert.equal(counts["tested-fail"], 0);
});

test("a record is tested only when a seeded fault turns it to a fail", () => {
  const covered = faultCoveredIds(coverage);
  for (const row of rows.filter((candidate) => candidate.bucket === "tested-pass")) {
    assert.ok(covered.has(row.id), row.id);
  }
});

test("a permission names the duty that governs it and a case that can fail that duty", () => {
  const caseIds = new Set(ALL_CASES.map(({ caseId }) => caseId));
  const recordIds = new Set(rows.map((row) => row.id));
  for (const row of rows.filter((candidate) => candidate.governedBy.length)) {
    for (const duty of row.governedBy) {
      assert.ok(recordIds.has(duty), `${row.id} names ${duty}, which is not a client record`);
    }
    assert.ok(
      [...caseIds].some((caseId) => caseId.startsWith(row.failableBy)),
      `${row.id} names ${row.failableBy}, which is not a case`
    );
  }
  for (const [id, disposition] of Object.entries(CLIENT_DISPOSITIONS)) {
    assert.ok(disposition.basis.length > 20, `${id} has no basis`);
  }
});

test("the governing duty of the processing-profile permission is accounted for", () => {
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const id of ["7.13-1", "7.13-2", "CL-19a"]) {
    assert.equal(byId.get(id)?.bucket, "statement-only", id);
  }
  assert.match(byId.get("7.13-1")?.basis ?? "", /7\.13-2/);
});

test("the committed result table is what the reference client produces", () => {
  const committed = readFileSync(new URL("../targets/self-test-client.results.tsv", import.meta.url), "utf8");
  assert.equal(clientResultsTsv(rows), committed);
});
