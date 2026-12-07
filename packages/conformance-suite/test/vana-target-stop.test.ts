import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("stop leaves an unowned state directory and unrelated process intact", async () => {
  const state = mkdtempSync(path.join(tmpdir(), "pdpp-vana-target-"));
  const child = spawn("sleep", ["30"], { stdio: "ignore" });
  try {
    await once(child, "spawn");
    assert.ok(child.pid);
    const sentinel = path.join(state, "not-owned");
    writeFileSync(sentinel, "preserve");
    writeFileSync(path.join(state, "server.pid"), `${child.pid}\n`);
    const action = spawnSync("bash", [fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url)), "stop"], {
      env: { ...process.env, PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: state },
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.equal(action.status, 0, action.stderr);
    const sentinelSurvived = existsSync(sentinel);
    await new Promise((resolve) => setTimeout(resolve, 25));
    let processSurvived: boolean;
    try {
      process.kill(child.pid, 0);
      processSurvived = true;
    } catch {
      processSurvived = false;
    }
    assert.deepEqual({ sentinelSurvived, processSurvived }, { sentinelSurvived: true, processSurvived: true });
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
    }
    rmSync(state, { force: true, recursive: true });
  }
});
