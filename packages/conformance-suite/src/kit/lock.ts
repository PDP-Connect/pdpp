// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One measurement at a time per lock file: measure.sh's flock(1), kept as flock(1). A small holder process
// (`flock --no-fork`) owns the kernel lock and exits when this process closes its stdin or dies, so a crashed run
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
import { mkdirSync, readFileSync } from "node:fs";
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
  readonly signal: AbortSignal;
}

export class LockLostError extends Error {
  constructor(path: string) {
    super(`The measurement lost its lock at ${path}: the lock holder stopped unexpectedly.`);
  }
}

// Only the holder writes the description, while the kernel lock is held.
const HOLD_LOCK = `
  printf '%s\\n' "$2" > "$1" || exit 74
  printf 'held\\n'
  IFS= read -r unused
  : > "$1" || exit 74
`;

/** Take the lock without waiting. Throws `LockBusyError` when another process holds it. */
export function acquireLock(path: string, describe: string): Promise<Lock> {
  mkdirSync(dirname(path), { recursive: true });
  const description = `pid=${process.pid}\ngroup=${describe}\nstarted=${new Date().toISOString()}`;
  return new Promise((resolve, reject) => {
    const holder = spawn(
      "flock",
      ["--no-fork", "-n", "-E", "75", "--", path, "sh", "-c", HOLD_LOCK, "lock-holder", path, description],
      { stdio: ["pipe", "pipe", "ignore"] }
    );
    const lost = new AbortController();
    let acquired = false;
    let releasing = false;
    // Observe termination from spawn, including when release is called after close.
    const closed = new Promise<void>((done) => holder.once("close", () => done()));
    holder.on("exit", (code) => {
      if (acquired && !(releasing && code === 0)) {
        lost.abort(new LockLostError(path));
      }
    });
    holder.stdin.on("error", () => {
      // The holder's exit reports lock loss if it closed stdin before release.
    });
    let out = "";
    holder.on("error", (error) => {
      reject(new Error(`flock(1) is required for the measurement lock: ${error.message}`, { cause: error }));
    });
    holder.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      if (!acquired && out.includes("held\n")) {
        acquired = true;
        if (holder.exitCode !== null || holder.signalCode !== null) {
          lost.abort(new LockLostError(path));
        }
        resolve({
          signal: lost.signal,
          release: () => {
            if (!releasing) {
              releasing = true;
              holder.stdin.end();
            }
            return closed;
          },
        });
      }
    });
    holder.on("close", (code) => {
      if (!acquired) {
        if (code === 75) {
          let info = "(holder not recorded)";
          try {
            info = readFileSync(path, "utf8") || info;
          } catch {
            // keep the default
          }
          reject(new LockBusyError(path, info));
        } else if (code === 74) {
          reject(new Error(`The lock helper could not write its description at ${path}.`));
        } else {
          reject(new Error(`The lock helper ended with exit ${code}.`));
        }
      }
    });
  });
}
