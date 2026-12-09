// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashCases } from "../scripts/test-source-hash.ts";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "scoreboard.ts");

function req(id: string, caseIds: string[]) {
  return { state: "selected", caseIds, record: { id } };
}

// A tiny suite tree: one case object per id, each with a run function, in one file.
function writeSuite(dir: string, bodies: Record<string, string> = {}) {
  mkdirSync(join(dir, "src", "tests"), { recursive: true });
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022" }, include: ["src/**/*.ts"] }));
  const cases = ["a", "b", "c", "open"].map(
    (id) => `  { caseId: "${id}", run() { return "${bodies[id] ?? id}"; } },`,
  );
  writeFileSync(join(dir, "src", "tests", "cases.ts"), `export const cases = [\n${cases.join("\n")}\n];\n`);
}

function runScoreboard(
  promotions: unknown[],
  records: unknown[],
  expectOk = true,
  // Source bodies the suite has now; the rows are stamped from the default bodies.
  now: Record<string, string> = {},
) {
  const root = mkdtempSync(join(tmpdir(), "scoreboard-"));
  try {
    const reviewed = join(root, "reviewed-suite");
    writeSuite(reviewed);
    const stamps = hashCases(reviewed, promotions.map((p) => (p as { test: string }).test));
    const stamped = promotions.map((p) => {
      const row = p as { test: string; sourceHash?: string };
      return { ...row, sourceHash: row.sourceHash ?? stamps[row.test]?.hash, sourceHashScope: "case" };
    });
    const suite = join(root, "suite");
    writeSuite(suite, now);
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
    writeFileSync(promoFile, JSON.stringify(stamped));
    const out = spawnSync(
      process.execPath,
      ["--import", "tsx", SCRIPT, root, "--promotions", promoFile, "--suite", suite, "--json"],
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
  reviewerFamily: "muse",
  makerFamily: "claude",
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
    mapped: 6,
    fullyChecked: 2,
    partlyChecked: 2,
    of: 6,
    uncovered: 0,
  });
  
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

test("a row whose reviewer family equals its maker family, or lacks either, is refused and listed", () => {
  const report = runScoreboard(
    [
      entry("family:a"),
      entry("family:b", { reviewerFamily: "claude" }),
      entry("family:c", { makerFamily: undefined }),
    ],
    [req("R1", ["a@x"]), req("R2", ["b@x"]), req("R3", ["c@x"])],
  );
  assert.equal(report.numbers.N1.finishedAndPromoted, 1);
  assert.equal(report.numbers.N2.fullyChecked, 1);
  assert.deepEqual(report.refusedPromotions, [
    { test: "family:b", reason: "reviewer and maker are both claude" },
    { test: "family:c", reason: "missing makerFamily" },
  ]);
  assert.deepEqual(report.stalePromotions, []);
});

test("an edit to the promoted test drops the promotion; an edit to another test does not", () => {
  const report = runScoreboard(
    [entry("family:a"), entry("family:b")],
    [req("R1", ["a@x"]), req("R2", ["b@x"])],
    true,
    { a: "edited", c: "unrelated edit" },
  );
  assert.equal(report.numbers.N1.finishedAndPromoted, 1);
  assert.equal(report.numbers.N2.fullyChecked, 1);
  assert.deepEqual(
    report.stalePromotions.map((s: { test: string }) => s.test),
    ["family:a"],
  );
  assert.deepEqual(report.refusedPromotions, []);
});

test("a row with no source hash, or whose test no longer exists, is stale", () => {
  const report = runScoreboard(
    [entry("family:a", { sourceHash: "0".repeat(64) }), entry("family:gone", { sourceHash: "1".repeat(64) })],
    [req("R1", ["a@x"])],
  );
  assert.equal(report.numbers.N1.finishedAndPromoted, 0);
  assert.deepEqual(
    report.stalePromotions.map((s: { test: string; current: string | null }) => [s.test, s.current === null]),
    [["family:a", false], ["family:gone", true]],
  );
});
