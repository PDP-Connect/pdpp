// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const WAIT_UNTIL_READY = /^wait_until_ready\(\) \{[\s\S]*?^\}/mu;

test("Vana startup failure and timeout mention the private log without replaying it", () => {
  const script = readFileSync(new URL("../scripts/vana-target.sh", import.meta.url), "utf8");
  const wait = script.match(WAIT_UNTIL_READY)?.[0];
  assert.ok(wait);
  const dir = mkdtempSync(join(tmpdir(), "vana-ready-"));
  try {
    const log = join(dir, "server.log");
    const pid = join(dir, "server.pid");
    writeFileSync(log, "synthetic private startup marker", { mode: 0o600 });
    writeFileSync(pid, "1000");
    for (const [timeout, expected] of [
      ["1", "process exited"],
      ["0", "not ready within"],
    ] as const) {
      const run: SpawnSyncReturns<string> = spawnSync(
        "bash",
        [
          "-c",
          wait +
            "\nrecorded_process_alive() { return 1; }\nkill() { return 1; }\nlog() { printf '%s\\n' \"$1\" >&2; }\nwait_until_ready",
        ],
        {
          encoding: "utf8",
          env: { PATH: process.env.PATH, LOG_FILE: log, PID_FILE: pid, READY_TIMEOUT_SECONDS: timeout },
        }
      );
      assert.equal(run.status, 1, run.stderr);
      assert.ok(run.stderr.includes(expected));
      assert.ok(run.stderr.includes(log));
      assert.ok(!(run.stdout + run.stderr).includes("synthetic private startup marker"));
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
