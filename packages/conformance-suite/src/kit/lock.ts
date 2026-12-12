// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One measurement at a time per lock file: measure.sh's flock(1), kept as flock(1). A small holder process
// (`flock -n FILE ... cat`) owns the kernel lock and exits when this process closes its stdin or dies, so a crashed run
// never leaves a lock behind and two runs can never both hold it. The file only carries the holder's description.
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/complexity/noForEach: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/noAwaitInLoops: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/useTopLevelRegex: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noIncrementDecrement: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noNestedTernary: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useDestructuring: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useErrorCause: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useNamedCaptureGroup: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useTemplate: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noExplicitAny: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noReturnAssign: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noThenProperty: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useArraySortCompare: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useIterableCallbackReturn: a port of the shell runners; the style rule is not about behaviour.

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export class LockBusyError extends Error {
  readonly holder: string;
  constructor(path: string, holder: string) {
    super(`Another measurement holds ${path}:\n${holder.replace(/^/gmu, "  ")}`);
    this.holder = holder;
  }
}

export interface Lock {
  release: () => Promise<void>;
}

/** Take the lock without waiting. Throws `LockBusyError` when another process holds it. */
export function acquireLock(path: string, describe: string): Promise<Lock> {
  mkdirSync(dirname(path), { recursive: true });
  return new Promise((resolve, reject) => {
    const holder = spawn("flock", ["-n", "-E", "75", path, "sh", "-c", "echo held; exec cat > /dev/null"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let out = "";
    let settled = false;
    holder.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(new Error(`flock(1) is required for the measurement lock: ${error.message}`, { cause: error }));
      }
    });
    holder.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      if (!settled && out.includes("held")) {
        settled = true;
        writeFileSync(path, `pid=${process.pid}\ngroup=${describe}\nstarted=${new Date().toISOString()}\n`);
        resolve({
          release: () =>
            new Promise<void>((done) => {
              holder.once("close", () => done());
              try {
                writeFileSync(path, "");
              } catch {
                // The lock is released either way.
              }
              holder.stdin.end();
            }),
        });
      }
    });
    holder.on("close", (code) => {
      if (!settled) {
        settled = true;
        if (code === 75) {
          let info = "(holder not recorded)";
          try {
            info = readFileSync(path, "utf8") || info;
          } catch {
            // keep the default
          }
          reject(new LockBusyError(path, info));
        } else {
          reject(new Error(`The lock helper ended with exit ${code}.`));
        }
      }
    });
  });
}
