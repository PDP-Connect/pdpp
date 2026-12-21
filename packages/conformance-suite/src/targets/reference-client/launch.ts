// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The launcher of the suite's reference client: it fills the contract's `deployment` slot through verbs.
//
//   node --import tsx launch.ts <prepare|up|down|release> [--faults a,b]
//
// Exit 0 is done; exit 3 is not offered. The suite sets PDPP_STATE_DIR, PDPP_ENV_FILE, PDPP_LISTEN_APP and
// PDPP_PEER_<KIND>_URL for every verb. `up` runs in the foreground: it starts the app, writes the JSON object of the
// values the instance exposes (the sign-in code, the client secret) to `$PDPP_ENV_FILE` once the app says it is
// taking requests, and stays until the suite sends SIGTERM to its process group. `prepare`, `down` and `release` have nothing to
// do: the app keeps no state outside its process.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LIFECYCLE_CLIENT_SECRET } from "../../harness/client-issuer.ts";

const NOT_OFFERED = 3;
const START_LIMIT_MS = 60_000;
const VERBS = ["prepare", "up", "down", "release", "clock", "collect"];
const flags = process.argv.slice(2);
const verb = flags.find((argument) => VERBS.includes(argument)) ?? "";
const flag = (name: string) => flags[flags.indexOf(name) + 1];

async function up() {
  const envFile = process.env.PDPP_ENV_FILE;
  const port = process.env.PDPP_LISTEN_APP;
  if (!(envFile && port)) {
    console.error("PDPP_ENV_FILE and PDPP_LISTEN_APP are required");
    process.exit(1);
  }
  const readyFile = `${envFile}.ready`;
  // A restart reuses the folder: only the app that is about to start may say it is ready.
  rmSync(readyFile, { force: true });
  const readyNonce = randomBytes(12).toString("hex");
  const signInCode = randomBytes(12).toString("hex");
  const child = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "app.ts")], {
    env: {
      ...process.env,
      APP_CLIENT_SECRET: LIFECYCLE_CLIENT_SECRET,
      APP_TEST_SIGNIN_CODE: signInCode,
      PDPP_FAULTS: flag("--faults") ?? "",
      PDPP_READY_FILE: readyFile,
      PDPP_READY_NONCE: readyNonce,
    },
    stdio: ["inherit", "inherit", "inherit", "ipc"],
  });
  // A stop the suite asked for (its SIGTERM) ends `up` with exit 0; the app ending on its own is the app's exit code.
  let stopping = false;
  child.on("exit", (code) => process.exit(stopping ? 0 : (code ?? 1)));
  process.on("SIGTERM", () => {
    stopping = true;
    child.kill("SIGTERM");
  });
  // The app acknowledges this launch's nonce only after its HTTP listener is running.
  const ready = await new Promise<boolean>((resolve) => {
    const onMessage = (message: unknown) => {
      if (typeof message === "object" && message !== null && "referenceClientReady" in message && message.referenceClientReady === readyNonce) {
        clearTimeout(timer);
        child.off("message", onMessage);
        resolve(true);
      }
    };
    const timer = setTimeout(() => {
      child.off("message", onMessage);
      resolve(false);
    }, START_LIMIT_MS);
    child.on("message", onMessage);
  });
  if (!ready) {
    console.error("The app did not say it was ready.");
    child.kill("SIGTERM");
    process.exit(1);
  }
  writeFileSync(envFile, JSON.stringify({ APP_CLIENT_SECRET: LIFECYCLE_CLIENT_SECRET, APP_TEST_SIGNIN_CODE: signInCode }), {
    mode: 0o600,
  });
  process.stdout.write("PDPP_REFERENCE_CLIENT_READY\n");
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
