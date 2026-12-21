// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { AsyncLocalStorage } from "node:async_hooks";

export const caseEpoch = new AsyncLocalStorage<{
  readonly id: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}>();

// Separate from the case's evidence budget. Expiry never grants permission to reuse the instance.
export const recoveryBudgetMs = 120_000;

export const lifecycleMutation = (action: string): boolean =>
  ["crash", "start-again", "stop", "clock", "fault", "restore-state", "second-instance", "second-instance-stop"].includes(action);

export function recoveryTimeLeft(deadlineAt: number | undefined): number {
  return Math.max(0, Math.min(recoveryBudgetMs, deadlineAt === undefined ? recoveryBudgetMs : deadlineAt - Date.now()));
}

export async function withRecoveryBudget<T>(
  run: (signal: AbortSignal) => Promise<T>,
  budgetMs = recoveryBudgetMs
): Promise<T> {
  if (budgetMs <= 0) throw new Error("no run time left for shared product recovery");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("shared product recovery exceeded its separate time budget");
      controller.abort(error);
      reject(error);
    }, budgetMs);
  });
  try {
    return await Promise.race([run(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** Parent-side serialization and epoch checks. A queued action rechecks when it gets the lane. */
export function caseLifecycleFence() {
  const expired = new Set<string>();
  let queued: Promise<unknown> = Promise.resolve();
  let recovering = false;
  // Unverified after a failed recovery: actions stay fenced, but recovery itself may be retried (by the next
  // case) and clears this on success. A failed recovery is never a permanent quarantine of the shared product.
  let quarantined = false;
  let closed = false;
  const pending = new Map<string, number>();

  function append<T>(action: () => Promise<T>): Promise<T> {
    const next = queued.then(action);
    queued = next.catch(() => undefined);
    return next;
  }

  function enqueue<T>(epoch: string | undefined, action: () => Promise<T>, mutates = true): Promise<T> {
    if (closed || recovering || quarantined || (epoch !== undefined && expired.has(epoch))) {
      return Promise.reject(new Error("case-channel epoch is fenced"));
    }
    const tracked = mutates && epoch !== undefined;
    if (tracked) pending.set(epoch, (pending.get(epoch) ?? 0) + 1);
    return append(async () => {
      if (closed || recovering || quarantined || (epoch !== undefined && expired.has(epoch))) {
        throw new Error("queued case-channel action belongs to a fenced epoch");
      }
      return await action();
    }).finally(() => {
      if (tracked) {
        const remaining = (pending.get(epoch) ?? 1) - 1;
        if (remaining) pending.set(epoch, remaining);
        else pending.delete(epoch);
      }
    });
  }

  async function recover(epoch: string, signal: AbortSignal, verify: (signal: AbortSignal) => Promise<void>, unadopted = false): Promise<boolean> {
    expired.add(epoch);
    if (closed || recovering) throw new Error("shared product is not available for recovery");
    // A quarantined (unverified) product is recovered again even when the expired epoch left nothing pending:
    // returning false here would report a recovery nobody verified.
    if (!quarantined && !unadopted && !pending.has(epoch)) return false;
    recovering = true;
    const quarantine = () => { quarantined = true; };
    signal.addEventListener("abort", quarantine, { once: true });
    try {
      signal.throwIfAborted();
      await append(async () => {
        signal.throwIfAborted();
        await verify(signal);
        signal.throwIfAborted();
      });
      quarantined = false;
      return true;
    } catch (error) {
      quarantine();
      throw error;
    } finally {
      recovering = false;
      signal.removeEventListener("abort", quarantine);
    }
  }

  return {
    enqueue,
    recover,
    drain: async () => { await queued; },
    close: () => { closed = true; quarantined = true; },
  };
}
