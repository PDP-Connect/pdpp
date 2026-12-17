import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const WHITESPACE = /\s+/u;
const ALIVE = /alive/u;
const RECORDED = /recorded in (?<dir>\S+)/u;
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

async function withSleeper<T>(fn: (pid: number, child: ChildProcess) => Promise<T> | T): Promise<T> {
  const child = spawn("sleep", ["60"], { stdio: "ignore" });
  try {
    await once(child, "spawn");
    return await fn(child.pid as number, child);
  } finally {
    child.kill("SIGTERM");
  }
}

test("with no state dir given every subcommand finds the server `up` started", async () => {
  const runtime = scratch("vsh-xdg-");
  const ps = scratch("vsh-ps-");
  mkdirSync(path.join(ps, "packages/server"), { recursive: true });
  const env = { XDG_RUNTIME_DIR: runtime, PDPP_VANA_PORT: "18999", PDPP_VANA_PS: ps };
  try {
    // `up` claims the default dir, then fails at compose: the fixture is not a git repo.
    run("up", env);
    const named = RECORDED.exec(run("status", env).stderr)?.groups?.dir;
    assert.ok(named, "status names its state dir");
    assert.ok(named.startsWith(runtime), named);
    assert.equal(RECORDED.exec(run("status", env).stderr)?.groups?.dir, named);
    // A later `stop` must reach the process `up` recorded there.
    await withSleeper(async (pid, child) => {
      writeFileSync(path.join(named, "server.pid"), `${pid}\n`);
      writeFileSync(path.join(named, "server.identity"), `${identityOf(pid)}\n`);
      assert.match(run("status", env).stderr, ALIVE);
      assert.equal(run("stop", env).status, 0);
      assert.equal(existsSync(named), false);
      // The sleeper is our child, so a terminated one reports its exit here.
      const [, signal] = await once(child, "exit");
      assert.equal(signal, "SIGTERM");
    });
  } finally {
    rmSync(runtime, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});
