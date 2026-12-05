import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));
const SCRATCH = path.join(homedir(), ".tmp");

function scratch(prefix: string): string {
  mkdirSync(SCRATCH, { recursive: true });
  return mkdtempSync(path.join(SCRATCH, prefix));
}

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync(
    "git",
    ["-c", "user.email=t@t.invalid", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

function composableFixture(): { ps: string; head: string } {
  const ps = scratch("vsh-compose-ps-");
  mkdirSync(path.join(ps, "packages/server/src/routes"), { recursive: true });
  git(ps, "init", "-q");
  writeFileSync(path.join(ps, "packages/server/src/routes/pdpp-auth.ts"), "");
  git(ps, "add", ".");
  git(ps, "commit", "-q", "-m", "auth");
  return { ps, head: git(ps, "rev-parse", "HEAD") };
}

const run = (body: string, env: Record<string, string>) =>
  spawnSync("bash", ["-c", body], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 30_000 });

test("the compose verb refuses to replace the tree under a live recorded server", async () => {
  const state = scratch("vsh-compose-live-");
  const { ps, head } = composableFixture();
  const child = spawn("sleep", ["60"], { stdio: "ignore" });
  const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: head };
  try {
    await once(child, "spawn");
    const made = run(
      `source "${SCRIPT}"
claim_state_dir && cmd_compose >/dev/null 2>&1 || exit 11
touch "$RUN_DIR/LIVE-SENTINEL"
printf '%s\\n' ${child.pid} > "$PID_FILE"
process_identity ${child.pid} > "$PID_IDENTITY"`,
      env,
    );
    assert.equal(made.status, 0, made.stderr);
    const compose = run(`bash "${SCRIPT}" compose`, env);
    assert.notEqual(compose.status, 0, "compose must refuse while the recorded server is alive");
    assert.equal(existsSync(path.join(state, "tree", "LIVE-SENTINEL")), true, "the live server's tree was deleted");
  } finally {
    child.kill("SIGTERM");
    run(`source "${SCRIPT}"; remove_run_worktree`, env);
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("the compose verb refuses an unowned non-empty state directory and writes nothing into it", () => {
  const state = scratch("vsh-compose-unowned-");
  const { ps, head } = composableFixture();
  try {
    writeFileSync(path.join(state, "keep.txt"), "mine");
    const compose = run(`bash "${SCRIPT}" compose`, {
      PDPP_VANA_STATE_DIR: state,
      PDPP_VANA_PS: ps,
      PDPP_VANA_REF: head,
    });
    assert.notEqual(compose.status, 0);
    assert.deepEqual(readdirSync(state), ["keep.txt"]);
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});
