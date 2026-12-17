import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const WHITESPACE = /\s+/u;
const STALE = /not running|stale/u;
const ALIVE = /alive/u;
const ALREADY = /already running/u;
const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));
const SCRATCH = tmpdir();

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

/** The identity string the script records: "<boot_id> <start tick>". */
function identityOf(pid: number): string {
  const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  return `${boot} ${
    stat
      .slice(stat.lastIndexOf(")") + 1)
      .trim()
      .split(WHITESPACE)[19]
  }`;
}

async function withSleeper<T>(fn: (pid: number) => Promise<T> | T): Promise<T> {
  const child = spawn("sleep", ["60"], { stdio: "ignore" });
  try {
    await once(child, "spawn");
    return await fn(child.pid as number);
  } finally {
    child.kill("SIGTERM");
  }
}

test("status treats a recorded PID whose identity no longer matches as stale", async () => {
  const state = scratch("vsh-status-");
  try {
    await withSleeper((pid) => {
      writeFileSync(path.join(state, "server.pid"), `${pid}\n`);
      writeFileSync(path.join(state, "server.identity"), "not-this-boot 1\n");
      const stale = run("status", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PORT: "1" });
      assert.match(stale.stderr, STALE);
      assert.doesNotMatch(stale.stderr, ALIVE);
      writeFileSync(path.join(state, "server.identity"), `${identityOf(pid)}\n`);
      const live = run("status", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PORT: "1" });
      assert.match(live.stderr, ALIVE);
    });
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

test("up does not reuse a recorded PID whose identity no longer matches", async () => {
  const state = scratch("vsh-up-");
  const ps = scratch("vsh-ps-");
  mkdirSync(path.join(ps, "packages/server"), { recursive: true });
  try {
    await withSleeper((pid) => {
      writeFileSync(path.join(state, "server.pid"), `${pid}\n`);
      writeFileSync(path.join(state, "server.identity"), "not-this-boot 1\n");
      const up = run("up", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_PORT: "1" });
      assert.doesNotMatch(up.stderr, ALREADY);
    });
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});
