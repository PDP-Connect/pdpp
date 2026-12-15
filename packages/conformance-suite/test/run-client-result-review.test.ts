// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { coverage, recordsDocument, type RecordRow } from "../src/run/result-folder.ts";

const row = (id: string, verdict: string): RecordRow => ({
  role: "client",
  id,
  verdict,
  reasons: [],
});

test("catalogue rows that did not run are not decided records", () => {
  const rows = [row("a", "not-run"), row("b", "not-applicable"), row("c", "uncovered")];
  const result = coverage(rows, new Set(), [], 3);
  assert.equal(result.decidedRecords, 0);
  assert.equal(result.notRun, 1);
  assert.equal(result.everyRecordRan, false);
});

test("records output retains control outcomes without inventing catalogue rows", () => {
  const rows = [row("a", "pass")];
  const controls = [{ id: "session/granted-stream-is-read", outcome: "fail" as const }];
  assert.deepEqual(recordsDocument(rows, controls), {
    format: "pdpp-run-records/1",
    counts: { pass: 1 },
    rows,
    controls,
  });
});
