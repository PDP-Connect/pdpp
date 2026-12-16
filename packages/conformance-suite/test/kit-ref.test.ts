// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `run --kit-ref SHA`: the scratch worktree at the commit, the VOID refusal (exit 66) when the product source names the
// control header, the product pin set in the run's copy of the parameters only, and the scratch removed afterwards.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { parametersForRun } from "../src/run/flip-zero-assemble.ts";
import { EXIT_VOID, runAtKitRef } from "../src/run/kit-ref.ts";
import { main } from "../src/run/main.ts";
import { Root } from "../src/run/safe-remove.ts";

const HAS_GIT = spawnSync("git", ["--version"], { stdio: "ignore" }).status === 0;
const PARAMETERS = `${JSON.stringify({ subject: { pins: { product: "old" } } }, null, 2)}\n`;
const made: Root[] = [];

after(() => {
  for (const root of made) {
    root.dispose();
  }
});

/** A scratch folder of this test's own, removed through Root like every other delete in the run command's tests. */
function scratch(prefix: string): string {
  const root = Root.make(prefix);
  made.push(root);
  return root.path;
}

function git(cwd: string, ...args: string[]): string {
  const config = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];
  const result = spawnSync("git", [...config, ...args], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** A repository with a toy kit: commit `clean` has no header in the product source, commit `dirty` adds one. */
function toyRepo(): { repo: string; clean: string; dirty: string } {
  const repo = scratch("kit-ref-test-");
  git(repo, "init", "-q");
  write(repo, "conformance/v3/parameters.json", PARAMETERS);
  write(repo, "conformance/v3/declaration.json", "{}\n");
  // The kit folder itself may name the header: the kit is what sends the controls.
  write(repo, "conformance/v3/launch", "#!/bin/sh\n# sends X-PDPP-Conformance-Control\n");
  write(repo, "src/app.txt", "a product\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "clean");
  const clean = git(repo, "rev-parse", "HEAD");
  write(repo, "src/bad.txt", 'if (req.headers["X-Pdpp-Conformance-Control"]) cheat();\n');
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "dirty");
  const dirty = git(repo, "rev-parse", "HEAD");
  return { repo, clean, dirty };
}

/** The value of `--name` in a command line. */
const option = (argv: readonly string[], name: string) => argv[argv.indexOf(name) + 1];

/** How many worktrees the repository lists, its own included. */
const worktrees = (repo: string) =>
  git(repo, "worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree ")).length;

/** The scratch folders of `--kit-ref` runs in the temporary folder. */
const scratchFolders = () =>
  readdirSync(tmpdir())
    .filter((name) => name.startsWith("pdpp-kit-ref-"))
    .sort();

/** The product pin in the parameters the run reads, as the run command sets it from the run's `--pin`. */
function runPin(argv: readonly string[]): unknown {
  const product = option(argv, "--product") as string;
  const pins = [option(argv, "--pin") as string];
  const assembled = parametersForRun({ product, parametersFile: join(product, "parameters.json"), pins });
  assert.ok(assembled, "a pin makes the run read a copy of the parameters");
  try {
    const document = JSON.parse(readFileSync(assembled.file, "utf8")) as { subject: { pins: { product: unknown } } };
    return document.subject.pins.product;
  } finally {
    assembled.dispose();
  }
}

describe("run --kit-ref", { skip: HAS_GIT ? false : "git is not installed" }, () => {
  it("runs the kit at the commit in a scratch worktree, with the commit as the run's product pin", async () => {
    const { repo, clean } = toyRepo();
    let seen: readonly string[] = [];
    let pin: unknown;
    const exit = await runAtKitRef(["--kit-ref", clean, "--kit-repo", repo, "--out", "/nowhere"], (argv) => {
      seen = argv;
      const kit = option(argv, "--product") as string;
      assert.ok(existsSync(join(kit, "declaration.json")), "the run gets the kit folder");
      pin = runPin(argv);
      return Promise.resolve(7);
    });
    const product = option(seen, "--product") as string;
    assert.equal(exit, 7, "the exit is the run's own");
    assert.equal(pin, clean, "the run's parameters carry the full commit as the product pin");
    assert.equal(option(seen, "--pin"), `product=${clean}`);
    assert.equal(option(seen, "--out"), "/nowhere", "the other options go to the run unchanged");
    assert.ok(product.endsWith(join("checkout", "conformance", "v3")), product);
    const own = readFileSync(join(repo, "conformance/v3/parameters.json"), "utf8");
    assert.equal(own, PARAMETERS, "the operator's checkout is untouched");
    assert.equal(existsSync(dirname(dirname(dirname(product)))), false, "the scratch folder is removed");
    assert.equal(worktrees(repo), 1, "the scratch worktree is gone from the repository");
  });

  it("refuses the run (66, VOID) when a tracked file outside the kit folder names the control header", async () => {
    const { repo, dirty } = toyRepo();
    const before = scratchFolders();
    let ran = false;
    const exit = await runAtKitRef(["--kit-ref", dirty, "--kit-repo", repo, "--out", "/nowhere"], () => {
      ran = true;
      return Promise.resolve(0);
    });
    assert.equal(exit, EXIT_VOID);
    assert.equal(ran, false, "nothing ran");
    assert.deepEqual(scratchFolders(), before, "the scratch folder is removed");
    assert.equal(worktrees(repo), 1, "the scratch worktree is gone from the repository");
  });

  it("removes the scratch worktree when the run fails", async () => {
    const { repo, clean } = toyRepo();
    const before = scratchFolders();
    const failing = runAtKitRef(["--kit-ref", clean, "--kit-repo", repo], () => Promise.reject(new Error("boom")));
    await assert.rejects(failing, { message: "boom" });
    assert.deepEqual(scratchFolders(), before, "the scratch folder is removed");
    assert.equal(worktrees(repo), 1, "the scratch worktree is gone from the repository");
  });

  it("runs from the main command too, and refuses options that --kit-ref sets itself", async () => {
    const { repo, clean, dirty } = toyRepo();
    const out = join(scratch("kit-ref-out-"), "out");
    assert.equal(await main(["run", "--kit-ref", dirty, "--kit-repo", repo, "--out", out]), EXIT_VOID);
    assert.equal(existsSync(out), false, "no result folder for a refused run");
    assert.equal(await main(["run", "--kit-ref", clean, "--kit-repo", repo, "--product", repo, "--out", out]), 64);
    const pinned = ["--pin", "product=x", "--out", out];
    assert.equal(await main(["run", "--kit-ref", clean, "--kit-repo", repo, ...pinned]), 64);
    assert.equal(await main(["run", "--kit-ref", "no-such-commit", "--kit-repo", repo, "--out", out]), 64);
    const outside = ["--kit-dir", "../x", "--out", out];
    assert.equal(await main(["run", "--kit-ref", clean, "--kit-repo", repo, ...outside]), 64);
    assert.equal(worktrees(repo), 1);
  });
});
