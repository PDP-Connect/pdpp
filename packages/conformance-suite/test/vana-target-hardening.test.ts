import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));
const PORT_LINE = /^port=8421$/mu;
const SCRATCH = path.join(homedir(), ".tmp");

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
      state,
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
    { cwd, encoding: "utf8" },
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
    for (const withoutHead of [lines.filter((l) => !l.startsWith("head=")), lines.map((l) => (l.startsWith("head=") ? "head=" : l))]) {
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
    const plain = sourced('cmd_compose >/dev/null 2>&1 || exit 11\ncompose_target_version', env);
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stdout.trim(), new RegExp(`^personal-server-ts@${ref} [0-9a-f]+$`, "u"));
    const merged = sourced('cmd_compose >/dev/null 2>&1 || exit 11\ncompose_target_version', {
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
      parent,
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
