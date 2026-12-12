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
import { GUIDED_ITEMS, guidedDeselection } from "../src/cli/guided-start-catalog.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const script = fileURLToPath(new URL("../scripts/release-artifacts.ts", import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), "pdpp-release-artifacts-"));
const output = join(temporary, "release docs");
const secondOutput = join(temporary, "repeat");
const generated = [
  "CHALLENGE.md",
  "capability-items.json",
  "capability-items.md",
  "challenge.json",
  "controls.json",
  "controls.md",
  "coverage.json",
  "coverage.md",
  "manifest.json",
  "statements.json",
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
  const capabilityMarkdown = file("capability-items.md");
  const capability = JSON.parse(file("capability-items.json")) as {
    items: Array<{ id: string; records: Array<{ id: string; coreLine: number }> }>;
    unguided: Array<{ id: string; coreLine: number }>;
  };
  const expected = GUIDED_ITEMS.flatMap(([id]) => {
    const selected = CORE_RECORDS.filter((record) => guidedDeselection(record, { [id]: false }) === id);
    return selected.length ? [{ id, records: selected.map(({ id, coreLine }) => ({ id, coreLine })) }] : [];
  });
  assert.deepEqual(
    capability.items.map(({ id, records }) => ({ id, records: records.map(({ id, coreLine }) => ({ id, coreLine })) })),
    expected
  );
  for (const { id } of capability.items) {
    assert.ok(capabilityMarkdown.includes(`| \`${id}\` |`), id);
  }
  // Every record that depends on an optional capability stays listed under some item.
  const listed = new Set([
    ...capability.items.flatMap(({ records }) => records.map(({ id }) => id)),
    ...capability.unguided.map(({ id }) => id),
  ]);
  for (const { id, coreLine } of capability.unguided) {
    assert.ok(capabilityMarkdown.includes(`| \`${id}\` |`), id);
    assert.equal(CORE_RECORDS.find((record) => record.id === id)?.coreLine, coreLine, id);
  }
  for (const { id } of CORE_RECORDS.filter(({ trigger }) => trigger.kind === "optional-capability")) {
    assert.ok(listed.has(id), `${id} is listed under a capability item or among the records with no question`);
  }
});

test("release controls reference only the canonical version; challenge retains submission context", () => {
  const controls = file("controls.md");
  assert.match(controls, /Expected control list: `pdpp-conformance-controls\/1`/u);
  assert.equal(controls.includes("planning columns"), false);
  const contract = JSON.parse(file("controls.json")) as {
    id: string;
    operations: Array<{ name: string; availability: string }>;
  };
  assert.equal(contract.id, "pdpp-conformance-controls/1");
  assert.deepEqual(
    contract.operations.map(({ name }) => name),
    [
      "deployment",
      "clients",
      "identities",
      "declare",
      "seed",
      "owner-review",
      "lifecycle",
      "clock",
      "restart",
      "peers",
      "app-driver",
    ]
  );
  for (const { name, availability } of contract.operations) {
    assert.equal(availability, "binding or tester step", name);
    const row = controls.split("\n").find((line) => line.startsWith(`| \`${name}\` | `));
    assert.ok(row?.endsWith("(binding or tester step) |"), name);
  }
  const challenge = file("CHALLENGE.md");
  // The Core version the test is challenged against travels in the document header.
  assert.ok(challenge.includes(SPEC_SOURCE.version));
  for (const field of [
    "Core record ID",
    "Core line",
    "Core text",
    "Test identifier",
    "Exact suite release",
    "Product name and version",
    "Why the test misreads Core",
    "Proposed fix",
    "Observed request (redacted)",
    "Observed response (redacted)",
  ]) {
    assert.ok(challenge.includes(field), field);
  }
  for (const policy of ["enhancement issue", "excludes the test for everyone", "new release", "within two weeks"]) {
    assert.ok(challenge.includes(policy), policy);
  }
});
