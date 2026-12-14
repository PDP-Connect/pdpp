// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { collectSuiteFiles } from "../src/suite-identity.ts";

const SYMLINK = /symlink/u;

test("suite identity input includes non-TypeScript files and rejects symlinks", async () => {
  const root = await mkdtemp(join(tmpdir(), "suite-identity-fx6-"));
  try {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "fixture.json"), "{}");
    assert.deepEqual(collectSuiteFiles(root, ["src"]), ["src/fixture.json"]);
    await symlink("fixture.json", join(root, "src", "linked.json"));
    assert.throws(() => collectSuiteFiles(root, ["src"]), SYMLINK);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("suite identity rejects a symlink at an input path or walked root", async () => {
  const root = await mkdtemp(join(tmpdir(), "suite-identity-root-fx8-"));
  try {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "fixture.json"), "{}");
    await symlink("src/fixture.json", join(root, "direct.json"));
    await symlink("src", join(root, "linked-src"));
    assert.throws(() => collectSuiteFiles(root, ["direct.json"]), SYMLINK);
    assert.throws(() => collectSuiteFiles(root, ["linked-src"]), SYMLINK);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("suite identity rejects a symlink in an intermediate input path", async () => {
  const root = await mkdtemp(join(tmpdir(), "suite-identity-parent-fx11-"));
  try {
    await mkdir(join(root, "real"));
    await writeFile(join(root, "real", "fixture.json"), "{}");
    await symlink("real", join(root, "linked-parent"));
    assert.throws(() => collectSuiteFiles(root, ["linked-parent/fixture.json"]), SYMLINK);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("suite identity does not walk through a symlink directory root", async () => {
  const root = await mkdtemp(join(tmpdir(), "suite-identity-walked-root-fx8-"));
  try {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "fixture.json"), "{}");
    await symlink("src", join(root, "linked-src"));
    assert.throws(() => collectSuiteFiles(root, ["linked-src"]), SYMLINK);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
