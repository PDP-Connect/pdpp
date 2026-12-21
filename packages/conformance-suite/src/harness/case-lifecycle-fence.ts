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

export async function withRecoveryBudget<T>(
  run: (signal: AbortSignal) => Promise<T>,
  budgetMs = recoveryBudgetMs
): Promise<T> {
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
  let quarantined = false;

  function append<T>(action: () => Promise<T>): Promise<T> {
    const next = queued.then(action);
    queued = next.catch(() => undefined);
    return next;
  }

  function enqueue<T>(epoch: string | undefined, action: () => Promise<T>): Promise<T> {
    if (recovering || quarantined || (epoch !== undefined && expired.has(epoch))) {
      return Promise.reject(new Error("case-channel epoch is fenced"));
    }
    return append(async () => {
      if (recovering || quarantined || (epoch !== undefined && expired.has(epoch))) {
        throw new Error("queued case-channel action belongs to a fenced epoch");
      }
      return await action();
    });
  }

  async function recover(epoch: string, signal: AbortSignal, verify: (signal: AbortSignal) => Promise<void>): Promise<void> {
    expired.add(epoch);
    if (recovering || quarantined) throw new Error("shared product is not available for recovery");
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
    } catch (error) {
      quarantine();
      throw error;
    } finally {
      recovering = false;
      signal.removeEventListener("abort", quarantine);
    }
  }

  return { enqueue, recover, drain: async () => { await queued; } };
}
