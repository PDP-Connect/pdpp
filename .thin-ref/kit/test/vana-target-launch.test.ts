import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { recordSpawnedPid, running, spawnedPid } from "./fixtures/spawned-child.ts";

const WHITESPACE = /\s+/u;
const REFUSED = /different build|does not match/u;
const ALREADY = /already running/u;
const LIVE_SERVER = /live server|stop/u;
const NOT_OWNED = /does not own|not empty/u;
const TRAILING_SEMICOLON = /;$/u;
// The main boot listens on the configured port; only a disposable-clock boot picks a free loopback port.
const PORT_8421 = /^const PORT = clockState \? recordedLoopbackPort\(\) : 8421;$/mu;
const PORT_ENV_NAME = /PDPP_VANA_PORT/u;
const UNEXPECTED_READY = /unexpectedly-ready/u;
const CORRECTLY_NOT_READY = /correctly-not-ready/u;
const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));
const SCRATCH = tmpdir();

function scratch(prefix: string): string {
  mkdirSync(SCRATCH, { recursive: true });
  return mkdtempSync(path.join(SCRATCH, prefix));
}

/** A state directory this script would have claimed: its marker holds its own device:inode. */
function ownedScratch(prefix: string): string {
  const dir = scratch(prefix);
  const id = spawnSync("stat", ["-c", "%d:%i", dir], { encoding: "utf8" }).stdout;
  writeFileSync(path.join(dir, ".pdpp-state-owner"), id);
  return dir;
}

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

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync(
    "git",
    ["-c", "user.email=t@t.invalid", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" }
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

/** A disposable PS checkout with two commits A (HEAD~1) and B (HEAD). */
function fixturePs(): { ps: string; a: string; b: string } {
  const ps = scratch("vsh-launch-ps-");
  mkdirSync(path.join(ps, "packages/server"), { recursive: true });
  git(ps, "init", "-q");
  writeFileSync(path.join(ps, "packages/server/f"), "a");
  git(ps, "add", ".");
  git(ps, "commit", "-q", "-m", "a");
  const a = git(ps, "rev-parse", "HEAD");
  writeFileSync(path.join(ps, "packages/server/f"), "b");
  git(ps, "commit", "-q", "-am", "b");
  return { ps, a, b: git(ps, "rev-parse", "HEAD") };
}

/** Like fixturePs, with the file `compose` requires, and a branch `tip` at A. */
function composableFixture() {
  const fx = fixturePs();
  mkdirSync(path.join(fx.ps, "packages/server/src/routes"), { recursive: true });
  writeFileSync(path.join(fx.ps, "packages/server/src/routes/pdpp-auth.ts"), "");
  git(fx.ps, "add", ".");
  git(fx.ps, "commit", "-q", "-m", "auth");
  const base = git(fx.ps, "rev-parse", "HEAD");
  git(fx.ps, "branch", "tip", base);
  writeFileSync(path.join(fx.ps, "packages/server/f"), "moved");
  git(fx.ps, "commit", "-q", "-am", "moved");
  return { ps: fx.ps, base, moved: git(fx.ps, "rev-parse", "HEAD") };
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

/** Source the script (it defines functions and runs nothing) and run `body`. */
function sourced(body: string, env: Record<string, string | undefined>) {
  return spawnSync("bash", ["-c", `source "${SCRIPT}"\n${body}`], {
    env: { ...process.env, PDPP_VANA_STATE_DIR: undefined, ...env },
    encoding: "utf8",
    timeout: 20_000,
  });
}

function up(env: Record<string, string>) {
  return spawnSync("bash", [SCRIPT, "up"], {
    env: { ...process.env, PDPP_VANA_STATE_DIR: undefined, PDPP_VANA_PORT: "1", ...env },
    encoding: "utf8",
    timeout: 20_000,
  });
}

test("up refuses to reuse a live owned process that runs a different ref", async () => {
  const state = ownedScratch("vsh-launch-state-");
  const { ps, base: a, moved: b } = composableFixture();
  try {
    await withSleeper((pid) => {
      writeFileSync(path.join(state, "server.pid"), `${pid}\n`);
      writeFileSync(path.join(state, "server.identity"), `${identityOf(pid)}\n`);
      // Start ref A: let the script itself compose and record what it would record.
      const rec = sourced("cmd_compose >/dev/null 2>&1 || exit 11\nwrite_launch_manifest", {
        PDPP_VANA_STATE_DIR: state,
        PDPP_VANA_PS: ps,
        PDPP_VANA_REF: a,
      });
      assert.equal(rec.status, 0, rec.stderr);
      // Ask for ref B on the same port and state.
      const r = up({ PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: b });
      assert.notEqual(r.status, 0, r.stderr);
      assert.match(r.stderr, REFUSED);
      assert.doesNotMatch(r.stderr, ALREADY);
    });
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("up refuses to reuse a live owned process with no recorded launch manifest", async () => {
  const state = ownedScratch("vsh-launch-state-");
  const { ps, a } = fixturePs();
  try {
    await withSleeper((pid) => {
      writeFileSync(path.join(state, "server.pid"), `${pid}\n`);
      writeFileSync(path.join(state, "server.identity"), `${identityOf(pid)}\n`);
      const r = up({ PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: a });
      assert.notEqual(r.status, 0, r.stderr);
      assert.match(r.stderr, REFUSED);
      assert.doesNotMatch(r.stderr, ALREADY);
    });
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("the launch manifest matches the same request and not a different ref or merged ref", () => {
  const state = scratch("vsh-launch-state-");
  const { ps, base: a, moved: b } = composableFixture();
  try {
    const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps };
    assert.equal(
      sourced("cmd_compose >/dev/null 2>&1 || exit 11\nwrite_launch_manifest", { ...env, PDPP_VANA_REF: a }).status,
      0
    );
    assert.equal(sourced("launch_manifest_matches", { ...env, PDPP_VANA_REF: a }).status, 0);
    assert.notEqual(sourced("launch_manifest_matches", { ...env, PDPP_VANA_REF: b }).status, 0);
    assert.notEqual(
      sourced("launch_manifest_matches", {
        ...env,
        PDPP_VANA_REF: a,
        PDPP_VANA_RS_REF: b,
      }).status,
      0
    );
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("a branch name that moves to a new commit no longer matches the recorded launch", () => {
  const state = scratch("vsh-launch-state-");
  const { ps, moved } = composableFixture();
  try {
    const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: "tip" };
    assert.equal(sourced("cmd_compose >/dev/null 2>&1 || exit 11\nwrite_launch_manifest", env).status, 0);
    assert.equal(sourced("launch_manifest_matches", env).status, 0);
    git(ps, "branch", "-f", "tip", moved);
    assert.notEqual(sourced("launch_manifest_matches", env).status, 0);
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("a ref that moves after compose is neither recorded for the built head nor reused for the new commit", () => {
  const state = scratch("vsh-launch-state-");
  const { ps, base, moved } = composableFixture();
  try {
    const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: "tip" };
    const r = sourced(
      `cmd_compose >/dev/null 2>&1 || exit 11
git -C "$PDPP_VANA_PS" branch -f tip ${moved}
write_launch_manifest || exit 12
cat "$LAUNCH_FILE"`,
      env
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^ref_sha=${base}$`, "mu"), "the manifest names the commit that was built");
    assert.match(r.stdout, new RegExp(`^head=${base}$`, "mu"));
    // A later request for the moved ref is a different build.
    assert.notEqual(sourced("launch_manifest_matches", env).status, 0);
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("a worktree whose HEAD is not the recorded built head is not reused", () => {
  const state = scratch("vsh-launch-state-");
  const { ps, base, moved } = composableFixture();
  try {
    const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: base };
    const r = sourced(
      "cmd_compose >/dev/null 2>&1 || exit 11\nwrite_launch_manifest || exit 12\nlaunch_manifest_matches",
      env
    );
    assert.equal(r.status, 0, r.stderr);
    git(path.join(state, "tree"), "checkout", "-q", "--detach", moved);
    assert.notEqual(sourced("launch_manifest_matches", env).status, 0);
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("the boot file carries a state directory with quotes and shell syntax as data, not code", () => {
  const state = scratch("vsh-boot-state-");
  const hostile = path.join(state, 'a"b$(touch pwned)`x`\\y;z');
  try {
    const r = sourced('mkdir -p "$RUN_DIR" || exit 11\nwrite_boot_file || exit 12\ncat "$RUN_DIR/$BOOT_FILE_NAME"', {
      PDPP_VANA_STATE_DIR: hostile,
      PDPP_VANA_PS: "/nonexistent",
      PDPP_VANA_PORT: "8421",
    });
    assert.equal(r.status, 0, r.stderr);
    // The launcher's own state is the main state; a disposable-clock boot picks another one at run time.
    const line = r.stdout.split("\n").find((l) => l.startsWith("const MAIN_STATE = "));
    assert.ok(line, "boot file declares MAIN_STATE");
    assert.equal(JSON.parse(line.slice("const MAIN_STATE = ".length).replace(TRAILING_SEMICOLON, "")), hostile);
    assert.match(r.stdout, PORT_8421);
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

test("a port that is not a plain decimal port number is refused before anything is generated", () => {
  for (const port of ["1;process.exit(1)", "0", "65536", "08", "0x10", "8420 ", "-1"]) {
    const state = scratch("vsh-port-state-");
    try {
      const r = spawnSync("bash", [SCRIPT, "status"], {
        env: { ...process.env, PDPP_VANA_STATE_DIR: state, PDPP_VANA_PORT: port },
        encoding: "utf8",
        timeout: 20_000,
      });
      assert.notEqual(r.status, 0, `port ${JSON.stringify(port)} accepted`);
      assert.match(r.stderr, PORT_ENV_NAME, port);
    } finally {
      rmSync(state, { force: true, recursive: true });
    }
  }
});

test("the server log is created owner-only even in a group-readable state directory", () => {
  const state = scratch("vsh-log-state-");
  try {
    const r = spawnSync("bash", ["-c", `umask 022; chmod 755 "${state}"; source "${SCRIPT}"; prepare_server_log`], {
      env: { ...process.env, PDPP_VANA_STATE_DIR: state },
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(statSync(path.join(state, "server.log")).mode.toString(8).slice(-3), "600");
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

test("starting a server truncates stale readiness and a dead recorded PID cannot pass readiness", () => {
  const state = scratch("vsh-stale-ready-");
  try {
    writeFileSync(path.join(state, "server.log"), '{"ready":true,"devToken":"stale"}\n');
    const prepared = sourced('prepare_server_log && test ! -s "$LOG_FILE"', { PDPP_VANA_STATE_DIR: state });
    assert.equal(prepared.status, 0, prepared.stderr);

    writeFileSync(path.join(state, "server.log"), '{"ready":true,"devToken":"stale"}\n');
    writeFileSync(path.join(state, "server.pid"), "2147483647\n");
    const readiness = sourced(
      "curl() { return 0; }\nREADY_TIMEOUT_SECONDS=1\nif wait_until_ready; then echo unexpectedly-ready; else echo correctly-not-ready; fi",
      { PDPP_VANA_STATE_DIR: state }
    );
    assert.match(readiness.stdout, CORRECTLY_NOT_READY, readiness.stderr);
    assert.doesNotMatch(readiness.stdout, UNEXPECTED_READY, readiness.stderr);
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

test("readiness does not accept a stale ready line when its recorded PID is dead", () => {
  const state = scratch("vsh-dead-ready-");
  try {
    writeFileSync(path.join(state, "server.log"), '{"ready":true,"devToken":"stale"}\n');
    writeFileSync(path.join(state, "server.pid"), "2147483647\n");
    const readiness = sourced(
      "curl() { return 0; }\nREADY_TIMEOUT_SECONDS=1\nif wait_until_ready; then echo unexpectedly-ready; else echo correctly-not-ready; fi",
      { PDPP_VANA_STATE_DIR: state }
    );
    assert.match(readiness.stdout, CORRECTLY_NOT_READY, readiness.stderr);
    assert.doesNotMatch(readiness.stdout, UNEXPECTED_READY, readiness.stderr);
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

test("an empty recorded identity with a failing lookup is not a live owned process", async () => {
  const state = scratch("vsh-launch-state-");
  try {
    await withSleeper((pid) => {
      writeFileSync(path.join(state, "server.pid"), `${pid}\n`);
      writeFileSync(path.join(state, "server.identity"), "");
      const r = sourced("process_identity() { return 1; }\nrecorded_process_alive", {
        PDPP_VANA_STATE_DIR: state,
      });
      assert.notEqual(r.status, 0, "empty identity + failed lookup must not count as alive");
    });
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

test("a whitespace-only recorded identity is not a live owned process", async () => {
  const state = scratch("vsh-launch-state-");
  try {
    await withSleeper((pid) => {
      writeFileSync(path.join(state, "server.pid"), `${pid}\n`);
      writeFileSync(path.join(state, "server.identity"), "\n");
      const r = sourced("process_identity() { printf '\n'; }\nrecorded_process_alive", {
        PDPP_VANA_STATE_DIR: state,
      });
      assert.notEqual(r.status, 0);
    });
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

function composeVerb(env: Record<string, string>) {
  return spawnSync("bash", [SCRIPT, "compose"], {
    env: { ...process.env, PDPP_VANA_STATE_DIR: undefined, PDPP_VANA_PORT: "1", ...env },
    encoding: "utf8",
    timeout: 20_000,
  });
}

test("the compose verb refuses while the recorded server is alive and leaves its tree in place", async () => {
  const state = ownedScratch("vsh-compose-live-");
  const { ps, base } = composableFixture();
  try {
    await withSleeper((pid) => {
      const first = composeVerb({ PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: base });
      assert.equal(first.status, 0, first.stderr);
      const marker = path.join(state, "tree", "still-here");
      writeFileSync(marker, "x");
      writeFileSync(path.join(state, "server.pid"), `${pid}\n`);
      writeFileSync(path.join(state, "server.identity"), `${identityOf(pid)}\n`);
      const r = composeVerb({ PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: base });
      assert.notEqual(r.status, 0, "compose must not replace a tree under a live server");
      assert.match(r.stderr, LIVE_SERVER);
      assert.ok(statSync(marker).isFile(), "the running server's tree was removed");
    });
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("the compose verb refuses a non-empty state directory it does not own", () => {
  const state = scratch("vsh-compose-unowned-");
  const { ps, base } = composableFixture();
  try {
    writeFileSync(path.join(state, "keep.txt"), "caller file");
    const r = composeVerb({ PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: base });
    assert.notEqual(r.status, 0, "compose wrote into a directory it does not own");
    assert.match(r.stderr, NOT_OWNED);
    assert.equal(statSync(path.join(state, "keep.txt")).isFile(), true);
    assert.throws(() => statSync(path.join(state, "tree")), "a tree was written into an unowned directory");
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

async function waitDead(pid: number): Promise<boolean> {
  for (let i = 0; i < 50; i += 1) {
    if (!running(pid)) {
      return true;
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling for one process to exit
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

const STATUS_ONE = /status=1/u;
const RECORDS_GONE = /records-gone/u;

async function expectChildEnded(childPidFile: string, why: string) {
  const pid = spawnedPid(childPidFile);
  const dead = await waitDead(pid);
  if (!dead) {
    process.kill(pid, "SIGKILL");
  }
  assert.ok(dead, `child ${pid} ${why}`);
}

async function launchFailure(blocked: "PID_FILE" | "PID_IDENTITY") {
  const state = ownedScratch("vsh-launch-fail-");
  const childPid = path.join(state, "child.pid");
  try {
    mkdirSync(path.join(state, "tree"), { recursive: true });
    const r = sourced(
      `${recordSpawnedPid(childPid)}
RUN_DIR="${state}/tree"
ln -s /nonexistent "$${blocked}"
launch_server sleep 60 || echo "status=$?"`,
      { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: "/nonexistent" }
    );
    assert.match(r.stdout, STATUS_ONE, r.stderr);
    await expectChildEnded(childPid, "left running with no record");
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
}

test("a failed PID record after the server spawned ends that exact child", async () => {
  await launchFailure("PID_FILE");
});

test("a failed identity record after the server spawned ends that exact child", async () => {
  await launchFailure("PID_IDENTITY");
});

test("a recorded server that never becomes ready is ended and its record removed", async () => {
  const state = ownedScratch("vsh-launch-ready-");
  const childPid = path.join(state, "child.pid");
  try {
    mkdirSync(path.join(state, "tree"), { recursive: true });
    const r = sourced(
      `${recordSpawnedPid(childPid)}
RUN_DIR="${state}/tree"
launch_server sleep 60 || exit 11
teardown_recorded_server
test ! -e "$PID_FILE" && test ! -e "$PID_IDENTITY" && echo records-gone`,
      { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: "/nonexistent" }
    );
    assert.match(r.stdout, RECORDS_GONE, r.stderr);
    await expectChildEnded(childPid, "left running after a readiness failure");
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});
