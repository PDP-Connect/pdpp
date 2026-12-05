import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
