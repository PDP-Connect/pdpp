// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The launcher of the suite's reference client: it fills the contract's `deployment` slot through verbs.
//
//   node --import tsx launch.ts <prepare|up|down|release> [--faults a,b]
//
// Exit 0 is done; exit 3 is not offered. The suite sets PDPP_STATE_DIR, PDPP_ENV_FILE, PDPP_LISTEN_APP and
// PDPP_PEER_<KIND>_URL for every verb. `up` runs in the foreground: it starts the app, writes the JSON object of the
// values the instance exposes (the sign-in code, the client secret) to `$PDPP_ENV_FILE` once the app answers its health
// address, and stays until the suite sends SIGTERM to its process group. `prepare`, `down` and `release` have nothing to
// do: the app keeps no state outside its process.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { LIFECYCLE_CLIENT_SECRET } from "../../harness/client-issuer.ts";

const NOT_OFFERED = 3;
const VERBS = ["prepare", "up", "down", "release", "clock", "collect"];
const flags = process.argv.slice(2);
const verb = flags.find((argument) => VERBS.includes(argument)) ?? "";
const flag = (name: string) => flags[flags.indexOf(name) + 1];

async function healthy(url: string): Promise<boolean> {
  return (await fetch(url).catch(() => undefined))?.ok === true;
}

async function up() {
  const envFile = process.env.PDPP_ENV_FILE;
  const port = process.env.PDPP_LISTEN_APP;
  if (!(envFile && port)) {
    console.error("PDPP_ENV_FILE and PDPP_LISTEN_APP are required");
    process.exit(1);
  }
  const signInCode = randomBytes(12).toString("hex");
  const child = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "app.ts")], {
    env: {
      ...process.env,
      APP_CLIENT_SECRET: LIFECYCLE_CLIENT_SECRET,
      APP_TEST_SIGNIN_CODE: signInCode,
      PDPP_FAULTS: flag("--faults") ?? "",
    },
    stdio: "inherit",
  });
  child.on("exit", (code) => process.exit(code ?? 1));
  process.on("SIGTERM", () => {
    child.kill("SIGTERM");
  });
  const health = `http://127.0.0.1:${port}/api/health`;
  while (!(await healthy(health))) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  writeFileSync(envFile, JSON.stringify({ APP_CLIENT_SECRET: LIFECYCLE_CLIENT_SECRET, APP_TEST_SIGNIN_CODE: signInCode }), {
    mode: 0o600,
  });
}

switch (verb) {
  case "prepare":
  case "down":
  case "release":
    break;
  case "up":
    await up();
    break;
  default:
    process.exit(NOT_OFFERED);
}
