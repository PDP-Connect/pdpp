// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The watchdog: `node reaper.ts <ledger>`. The suite starts it first and keeps the write end of its stdin. When the suite
// ends it writes `done` and closes. When the suite dies without that word (SIGKILL, an out-of-memory kill) the kernel
// closes the pipe, this process reads end-of-file with no `done`, and runs the same cleanup from the ledger.
// Neither the launcher nor the product inherits the write end, so a living product never keeps the suite "alive".

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, readLedger } from "./fence.ts";

const ledgerPath = process.argv[2] ?? "";
let heard = "";
let working = false;

async function recover(reason: string): Promise<never> {
  if (working) {
    return await new Promise<never>(() => undefined);
  }
  working = true;
  const ledger = readLedger(ledgerPath);
  const report = await cleanup(ledgerPath);
  // The suite could not say how the run ended; the folder must not look finished.
  const manifestPath = join(ledger.outDir, "run.json");
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    if (manifest.status === "running") {
      manifest.status = "killed";
      manifest.finished = new Date().toISOString();
      manifest.reason = reason;
      manifest.cleanup = { by: "watchdog", ok: report.ok, survivors: report.survivors, portsBound: report.portsBound, foldersLeft: report.foldersLeft };
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
  } catch {
    // No manifest to amend.
  }
  process.exit(report.ok ? 0 : 75);
}

// A terminal's ^C reaches the suite, not this process (it has its own session). A direct SIGTERM means "clean up now".
process.on("SIGINT", () => undefined);
process.on("SIGHUP", () => undefined);
process.on("SIGTERM", () => {
  void recover("the watchdog was told to stop");
});
process.stdin.on("data", (chunk: Buffer) => {
  heard = (heard + chunk.toString("utf8")).slice(-64);
});
process.stdin.on("end", () => {
  if (/\bdone\b/u.test(heard)) {
    process.exit(0);
  }
  void recover("the suite process ended without finishing its own cleanup");
});
process.stdout.on("error", () => undefined);
process.stdout.write("ready\n");
