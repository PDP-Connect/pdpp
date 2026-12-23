// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ReleaseCoverage } from "../scripts/release-artifacts.ts";
import { renderReleaseArtifacts, writeReleaseArtifacts } from "../scripts/release-artifacts.ts";
import { PENDING_ERRATA } from "../src/requirements/pending-errata.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { buildStatementList } from "../src/requirements/statements.ts";
import { SUITE } from "../src/suite.ts";

const ARTIFACTS = [
  ["coverage.md", "coverage.json"],
  ["statements.md", "statements.json"],
  ["capability-items.md", "capability-items.json"],
  ["controls.md", "controls.json"],
  ["CHALLENGE.md", "challenge.json"],
] as const;
const SEPARATED = /^(?:For |In |A )?(?:a )?separated\b/iu;
const CO_LOCATED = /^(?:For |In |A )?(?:a )?co-located\b/iu;

type ReleaseFile = keyof ReturnType<typeof renderReleaseArtifacts>;

test("five catalog-only artifact pairs stage deterministically with an exact-file manifest", (context) => {
  const temporary = mkdtempSync(join(tmpdir(), "pdpp-release-five-"));
  context.after(() => rmSync(temporary, { recursive: true, force: true }));
  const first = join(temporary, "one");
  const second = join(temporary, "two");
  writeReleaseArtifacts(first, { exclusive: true });
  writeReleaseArtifacts(second, { exclusive: true });
  assert.throws(() => writeReleaseArtifacts(first, { exclusive: true }), { code: "EEXIST" });
  const names = ARTIFACTS.flat();
  assert.deepEqual(readdirSync(first).sort(), [...names, "manifest.json"].sort());
  assert.deepEqual(readdirSync(second).sort(), readdirSync(first).sort());
  const manifest = JSON.parse(readFileSync(join(first, "manifest.json"), "utf8")) as {
    files: Record<string, { sha256: string }>;
  };
  assert.deepEqual(Object.keys(manifest.files).sort(), [...names].sort());
  for (const name of names) {
    const actual = readFileSync(join(first, name));
    assert.ok(actual.length > 0, name);
    assert.deepEqual(actual, readFileSync(join(second, name)), name);
    assert.equal(manifest.files[name]?.sha256, createHash("sha256").update(actual).digest("hex"), name);
  }
});

test("coverage lists every selected Core MUST and excludes pending errata from eligibility", () => {
  const rendered = renderReleaseArtifacts();
  const coverage = JSON.parse(rendered["coverage.json"]) as ReleaseCoverage;
  assert.deepEqual(
    coverage.profiles.map(({ topology }) => topology),
    ["co-located", "separated", "client"]
  );
  assert.deepEqual(
    coverage.warnings.map(({ verdict, recordId, coreLine, issue }) => ({ verdict, recordId, coreLine, issue })),
    PENDING_ERRATA.map(({ recordId, citation, issue }) => ({
      verdict: "Warning",
      recordId,
      coreLine: citation.coreLine,
      issue,
    }))
  );
  for (const profile of coverage.profiles) {
    const selected = CORE_RECORDS.filter((record) => {
      const roleMatches = profile.roles.some((role) => role === record.role);
      const condition = record.trigger.kind === "unconditional" ? "" : record.trigger.condition;
      return (
        record.level === "must" &&
        roleMatches &&
        !(profile.topology === "co-located" && SEPARATED.test(condition)) &&
        !(profile.topology === "separated" && CO_LOCATED.test(condition))
      );
    });
    assert.deepEqual(
      profile.records.map(({ id, coreLine, coreText }) => ({ id, coreLine, coreText })),
      selected.map(({ id, coreLine, text }) => ({ id, coreLine, coreText: text })),
      profile.id
    );
    assert.equal(profile.totals.selectedMust, selected.length, profile.id);
    let eligible = 0;
    for (const record of profile.records) {
      assert.equal(
        record.hasEligibleCase,
        record.hasStableCase && !PENDING_ERRATA.some(({ recordId }) => recordId === record.id),
        record.id
      );
      eligible += Number(record.hasEligibleCase);
    }
    assert.equal(profile.totals.withEligibleCase, eligible, profile.id);
  }
  assert.match(rendered["coverage.md"], /Eligible case/u);
});

test("statements contain every signed-statement record, with empty product answers", () => {
  const render = renderReleaseArtifacts();
  const statements = JSON.parse(render["statements.json"]) as {
    records: Array<{ id: string; coreLine: number; coreText: string; status: null; evidenceLink: null }>;
  };
  const expected = CORE_RECORDS.filter(({ evidenceMethod }) => evidenceMethod === "signed-statement");
  assert.deepEqual(
    statements.records.map(({ id, coreLine, coreText }) => ({ id, coreLine, coreText })),
    expected.map(({ id, coreLine, text }) => ({ id, coreLine, coreText: text }))
  );
  assert.ok(statements.records.every(({ status, evidenceLink }) => status === null && evidenceLink === null));
});

test("the challenge asks for each required fact in both formats and starts blank", () => {
  const files: Record<ReleaseFile, string> = renderReleaseArtifacts();
  const challenge = JSON.parse(files["challenge.json"]) as {
    fields: Array<{ id: string; label: string; value: null }>;
  };
  for (const id of [
    "recordId",
    "testId",
    "coreLine",
    "coreText",
    "observedRequest",
    "observedResponse",
    "whyTestMisreadsCore",
    "proposedFix",
  ]) {
    assert.equal(challenge.fields.filter((field) => field.id === id).length, 1, id);
    const field = challenge.fields.find((candidate) => candidate.id === id);
    assert.ok(field?.label && files["CHALLENGE.md"].includes(field.label), id);
    assert.equal(field.value, null, id);
  }
  assert.match(files["CHALLENGE.md"], /Remove credentials and personal data/u);
});

test("the statements bundle presents the one generated statement list, digest included", () => {
  const statements = JSON.parse(renderReleaseArtifacts()["statements.json"]) as {
    listDigest: string;
    records: Array<{ id: string; coreLine: number; coreText: string; statement: string }>;
  };
  const list = buildStatementList(SUITE.version);
  assert.equal(statements.listDigest, list.listDigest);
  assert.deepEqual(
    statements.records.map(({ id, coreLine, coreText, statement }) => ({
      recordId: id,
      coreLine,
      coreText,
      statement,
    })),
    list.statements
  );
  assert.ok(renderReleaseArtifacts()["statements.md"].includes(list.listDigest));
});
