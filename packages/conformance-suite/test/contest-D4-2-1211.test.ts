// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeProseReading, proseDigest } from "../src/tests/prose-reading.ts";
import { detectedRestoreWording } from "../src/tests/restore-wording-evidence.ts";

test("D4-2 needs specific, independently read wording", () => {
  const lines = ["History loss and database-only restores are detected."];
  const clauses = detectedRestoreWording(["history-loss", "database-only"]);
  const reading = { reader: "Independent reader", proseDigest: proseDigest(lines), findings: {} };
  const judge = (findings: Record<string, "affirmed" | "contradicted">) =>
    judgeProseReading({ name: "durability", core: "D4-2", lines, clauses, reading: { ...reading, findings } });
  assert.equal(judge({}).outcome, "not-run");
  for (const clause of clauses) {
    assert.equal(judge({ [clause.id]: "contradicted" }).outcome, "fail");
  }
  assert.equal(judge(Object.fromEntries(clauses.map((clause) => [clause.id, "affirmed" as const]))).outcome, "pass");
});
