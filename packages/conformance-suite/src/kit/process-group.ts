// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { setTimeout } from "node:timers/promises";

const PROBE_INTERVAL_MS = 50;
const CLEANUP_DEADLINE_MS = 10_000;

export class IncompleteCleanupError extends Error {
  constructor(group: number) {
    super(
      `Could not confirm cleanup: process group ${group} may still be populated after ${CLEANUP_DEADLINE_MS} ms following SIGKILL.`
    );
    this.name = "IncompleteCleanupError";
  }
}

function signalGroup(group: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-group, signal);
    return true;
  } catch (error) {
    // Only ESRCH proves absence. In particular, EPERM still means a group may exist.
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

export function isProcessGroupEmpty(group: number): boolean {
  return !signalGroup(group, 0);
}

async function waitForEmptyGroup(group: number, timeoutMs: number): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (!isProcessGroupEmpty(group)) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      return false;
    }
    // biome-ignore lint/performance/noAwaitInLoops: each probe follows the previous one.
    await setTimeout(Math.min(PROBE_INTERVAL_MS, remaining));
  }
  return true;
}

/** Stop a detached child's group and wait for the OS to confirm that it is empty. */
export async function stopProcessGroup(group: number | undefined, graceMs: number): Promise<void> {
  if (group === undefined || !signalGroup(group, "SIGTERM") || (await waitForEmptyGroup(group, graceMs))) {
    return;
  }
  signalGroup(group, "SIGKILL");
  if (!(await waitForEmptyGroup(group, CLEANUP_DEADLINE_MS))) {
    throw new IncompleteCleanupError(group);
  }
}
