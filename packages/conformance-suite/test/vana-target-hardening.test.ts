import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));
const PORT_LINE = /^port=8421$/mu;
const OTHER_RUN = /another run|lock/iu;
const NOT_OWNED = /not own/iu;
const OWNER_TOKEN_LINE = /PDPP_VANA_OWNER_TOKEN=tok/u;
const SYMLINK = /symlink/iu;
const SCRATCH = tmpdir();

function scratch(prefix: string): string {
  mkdirSync(SCRATCH, { recursive: true });
  return mkdtempSync(path.join(SCRATCH, prefix));
}

/** Source the script (it defines functions and runs nothing) and run `body`. */
function sourced(body: string, env: Record<string, string | undefined>, cwd?: string) {
  return spawnSync("bash", ["-c", `source "${SCRIPT}"\n${body}`], {
    env: { ...process.env, PDPP_VANA_STATE_DIR: undefined, ...env },
    encoding: "utf8",
    timeout: 20_000,
    ...(cwd ? { cwd } : {}),
  });
}

test("a hostile blob id from the server round-trips through eval of target.env as data", () => {
  const state = scratch("vsh-blob-");
  try {
    const hostile = "b $(touch PWNED) 'q' \"d\" `touch PWNED2`;\\";
    const r = sourced(
      `
upload_blob() { printf '%s' "$HOSTILE_BLOB"; }
curl() { printf '{"accepted":1}'; }
: > "$ENV_FILE"
seed_blobs tok inst >/dev/null 2>&1 || exit 11
eval "$(cat "$ENV_FILE")"
printf '%s\\n' "$PDPP_VANA_BLOB_ID" "$PDPP_VANA_OUT_OF_GRANT_BLOB_ID"
`,
      { PDPP_VANA_STATE_DIR: state, HOSTILE_BLOB: hostile },
      state
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(path.join(state, "PWNED")), false);
    assert.equal(existsSync(path.join(state, "PWNED2")), false);
    assert.deepEqual(r.stdout.split("\n").slice(0, 2), [hostile, hostile]);
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync(
    "git",
    ["-c", "user.email=t@t.invalid", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" }
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

/** A disposable PS checkout whose HEAD carries the file `compose` requires. */
function composableFixture(): { ps: string; head: string } {
  const ps = scratch("vsh-hard-ps-");
  mkdirSync(path.join(ps, "packages/server/src/routes"), { recursive: true });
  git(ps, "init", "-q");
  writeFileSync(path.join(ps, "packages/server/src/routes/pdpp-auth.ts"), "");
  git(ps, "add", ".");
  git(ps, "commit", "-q", "-m", "auth");
  return { ps, head: git(ps, "rev-parse", "HEAD") };
}

test("a recorded launch for one port does not match a request for another port", () => {
  const state = scratch("vsh-port-launch-");
  const { ps, head } = composableFixture();
  try {
    const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: head, PDPP_VANA_PORT: "8421" };
    const made = sourced("cmd_compose >/dev/null 2>&1 || exit 11\nwrite_launch_manifest || exit 12", env);
    assert.equal(made.status, 0, made.stderr);
    assert.match(readFileSync(path.join(state, "server.launch"), "utf8"), PORT_LINE);
    assert.equal(sourced("launch_manifest_matches", env).status, 0, "same port matches");
    assert.notEqual(sourced("launch_manifest_matches", { ...env, PDPP_VANA_PORT: "8422" }).status, 0);
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("a launch record with no head line is not reused, and none is written without a built head", () => {
  const state = scratch("vsh-head-launch-");
  const { ps, head } = composableFixture();
  try {
    const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: head };
    const made = sourced("cmd_compose >/dev/null 2>&1 || exit 11\nwrite_launch_manifest || exit 12", env);
    assert.equal(made.status, 0, made.stderr);
    const file = path.join(state, "server.launch");
    const lines = readFileSync(file, "utf8").split("\n");
    for (const withoutHead of [
      lines.filter((l) => !l.startsWith("head=")),
      lines.map((l) => (l.startsWith("head=") ? "head=" : l)),
    ]) {
      writeFileSync(file, withoutHead.join("\n"));
      assert.notEqual(sourced("launch_manifest_matches", env).status, 0, withoutHead.join("|"));
    }
    // No tree was composed in this shell, so there is no built head to record.
    assert.notEqual(sourced("write_launch_manifest", env).status, 0);
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("the reported version names the merged ref, its commit and that the tree is a local merge", () => {
  const state = scratch("vsh-version-");
  const { ps, head: base } = composableFixture();
  try {
    git(ps, "checkout", "-q", "-b", "fix");
    writeFileSync(path.join(ps, "x"), "x");
    git(ps, "add", ".");
    git(ps, "commit", "-q", "-m", "fix");
    const fix = git(ps, "rev-parse", "HEAD");
    git(ps, "checkout", "-q", "--detach", base);
    writeFileSync(path.join(ps, "y"), "y");
    git(ps, "add", ".");
    git(ps, "commit", "-q", "-m", "ref");
    const ref = git(ps, "rev-parse", "HEAD");
    const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_REF: ref };
    const plain = sourced("cmd_compose >/dev/null 2>&1 || exit 11\ncompose_target_version", env);
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stdout.trim(), new RegExp(`^personal-server-ts@${ref} [0-9a-f]+$`, "u"));
    const merged = sourced("cmd_compose >/dev/null 2>&1 || exit 11\ncompose_target_version", {
      ...env,
      PDPP_VANA_RS_REF: "fix",
    });
    assert.equal(merged.status, 0, merged.stderr);
    const version = merged.stdout.trim();
    assert.ok(version.startsWith(`personal-server-ts@${ref} `), version);
    assert.ok(version.includes(`fix@${fix}`), version);
    assert.ok(version.includes("local merge"), version);
  } finally {
    sourced("remove_run_worktree", { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("a relative state directory and checkout path are made absolute once, at startup", () => {
  const parent = scratch("vsh-rel-");
  try {
    mkdirSync(path.join(parent, "ps"));
    const r = sourced(
      `printf '%s\\n' "$STATE_DIR" "$PDPP_VANA_PS" "$RUN_DIR"\ncd /\nprintf '%s\\n' "$STATE_DIR"`,
      { PDPP_VANA_STATE_DIR: "rel/../rel/state", PDPP_VANA_PS: "ps" },
      parent
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.split("\n").slice(0, 4), [
      path.join(parent, "rel/state"),
      path.join(parent, "ps"),
      path.join(parent, "rel/state/tree"),
      path.join(parent, "rel/state"),
    ]);
  } finally {
    rmSync(parent, { force: true, recursive: true });
  }
});

function modeOf(file: string): string {
  return statSync(file).mode.toString(8).slice(-3);
}

/** A directory the script would have claimed itself: the marker holds its device:inode. */
function ownedState(prefix: string): string {
  const state = scratch(prefix);
  const id = spawnSync("stat", ["-c", "%d:%i", state], { encoding: "utf8" }).stdout;
  writeFileSync(path.join(state, ".pdpp-state-owner"), id);
  return state;
}

/** A checkout `compose` rejects at once (no git repository), so a refused `up` and a started one differ. */
function inertPs(): string {
  const ps = scratch("vsh-inert-ps-");
  mkdirSync(path.join(ps, "packages/server"), { recursive: true });
  return ps;
}

function runUp(env: Record<string, string>) {
  return spawnSync("bash", [SCRIPT, "up"], {
    env: { ...process.env, PDPP_VANA_STATE_DIR: undefined, PDPP_VANA_PORT: "1", ...env },
    encoding: "utf8",
    timeout: 20_000,
  });
}

test("up refuses a non-empty state directory it does not own and writes nothing into it", () => {
  const state = scratch("vsh-foreign-");
  const ps = inertPs();
  try {
    writeFileSync(path.join(state, "keep"), "mine");
    const r = runUp({ PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, NOT_OWNED);
    assert.deepEqual(readdirSync(state), ["keep"]);
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("up refuses a state directory that is a symlink and writes nothing through it", () => {
  const outside = scratch("vsh-outside-");
  const holder = scratch("vsh-holder-");
  const ps = inertPs();
  try {
    const link = path.join(holder, "state");
    symlinkSync(outside, link);
    const r = runUp({ PDPP_VANA_STATE_DIR: link, PDPP_VANA_PS: ps });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, SYMLINK);
    assert.deepEqual(readdirSync(outside), []);
  } finally {
    rmSync(outside, { force: true, recursive: true });
    rmSync(holder, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("up refuses an owned state directory holding a symlink where it writes a file", () => {
  const state = ownedState("vsh-link-up-");
  const outside = scratch("vsh-outside-");
  const ps = inertPs();
  try {
    writeFileSync(path.join(outside, "victim"), "keep");
    symlinkSync(path.join(outside, "victim"), path.join(state, "target.env"));
    const r = runUp({ PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, SYMLINK);
    assert.equal(readFileSync(path.join(outside, "victim"), "utf8"), "keep");
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(outside, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("target.env is never written through a symlink and is owner-only even over an older 644 file", () => {
  const state = scratch("vsh-envlink-");
  const outside = scratch("vsh-outside-");
  try {
    const victim = path.join(outside, "victim");
    writeFileSync(victim, "keep");
    symlinkSync(victim, path.join(state, "target.env"));
    const linked = sourced("write_target_env tok ver", { PDPP_VANA_STATE_DIR: state }, state);
    assert.notEqual(linked.status, 0);
    assert.equal(readFileSync(victim, "utf8"), "keep");

    rmSync(path.join(state, "target.env"));
    writeFileSync(path.join(state, "target.env"), "old");
    chmodSync(path.join(state, "target.env"), 0o644);
    const plain = sourced("write_target_env tok ver", { PDPP_VANA_STATE_DIR: state }, state);
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(modeOf(path.join(state, "target.env")), "600");
    assert.match(readFileSync(path.join(state, "target.env"), "utf8"), OWNER_TOKEN_LINE);
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(outside, { force: true, recursive: true });
  }
});

test("the server log, declarations and tree marker refuse a symlink instead of writing through it", () => {
  const state = scratch("vsh-writes-");
  const outside = scratch("vsh-outside-");
  try {
    const victim = path.join(outside, "victim");
    writeFileSync(victim, "keep");
    chmodSync(victim, 0o644);
    symlinkSync(victim, path.join(state, "server.log"));
    const log = sourced("prepare_server_log", { PDPP_VANA_STATE_DIR: state }, state);
    assert.notEqual(log.status, 0);
    assert.equal(modeOf(victim), "644");
    assert.equal(readFileSync(victim, "utf8"), "keep");

    const outDir = path.join(outside, "decl");
    mkdirSync(outDir);
    symlinkSync(outDir, path.join(state, "declarations"));
    const boot = sourced(
      'mkdir -p "$RUN_DIR"\nwrite_boot_file',
      { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: "/nonexistent" },
      state
    );
    assert.notEqual(boot.status, 0);
    assert.deepEqual(readdirSync(outDir), []);

    symlinkSync(victim, path.join(state, ".pdpp-tree-owner"));
    const marker = sourced('printf x | write_private "$TREE_IDENTITY"', { PDPP_VANA_STATE_DIR: state }, state);
    assert.notEqual(marker.status, 0);
    assert.equal(readFileSync(victim, "utf8"), "keep");
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(outside, { force: true, recursive: true });
  }
});

/** Hold the state-directory lock in a separate process until `release` runs; resolves once it is held. */
async function holdLock(state: string, after = "sleep 30") {
  const child = spawn("bash", ["-c", `source "${SCRIPT}"\nlock_state_dir\necho held\n${after}`], {
    env: { ...process.env, PDPP_VANA_STATE_DIR: state },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout.once("data", () => resolve());
    child.once("exit", () => reject(new Error("lock holder exited before holding the lock")));
  });
  return {
    release: async () => {
      child.kill("SIGKILL");
      await once(child, "exit");
    },
  };
}

function tryLock(state: string, body = "lock_state_dir") {
  return sourced(body, { PDPP_VANA_STATE_DIR: state, PDPP_VANA_LOCK_WAIT_SECONDS: "1" }, state);
}

test("a second run on the same state directory waits for the first and then proceeds", async () => {
  const state = scratch("vsh-lock-");
  try {
    const holder = await holdLock(state);
    const blocked = tryLock(state);
    assert.notEqual(blocked.status, 0, "a held lock must stop a second run");
    assert.match(blocked.stderr, OTHER_RUN);
    await holder.release();
    assert.equal(tryLock(state).status, 0, blocked.stderr);
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

test("up and stop on a held state directory wait for the lock before touching anything", async () => {
  const state = ownedState("vsh-lock-verbs-");
  const ps = inertPs();
  try {
    const holder = await holdLock(state);
    const env = { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: ps, PDPP_VANA_LOCK_WAIT_SECONDS: "1" };
    for (const verb of ["up", "stop"]) {
      const r = spawnSync("bash", [SCRIPT, verb], {
        env: { ...process.env, ...env },
        encoding: "utf8",
        timeout: 20_000,
      });
      assert.notEqual(r.status, 0, verb);
      assert.match(r.stderr, OTHER_RUN, verb);
    }
    assert.equal(existsSync(state), true, "stop must not have removed a directory another run holds");
    await holder.release();
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(ps, { force: true, recursive: true });
  }
});

test("the detached server does not inherit the lock, so a later stop is not blocked by it", async () => {
  const state = scratch("vsh-lock-child-");
  try {
    const child = spawn(
      "bash",
      ["-c", `source "${SCRIPT}"\nlock_state_dir\nspawn_detached /dev/null sleep 20\necho $!`],
      { env: { ...process.env, PDPP_VANA_STATE_DIR: state }, stdio: ["ignore", "pipe", "inherit"] }
    );
    let out = "";
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString();
    });
    await once(child, "exit");
    const server = Number.parseInt(out.trim(), 10);
    try {
      assert.equal(tryLock(state).status, 0, "the lock must be free once the launcher has exited");
    } finally {
      process.kill(server, "SIGKILL");
    }
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});

test("a run on another port hands the suite its base URL instead of the committed 8420", () => {
  const state = scratch("vsh-baseurl-");
  try {
    const r = sourced(
      'write_target_env tok ver\neval "$(cat "$ENV_FILE")"\nprintf "%s" "$PDPP_VANA_BASE_URL"',
      { PDPP_VANA_STATE_DIR: state, PDPP_VANA_PORT: "8431" },
      state
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "http://127.0.0.1:8431");
    const config = JSON.parse(
      readFileSync(fileURLToPath(new URL("../targets/vana-personal-server.json", import.meta.url)), "utf8")
    ) as { baseUrl: string };
    assert.equal(config.baseUrl, ["$", "{PDPP_VANA_BASE_URL}"].join(""));
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
});
