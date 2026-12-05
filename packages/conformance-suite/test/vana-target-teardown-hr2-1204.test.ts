// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// vana-target.sh: a failed readiness teardown never kills a process whose identity it cannot
// confirm, and every seed request is bounded in time.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));
const SCRATCH = path.join(homedir(), ".tmp");
const CURL_WORD = /(?:^|[\s$(|&;])curl\s/u;
const MAX_TIME = /--max-time\s+\d+/u;
const CONNECT_TIMEOUT = /--connect-timeout\s+\d+/u;

function ownedScratch(prefix: string): string {
  mkdirSync(SCRATCH, { recursive: true });
  const dir = mkdtempSync(path.join(SCRATCH, prefix));
  const id = spawnSync("stat", ["-c", "%d:%i", dir], { encoding: "utf8" }).stdout;
  writeFileSync(path.join(dir, ".pdpp-state-owner"), id);
  return dir;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Launch a dummy child, break the record the teardown trusts, tear down, and report whether the child lived. */
function teardownAfter(breakRecord: string): { lived: boolean; stdout: string; stderr: string } {
  const state = ownedScratch("vsh-teardown-");
  const childPid = path.join(state, "child.pid");
  try {
    mkdirSync(path.join(state, "tree"), { recursive: true });
    const r = spawnSync(
      "bash",
      [
        "-c",
        `source "${SCRIPT}"
RUN_DIR="${state}/tree"
launch_server bash -c 'echo $$ > "${childPid}"; exec sleep 60' || exit 11
${breakRecord}
teardown_recorded_server
echo done`,
      ],
      {
        env: { ...process.env, PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: "/nonexistent" },
        encoding: "utf8",
        timeout: 30_000,
      }
    );
    const pid = Number(readFileSync(childPid, "utf8").trim());
    const lived = alive(pid);
    if (lived) {
      process.kill(pid, "SIGKILL");
    }
    return { lived, stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(state, { force: true, recursive: true });
  }
}

test("teardown does not kill the recorded PID when its recorded identity no longer matches", () => {
  const result = teardownAfter(`printf '%s\\n' "boot-id 1" > "$PID_IDENTITY"`);
  assert.equal(result.lived, true, `a process whose identity did not match was killed: ${result.stderr}`);
});

test("teardown does not kill the recorded PID when there is no recorded identity", () => {
  const result = teardownAfter(`rm -f -- "$PID_IDENTITY"`);
  assert.equal(result.lived, true, `a process with no recorded identity was killed: ${result.stderr}`);
});

test("teardown still ends the child whose identity matches", () => {
  const result = teardownAfter(":");
  assert.equal(result.lived, false);
  assert.ok(result.stdout.includes("done"));
});

test("every curl in the script bounds its connect time and total time", () => {
  const script = readFileSync(SCRIPT, "utf8").split("\n");
  const unbounded: string[] = [];
  script.forEach((line, index) => {
    if (line.trimStart().startsWith("#") || !CURL_WORD.test(line)) {
      return;
    }
    // The command runs to the first line that does not end in a backslash continuation.
    let end = index;
    while (script[end]?.endsWith("\\")) {
      end += 1;
    }
    const command = script.slice(index, end + 1).join(" ");
    if (!(MAX_TIME.test(command) && CONNECT_TIMEOUT.test(command))) {
      unbounded.push(`${index + 1}: ${line.trim()}`);
    }
  });
  assert.deepEqual(unbounded, []);
});
