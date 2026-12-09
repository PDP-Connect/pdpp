// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ReleaseCoverage } from "../scripts/release-artifacts.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const script = fileURLToPath(new URL("../scripts/release-artifacts.ts", import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), "pdpp-release-artifacts-"));
const output = join(temporary, "release docs");
const secondOutput = join(temporary, "repeat");
const generated = [
  "CHALLENGE.md",
  "capability-items.md",
  "controls.md",
  "coverage.json",
  "coverage.md",
  "statements.md",
];

const invoke = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", script, ...args], { encoding: "utf8" });
const file = (name: string) => readFileSync(join(output, name), "utf8");

let first: ReturnType<typeof invoke>;
before(() => {
  // Exercise the actual CLI with an output directory that does not yet exist.
  first = invoke(output);
});
after(() => rmSync(temporary, { recursive: true, force: true }));

const SEPARATED = /^(?:For |In |A )?(?:a )?separated\b/iu;
const CO_LOCATED = /^(?:For |In |A )?(?:a )?co-located\b/iu;
const RECORD_ROW = /^\| `(?<id>[^`]+)` \| [^|]+ \| (?<line>\d+) \|/u;

test("release entry point creates every promised document in the requested directory, reproducibly", () => {
  assert.deepEqual(readdirSync(temporary).sort(), ["release docs"], first.stderr);
  assert.deepEqual(readdirSync(output).sort(), generated);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(invoke(secondOutput).status, 0);
  for (const name of generated) {
    assert.equal(file(name), readFileSync(join(secondOutput, name), "utf8"), name);
  }
  writeFileSync(join(output, "maintainer-notes.txt"), "Keep this file.");
  assert.equal(invoke(output).status, 0);
  assert.equal(file("maintainer-notes.txt"), "Keep this file.");
});

test("release coverage matches the selected Core MUST catalog, not the count of case links", () => {
  const coverage = JSON.parse(file("coverage.json")) as ReleaseCoverage;
  assert.deepEqual(
    coverage.profiles.map(({ topology }) => topology),
    ["co-located", "separated", "client"]
  );
  assert.deepEqual(
    coverage.profiles.map(({ roles }) => roles),
    [["authorization-server", "resource-server"], ["authorization-server", "resource-server"], ["client"]]
  );
  assert.ok(file("coverage.md").includes("not a conformance verdict"));
  for (const profile of coverage.profiles) {
    const expected = CORE_RECORDS.filter((record) => {
      if (!(profile.roles.some((role) => role === record.role) && record.level === "must")) {
        return false;
      }
      const condition = record.trigger.kind === "unconditional" ? "" : record.trigger.condition;
      if (profile.topology === "co-located" && SEPARATED.test(condition)) {
        return false;
      }
      return !(profile.topology === "separated" && CO_LOCATED.test(condition));
    });
    assert.deepEqual(
      profile.records.map(({ id }) => id),
      expected.map(({ id }) => id),
      profile.id
    );
    assert.equal(profile.totals.selectedMust, expected.length, profile.id);
    assert.equal(profile.totals.withoutStableCase + profile.totals.withStableCase, expected.length, profile.id);
    for (const { role, selectedMust, withStableCase, withoutStableCase } of profile.byRole) {
      assert.equal(selectedMust, expected.filter((record) => record.role === role).length, role);
      assert.equal(withoutStableCase + withStableCase, selectedMust, role);
    }
    assert.equal(
      profile.totals.withStableCase,
      profile.records.filter(({ stableCaseIds }) => stableCaseIds.length > 0).length
    );
    assert.equal(
      profile.totals.statementOnly,
      expected.filter(({ evidenceMethod }) => evidenceMethod === "signed-statement").length
    );
    assert.ok(
      profile.records.some(({ stableCaseIds }) => stableCaseIds.length > 0),
      profile.id
    );
    assert.ok(
      profile.records.some(({ status }) => status === "limited-case" || status === "no-stable-case"),
      profile.id
    );
    for (const record of profile.records) {
      assert.equal(record.hasStableCase, record.stableCaseIds.length > 0, record.id);
      const catalog = expected.find(({ id }) => id === record.id);
      assert.equal(record.coreText, catalog?.text, record.id);
      if (catalog?.evidenceMethod === "signed-statement") {
        assert.equal(record.status, "statement-only", record.id);
        assert.deepEqual(record.stableCaseIds, [], record.id);
      }
    }
  }
});

function markdownRows(text: string) {
  return text.split("\n").flatMap((line) => {
    const row = RECORD_ROW.exec(line)?.groups;
    return row ? [{ id: row.id, line: Number(row.line) }] : [];
  });
}

test("release statement and capability rows use exact catalog IDs and Core lines", () => {
  const statements = file("statements.md");
  const source = CORE_RECORDS.filter(({ evidenceMethod }) => evidenceMethod === "signed-statement");
  assert.deepEqual(
    markdownRows(statements),
    source.map(({ id, coreLine }) => ({ id, line: coreLine }))
  );
  assert.ok(statements.includes("Status | Evidence link"));
  const capability = CORE_RECORDS.filter(({ trigger }) => trigger.kind === "optional-capability");
  assert.deepEqual(
    markdownRows(file("capability-items.md")),
    capability.map(({ id, coreLine }) => ({ id, line: coreLine }))
  );
});

test("release controls and challenge template include all required headings and v1 operations", () => {
  const controls = file("controls.md");
  const expected = [
    ["deployment", 5, "4 / 4", "3 / 3", "3 / 3"],
    ["clients", 4, "43 / 41", "28 / 28", "0 / 0"],
    ["identities", 3, "13 / 8", "11 / 7", "0 / 0"],
    ["declare", 4, "117 / 106", "60 / 45", "0 / 0"],
    ["seed", 3, "89 / 71", "71 / 54", "0 / 0"],
    ["owner-review", 6, "83 / 72", "35 / 25", "0 / 0"],
    ["lifecycle", 5, "195 / 21", "21 / 21", "0 / 0"],
    ["clock", 1, "195 / 14", "194 / 16", "0 / 0"],
    ["restart", 2, "193 / 20", "191 / 20", "1 / 0"],
    ["peers", 5, "2 / 1", "32 / 18", "0 / 0"],
    ["app-driver", 7, "0 / 0", "0 / 0", "6 / 5"],
  ] as const;
  for (const [name, operationCount, ...counts] of expected) {
    const row = controls.split("\n").find((line) => line.startsWith(`| \`${name}\` | `));
    assert.ok(row, name);
    const [, operations, ...values] = row.slice(2, -2).split(" | ");
    assert.deepEqual(values, counts, name);
    const rows = operations?.split("<br>") ?? [];
    assert.equal(rows.length, operationCount, name);
    assert.ok(
      rows.every((item) => item.endsWith("(binding or tester step)")),
      name
    );
  }
  for (const example of ["boot()", "currentDeclaration(", "restoreBackup(", "privateSubjectId(", "surfaced()"]) {
    assert.ok(controls.includes(example), example);
  }
  const challenge = file("CHALLENGE.md");
  for (const field of [
    "Core version and line",
    "Test identifier",
    "Exact suite release",
    "Product name and version",
    "Explanation of the correct behaviour",
    "Logs",
  ]) {
    assert.ok(challenge.includes(field), field);
  }
  for (const policy of ["enhancement issue", "excludes the test for everyone", "new release", "within two weeks"]) {
    assert.ok(challenge.includes(policy), policy);
  }
});
