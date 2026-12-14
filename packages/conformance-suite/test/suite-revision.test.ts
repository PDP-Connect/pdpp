// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { assessFamilies, SUITE } from "../src/suite.ts";
import { readSuiteRevision } from "../src/suite-revision.ts";

const FULL_COMMIT = /^[0-9a-f]{40}$/u;

function git(directory: string, ...args: string[]): string {
  return execFileSync("git", ["-C", directory, ...args], { encoding: "utf8" }).trim();
}

/** A throwaway checkout with one commit under `packages/conformance-suite`. */
function checkout(): { readonly root: string; readonly suite: string; readonly cleanup: () => void } {
  mkdirSync(join(homedir(), ".tmp"), { recursive: true });
  const root = mkdtempSync(join(homedir(), ".tmp", "suite-revision-"));
  const suite = join(root, "packages", "conformance-suite");
  mkdirSync(join(suite, "src"), { recursive: true });
  mkdirSync(join(suite, "targets"), { recursive: true });
  writeFileSync(join(suite, "src", "a.ts"), "export const a = 1;\n");
  git(root, "init", "-q");
  git(root, "-c", "user.email=t@example.invalid", "-c", "user.name=t", "add", ".");
  git(root, "-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "-m", "one");
  return { root, suite, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("the suite revision is the full commit of the checkout that ran", () => {
  const { root, suite, cleanup } = checkout();
  try {
    assert.deepEqual(readSuiteRevision(suite), { revision: git(root, "rev-parse", "HEAD"), dirty: false });
    assert.match(readSuiteRevision(suite).revision ?? "", FULL_COMMIT);
  } finally {
    cleanup();
  }
});

test("a changed or new suite source file marks the revision dirty; a regenerated report does not", () => {
  const { suite, cleanup } = checkout();
  try {
    writeFileSync(join(suite, "targets", "x.report.json"), "{}\n");
    assert.equal(readSuiteRevision(suite).dirty, false, "a report written under targets/ is an output, not suite code");
    writeFileSync(join(suite, "src", "b.ts"), "export const b = 2;\n");
    assert.equal(readSuiteRevision(suite).dirty, true, "an untracked source file changes what ran");
    rmSync(join(suite, "src", "b.ts"));
    writeFileSync(join(suite, "src", "a.ts"), "export const a = 2;\n");
    assert.equal(readSuiteRevision(suite).dirty, true, "a modified source file changes what ran");
  } finally {
    cleanup();
  }
});

test("outside a Git checkout the revision is unknown, never invented", () => {
  mkdirSync(join(homedir(), ".tmp"), { recursive: true });
  const bare = mkdtempSync(join(homedir(), ".tmp", "suite-revision-bare-"));
  try {
    assert.deepEqual(readSuiteRevision(bare), { revision: null, dirty: null });
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});

test("a container image without .git names its build commit from .suite-revision, and only a full commit id", () => {
  mkdirSync(join(homedir(), ".tmp"), { recursive: true });
  const image = mkdtempSync(join(homedir(), ".tmp", "suite-revision-image-"));
  try {
    const commit = "0123456789abcdef0123456789abcdef01234567";
    writeFileSync(join(image, ".suite-revision"), `${commit}\n`);
    assert.deepEqual(readSuiteRevision(image), { revision: commit, dirty: false });
    writeFileSync(join(image, ".suite-revision"), "not-a-commit\n");
    assert.deepEqual(readSuiteRevision(image), { revision: null, dirty: null }, "a malformed file is not a revision");
  } finally {
    rmSync(image, { recursive: true, force: true });
  }
});

test("a Git checkout is never overridden by .suite-revision", () => {
  const { root, suite, cleanup } = checkout();
  try {
    writeFileSync(join(suite, ".suite-revision"), `${"f".repeat(40)}\n`);
    assert.equal(readSuiteRevision(suite).revision, git(root, "rev-parse", "HEAD"));
  } finally {
    cleanup();
  }
});

test("an assessment names the suite that produced it, apart from the Core text it assessed", () => {
  const suite = { ...SUITE, revision: "a".repeat(40), dirty: true };
  const report = assessPlan({
    subject: { id: "x", version: "1", limits: [] },
    plan: buildAssessmentPlan({ roles: [] }),
    results: [],
    suite,
  });
  assert.deepEqual(report.suite, suite);
  const text = renderAssessmentText(report);
  assert.match(
    text,
    new RegExp(`Suite: ${SUITE.name} ${SUITE.version}, revision ${"a".repeat(40)} \\(uncommitted changes\\)`, "u")
  );
  assert.notEqual(report.suite?.revision, report.spec.revision);
});

test("every assessment the run path builds carries the suite revision of this checkout", async () => {
  const report = await assessFamilies({ families: {}, targetId: "t", targetVersion: "1" }, ["resource-server"]);
  assert.equal(report.suite?.name, SUITE.name);
  assert.equal(report.suite?.version, SUITE.version);
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.equal(report.suite?.revision, head);
});
