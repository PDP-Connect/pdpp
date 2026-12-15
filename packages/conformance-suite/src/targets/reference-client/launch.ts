// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The launcher of the suite's reference client: it fills the contract's `deployment` slot through verbs.
//
//   node --import tsx launch.ts <prepare|up|env|reset|down|release> [--faults a,b] [--fixtures dir] [--lifetimes file]
//
// Exit 0 is done; exit 3 is not offered. The suite sets PDPP_STATE_DIR, PDPP_PORT_APP and PDPP_PEER_<ROLE>_URL for every
// verb. `up` starts one instance with its own state directory and prints nothing; `env` prints the JSON object of values
// the instance exposes (the sign-in code); `down` stops the instance by the process id `up` recorded.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const NOT_OFFERED = 3;
// The verb is the one word of the contract's list among the arguments; flags may stand before or after it.
const VERBS = ["prepare", "up", "env", "reset", "down", "release", "restart", "crash", "backup", "restore", "clock"];
const flags = process.argv.slice(2);
const verb = flags.find((argument) => VERBS.includes(argument)) ?? "";
const stateDir = process.env.PDPP_STATE_DIR ?? "";
if (!stateDir && ["up", "env", "reset", "down"].includes(verb)) {
  console.error("PDPP_STATE_DIR is required");
  process.exit(1);
}
const flag = (name: string) => flags[flags.indexOf(name) + 1];
const pidFile = join(stateDir, "app.pid");
const codeFile = join(stateDir, "signin-code");

function stop() {
  if (!existsSync(pidFile)) {
    return;
  }
  try {
    process.kill(Number(readFileSync(pidFile, "utf8")), "SIGTERM");
  } catch {
    // Already gone.
  }
}

switch (verb) {
  case "prepare":
  case "release":
    break;
  case "up": {
    // A launcher secret reaches the app through its environment and the `env` verb, never through a file the suite reads.
    writeFileSync(codeFile, randomBytes(12).toString("hex"), { mode: 0o600 });
    const log = openSync(join(stateDir, "app.log"), "a");
    const child = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "app.ts")], {
      detached: true,
      env: {
        ...process.env,
        APP_TEST_SIGNIN_CODE: readFileSync(codeFile, "utf8"),
        PDPP_FAULTS: flag("--faults") ?? "",
      },
      stdio: ["ignore", log, log],
    });
    child.unref();
    writeFileSync(pidFile, String(child.pid));
    break;
  }
  case "env":
    process.stdout.write(`${JSON.stringify({ APP_TEST_SIGNIN_CODE: readFileSync(codeFile, "utf8") })}\n`);
    break;
  case "down":
    stop();
    break;
  case "reset":
    // No stored state worth keeping: the suite runs `down` then `up`.
    process.exit(NOT_OFFERED);
    break;
  default:
    process.exit(NOT_OFFERED);
}
