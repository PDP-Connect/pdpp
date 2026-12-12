// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One measurement at a time per lock file (measure.sh's flock): the file holds the holder's pid, group and start time.
// A lock whose holder is gone is taken over.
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

import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export class LockBusyError extends Error {
  readonly holder: string;
  constructor(path: string, holder: string) {
    super(`Another measurement holds ${path}:\n${holder.replace(/^/gmu, "  ")}`);
    this.holder = holder;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Take the lock; returns a release function. Throws `LockBusyError` when a live process holds it. */
export function acquireLock(path: string, describe: string): () => void {
  mkdirSync(dirname(path), { recursive: true });
  const body = `pid=${process.pid}\ngroup=${describe}\nstarted=${new Date().toISOString()}\n`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx");
      writeFileSync(fd, body);
      closeSync(fd);
      return () => rmSync(path, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      const holder = readFileSync(path, "utf8");
      const pid = Number(/^pid=(\d+)$/mu.exec(holder)?.[1]);
      if (Number.isInteger(pid) && pid > 0 && alive(pid)) {
        throw new LockBusyError(path, holder);
      }
      rmSync(path, { force: true });
    }
  }
  throw new LockBusyError(path, "(lock could not be taken)");
}
