// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The watchdog: `node reaper.ts <ledger>`. The suite starts it first and keeps the write end of its stdin. When the suite
// ends it writes `done` and closes. When the suite dies without that word (SIGKILL, an out-of-memory kill) the kernel
// closes the pipe, this process reads end-of-file with no `done`, and runs the same cleanup from the ledger.
// Neither the launcher nor the product inherits the write end, so a living product never keeps the suite "alive".
//
// The suite also sends, one per line, `secret <base64>` for each value it learned from the launcher, so the logs this
// process copies when it cleans up are masked like the ones the suite copies. Secrets live only in this process's memory.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { cleanup, keyFileOf, readLedger } from "./fence.ts";

const ledgerPath = process.argv[2] ?? "";
const secrets: string[] = [];
let pending = "";
let finished = false;
let working = false;

async function recover(reason: string): Promise<never> {
  if (working) {
    return await new Promise<never>(() => undefined);
  }
  working = true;
  const key = readFileSync(keyFileOf(ledgerPath), "utf8").trim();
  const report = await cleanup(ledgerPath, { key, secrets });
  if (!report.ok) {
    // Goes to watchdog.log in the fence folder, which is kept. A refused ledger names no result folder to write to.
    process.stderr.write(`cleanup not confirmed: ${report.problems.join("; ")}\n`);
  }
  // The suite could not say how the run ended; the folder must not look finished.
  try {
    const ledger = readLedger(ledgerPath, key);
    const manifestPath = join(ledger.outDir, "run.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    if (manifest.status === "running") {
      manifest.status = "killed";
      manifest.finished = new Date().toISOString();
      manifest.reason = reason;
      manifest.cleanup = { by: "watchdog", ok: report.ok, survivors: report.survivors, unclaimed: report.unclaimed, portsBound: report.portsBound, foldersLeft: report.foldersLeft, problems: report.problems };
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
  } catch {
    // No manifest to amend, or a ledger that was refused.
  }
  if (report.ok && basename(dirname(ledgerPath)).startsWith("pdpp-fence-")) {
    // The suite is gone, so nobody else will remove the ledger, the key and this process's own log.
    rmSync(dirname(ledgerPath), { recursive: true, force: true });
  }
  process.exit(report.ok ? 0 : 75);
}

function hear(line: string) {
  if (line === "done") {
    finished = true;
  } else if (line.startsWith("secret ")) {
    secrets.push(Buffer.from(line.slice("secret ".length), "base64").toString("utf8"));
  }
}

// A terminal's ^C reaches the suite, not this process (it has its own session). A direct SIGTERM means "clean up now".
process.on("SIGINT", () => undefined);
process.on("SIGHUP", () => undefined);
process.on("SIGTERM", () => {
  void recover("the watchdog was told to stop");
});
process.stdin.on("data", (chunk: Buffer) => {
  pending += chunk.toString("utf8");
  for (let at = pending.indexOf("\n"); at >= 0; at = pending.indexOf("\n")) {
    hear(pending.slice(0, at).trim());
    pending = pending.slice(at + 1);
  }
});
process.stdin.on("end", () => {
  hear(pending.trim());
  if (finished) {
    process.exit(0);
  }
  void recover("the suite process ended without finishing its own cleanup");
});
process.stdout.on("error", () => undefined);
process.stdout.write("ready\n");
