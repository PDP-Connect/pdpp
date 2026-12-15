// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The watchdog: `node reaper.ts <ledger>`. The suite starts it first and keeps the write end of its stdin. When the suite
// ends it writes `done` and closes. When the suite dies without that word (SIGKILL, an out-of-memory kill) the kernel
// closes the pipe, this process reads end-of-file with no `done`, and runs the same cleanup from the ledger.
// Neither the launcher nor the product inherits the write end, so a living product never keeps the suite "alive".
//
// What to hide in the logs it copies is read from the secrets file in the private folder, which the suite keeps current.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanup, FENCE_PREFIX, keyFileOf, publishLauncherLogs, readLedger, redactorFor } from "./fence.ts";
import { printOut, ResultFolder } from "./output.ts";
import { Root } from "./safe-remove.ts";

const ledgerPath = process.argv[2] ?? "";
let pending = "";
let finished = false;
let working = false;

async function recover(reason: string): Promise<never> {
  if (working) {
    return await new Promise<never>(() => undefined);
  }
  working = true;
  const key = readFileSync(keyFileOf(ledgerPath), "utf8").trim();
  const redact = redactorFor(ledgerPath);
  const report = await cleanup(ledgerPath, { key, redact });
  if (!report.ok) {
    // Goes to watchdog.log in the fence folder, which is kept. A refused ledger names no result folder to write to.
    redact.say(process.stderr, `cleanup not confirmed: ${report.problems.join("; ")}\n`);
  }
  let ledgerForRemoval: ReturnType<typeof readLedger> | undefined;
  // The suite could not say how the run ended; the folder must not look finished.
  try {
    const ledger = readLedger(ledgerPath, key);
    ledgerForRemoval = ledger;
    const folder = new ResultFolder(ledger.outDir, redact);
    publishLauncherLogs(ledgerPath, folder);
    const manifest = JSON.parse(readFileSync(join(ledger.outDir, "run.json"), "utf8")) as Record<string, unknown>;
    if (manifest.status === "running") {
      manifest.status = "killed";
      manifest.finished = new Date().toISOString();
      manifest.reason = reason;
      manifest.cleanup = { by: "watchdog", ok: report.ok, survivors: report.survivors, unclaimed: report.unclaimed, portsBound: report.portsBound, foldersLeft: report.foldersLeft, problems: report.problems };
      manifest.fence = report.ok ? { removed: true } : { kept: dirname(ledgerPath), ledger: ledgerPath };
      folder.putJson("run.json", manifest);
    }
    const sealed = folder.seal();
    if (sealed.problems.length > 0) {
      manifest.status = "failed";
      manifest.notes = [...((manifest.notes as string[] | undefined) ?? []), ...sealed.problems.map((problem) => `final read of the result folder: ${problem}`)];
      folder.putJson("run.json", manifest);
    }
  } catch {
    // No manifest to amend, or a ledger that was refused.
  }
  if (report.ok && ledgerForRemoval) {
    // The suite is gone, so nobody else will remove the ledger, the key, the secrets and this process's own log.
    try {
      Root.adopt(dirname(ledgerPath), FENCE_PREFIX, ledgerForRemoval.runId).dispose();
    } catch (error) {
      redact.say(process.stderr, `the private folder was not removed: ${(error as Error).message}\n`);
    }
  }
  process.exit(report.ok ? 0 : 75);
}

function hear(line: string) {
  if (line === "done") {
    finished = true;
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
printOut("ready\n");
