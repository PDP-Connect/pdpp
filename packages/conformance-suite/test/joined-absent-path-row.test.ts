// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Joining the parts of one run: a part that only measured an absent path leaves the record to the part that decided it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecordResult } from "../src/report/record-result.ts";
import { contributesJoinedRow } from "../src/run/assessment-join.ts";

const row = (code: string, absentPaths: readonly unknown[]) =>
  ({
    state: "selected",
    verdict: "not-run",
    record: { id: "7.23-3", role: "authorization-server" },
    caseIds: ["7.23-3/absent-path"],
    reasons: [{ code, text: "synthetic" }],
    absentPaths,
  }) as unknown as RecordResult;

test("an absent-path placeholder does not outvote the part that decided the record", () => {
  assert.equal(contributesJoinedRow(row("fixture:deciding-observation", [{}]), []), false);
});

test("any other not-run reason still stands in the joined report", () => {
  assert.equal(contributesJoinedRow(row("fixture:held-data", [{}]), []), true);
  assert.equal(contributesJoinedRow(row("fixture:deciding-observation", []), []), true);
});
