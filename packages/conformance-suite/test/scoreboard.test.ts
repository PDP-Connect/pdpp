// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "scoreboard.ts");

function req(id: string, caseIds: string[]) {
  return { state: "selected", caseIds, record: { id } };
}

function runScoreboard(promotions: unknown[], records: unknown[], expectOk = true) {
  const root = mkdtempSync(join(tmpdir(), "scoreboard-"));
  try {
    mkdirSync(join(root, "evidence", "private"), { recursive: true });
    writeFileSync(join(root, "assessment.json"), JSON.stringify({ records }));
    writeFileSync(
      join(root, "evidence", "manifest.json"),
      JSON.stringify({ commandMode: "full-suite" }),
    );
    const cases = ["a", "b", "c"];
    writeFileSync(
      join(root, "evidence", "private", "results.json"),
      JSON.stringify({
        runs: [{}],
        receipts: [
          ...cases.map((caseId) => ({ caseId: `family:${caseId}`, kind: "family", outcome: "pass" })),
          { caseId: "family:open", kind: "family", outcome: "not-run" },
        ],
        legacy: [],
        family: [],
      }),
    );
    const promoFile = join(root, "promoted.json");
    writeFileSync(promoFile, JSON.stringify(promotions));
    const out = spawnSync(
      process.execPath,
      ["--import", "tsx", SCRIPT, root, "--promotions", promoFile, "--json"],
      { encoding: "utf8" },
    );
    if (!expectOk) {
      return out;
    }
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const entry = (t: string, extra: object = {}) => ({
  test: t,
  reviewer: "r",
  coreLines: [10],
  commit: "c",
  note: "n",
  ...extra,
});

test("N2 keeps fully and partly checked apart", () => {
  const report = runScoreboard(
    [
      entry("family:a"),
      entry("family:b", { partial: true, unchecked: "the error body" }),
      entry("family:c", { partial: true, unchecked: "the header" }),
      entry("family:open"),
    ],
    [
      req("R1", ["a@x"]), // full
      req("R2", ["b@x"]), // only partial
      req("R3", ["b@x", "a@x"]), // partial plus full: full
      req("R4", ["open@x"]), // promoted but not finished
      req("R5", ["zzz@x"]), // not in the run
      req("R6", ["b@x", "c@x"]), // all partial
    ],
  );
  assert.deepEqual(report.numbers.N2, {
    fullyChecked: 2,
    partlyChecked: 2,
    of: 6,
    uncovered: 0,
  });
  assert.equal("covered" in report.numbers.N2, false);
});

test("unchecked parts list one row per partial promoted test", () => {
  const report = runScoreboard(
    [
      entry("family:a"),
      entry("family:b", { partial: true, unchecked: "the error body", coreLines: [449, 450] }),
    ],
    [req("R1", ["a@x"])],
  );
  assert.deepEqual(report.uncheckedParts, [
    { test: "family:b", coreLines: [449, 450], unchecked: "the error body" },
  ]);
});

test("a partial entry without an unchecked phrase is refused", () => {
  const out = runScoreboard([entry("family:b", { partial: true })], [req("R1", ["b@x"])], false);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /needs an "unchecked" phrase/u);
});
