import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));
const SCRATCH = path.join(homedir(), ".tmp");

function scratch(prefix: string): string {
  mkdirSync(SCRATCH, { recursive: true });
  return mkdtempSync(path.join(SCRATCH, prefix));
}

function run(verb: string, env: Record<string, string | undefined>) {
  return spawnSync("bash", [SCRIPT, verb], {
    env: { ...process.env, PDPP_VANA_STATE_DIR: undefined, ...env },
    encoding: "utf8",
    timeout: 20_000,
  });
}

test("a supplied empty state dir is owned, so stop removes it with its server.log", () => {
  const state = scratch("vsh-owned-");
  const ps = scratch("vsh-ps-");
  mkdirSync(path.join(ps, "packages/server"), { recursive: true });
  try {
    // `up` claims the dir, then fails at compose: the fixture is not a git repo.
    assert.equal(run("up", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps }).status, 1);
    writeFileSync(path.join(state, "server.log"), "devToken");
    const stop = run("stop", { PDPP_VANA_STATE_DIR: state });
    assert.equal(stop.status, 0, stop.stderr);
    assert.equal(existsSync(state), false);
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("stop deletes server.log from a supplied non-empty dir it does not own", () => {
  const state = scratch("vsh-shared-");
  const repo = scratch("vsh-repo-");
  try {
    const git = (...a: string[]) =>
      spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "x");
    writeFileSync(path.join(state, "keep"), "mine");
    assert.equal(git("worktree", "add", "-q", "--detach", path.join(state, "tree")).status, 0);
    const id = spawnSync("stat", ["-c", "%d:%i", path.join(state, "tree")], { encoding: "utf8" }).stdout;
    writeFileSync(path.join(state, ".pdpp-tree-owner"), id);
    writeFileSync(path.join(state, "server.log"), "devToken");
    const stop = run("stop", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: repo });
    assert.equal(stop.status, 0, stop.stderr);
    assert.deepEqual(
      { log: existsSync(path.join(state, "server.log")), keep: existsSync(path.join(state, "keep")) },
      { log: false, keep: true },
    );
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(repo, { force: true, recursive: true });
  }
});

