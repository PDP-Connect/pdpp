// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One measurement at a time per lock file: measure.sh's flock(1), kept as flock(1). A small holder process
// (`flock --no-fork`) owns the kernel lock and exits when this process closes its stdin or dies, so a crashed run
// never leaves a kernel lock behind. A separate marker can bar reuse if cleanup was not recorded.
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
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export class LockBusyError extends Error {
  readonly holder: string;
  constructor(path: string, holder: string) {
    super(`Another measurement holds ${path}:\n${holder.replace(/^/gmu, "  ")}`);
    this.holder = holder;
  }
}

export interface Lock {
  markCleanupPending: (resources: string) => () => void;
  release: () => Promise<void>;
  readonly signal: AbortSignal;
}

export class LockLostError extends Error {
  constructor(path: string) {
    super(`The measurement lost its lock at ${path}: the lock holder stopped unexpectedly.`);
  }
}

export class LockCleanupPendingError extends Error {
  constructor(marker: string, resources: string) {
    super(
      `A previous measurement may still be using resources. Verify cleanup before removing ${marker}.\n${resources}`
    );
  }
}

// Only the holder writes the description, while the kernel lock is held.
const HOLD_LOCK = `
  if [ -e "$3" ] || [ -L "$3" ]; then exit 76; fi
  printf '%s\\n' "$2" > "$1" || exit 74
  printf 'held\\n'
  IFS= read -r unused
  : > "$1" || exit 74
`;

/** Take the lock without waiting. Refuses an active holder or a pending cleanup marker. */
export function acquireLock(path: string, describe: string): Promise<Lock> {
  mkdirSync(dirname(path), { recursive: true });
  const marker = `${path}.cleanup-pending`;
  const description = `pid=${process.pid}\ngroup=${describe}\nstarted=${new Date().toISOString()}`;
  return new Promise((resolve, reject) => {
    const holder = spawn(
      "flock",
      ["--no-fork", "-n", "-E", "75", "--", path, "sh", "-c", HOLD_LOCK, "lock-holder", path, description, marker],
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
          markCleanupPending: (resources) => {
            // Establish the fallback before starting work, while the lock filesystem is writable.
            writeFileSync(marker, `Cleanup outcome pending a receipt.\n${description}\n${resources}\n`, {
              flag: "wx",
              flush: true,
              mode: 0o600,
            });
            return () => unlinkSync(marker);
          },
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
        } else if (code === 76) {
          let resources = "(cleanup marker could not be read)";
          try {
            resources = readFileSync(marker, "utf8").trim() || resources;
          } catch {
            // The marker still bars reuse when its details are unavailable.
          }
          reject(new LockCleanupPendingError(marker, resources));
        } else if (code === 74) {
          reject(new Error(`The lock helper could not write its description at ${path}.`));
        } else {
          reject(new Error(`The lock helper ended with exit ${code}.`));
        }
      }
    });
  });
}
