// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { startForeground } from "../src/run/launcher.ts";
import { failureSummary } from "../src/run/result-folder.ts";

test("offline join gives a structured and one-line error for a missing part", (t) => {
  const top = mkdtempSync(join(tmpdir(), "pdpp-failure-receipt-"));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const out = join(top, "result");
  const cli = new URL("../src/cli.ts", import.meta.url).pathname;
  const result = spawnSync(process.execPath, ["--import", "tsx", cli, "run", "join", "--out", out, join(top, "absent")], {
    encoding: "utf8", timeout: 60_000,
  });
  assert.equal(result.status, 70);
  assert.match(result.stdout, /exit 70; cause join\/incomplete-parts/u);
  const receipt = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
  assert.deepEqual(receipt.failure, { phase: "join", kind: "incomplete-parts" });
  assert.equal(failureSummary(undefined), "");
});

test("a stop during log drain does not relabel a natural exit as a failed stop", { skip: process.platform !== "linux" }, async () => {
  const child = startForeground({ command: [process.execPath, "-e", "process.exit(17)"],
    cwd: process.cwd(), env: process.env, verb: "up" });
  const pid = child.pid;
  assert.ok(pid);
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      break;
    }
    await wait(5);
  }
  assert.ok(Date.now() < deadline, "child did not exit");
  await child.stop();
  const ended = await child.exited;
  assert.equal(ended.exit, 17);
  assert.equal(ended.status, "error");
  assert.equal(ended.endedBy, undefined);
});
