// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The inventory test a kit names runs at the product commit under test, also when the kit's checkout is at another commit.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { executeEndingInventoryTest } from "../src/run/ending-inventory-test.ts";

const TEST = "conformance/inventory.test.mjs";
const NAME = "the inventory lists every ending";
const testFile = (passes: boolean) =>
  `import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest(${JSON.stringify(NAME)}, () => assert.ok(${passes}));\n`;

function repository() {
  const root = mkdtempSync(join(tmpdir(), "inventory-repo-"));
  const git = (...args: string[]) => {
    const done = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout.trim();
  };
  git("init", "-q");
  mkdirSync(join(root, "conformance"));
  const commit = (passes: boolean) => {
    writeFileSync(join(root, TEST), testFile(passes));
    git("add", ".");
    git("commit", "-q", "-m", `passes ${passes}`);
    return git("rev-parse", "HEAD");
  };
  return { root, git, commit, close: () => rmSync(root, { recursive: true, force: true }) };
}

const parameters = (product: string) => ({
  ownerEndings: { evidence: { test: TEST, name: NAME } },
  subject: { pins: { product } },
});

test("the inventory test is run at the pinned product commit when the kit's checkout moved on", () => {
  const repo = repository();
  try {
    const passing = repo.commit(true);
    const failing = repo.commit(false);
    assert.equal(executeEndingInventoryTest(repo.root, parameters(passing))?.status, "pass");
    assert.equal(executeEndingInventoryTest(repo.root, parameters(failing))?.status, "fail", "the checkout's own commit");
    const later = repo.commit(true);
    assert.equal(executeEndingInventoryTest(repo.root, parameters(failing))?.status, "fail", "an earlier failing commit");
    assert.equal(repo.git("rev-parse", "HEAD"), later, "the kit's checkout is left where it was");
    assert.equal(repo.git("worktree", "list", "--porcelain").match(/^worktree /gmu)?.length, 1, "no tree is left behind");
  } finally {
    repo.close();
  }
});

test("a product commit the checkout does not hold records nothing", () => {
  const repo = repository();
  try {
    repo.commit(true);
    assert.equal(executeEndingInventoryTest(repo.root, parameters("0".repeat(40))), undefined);
  } finally {
    repo.close();
  }
});
