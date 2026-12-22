// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { AsyncLocalStorage } from "node:async_hooks";

export const caseEpoch = new AsyncLocalStorage<{
  readonly id: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}>();

/** Public reasons use only closed recovery stages and classes, never the underlying error's message. */
export class CaseRecoveryError extends Error {
  readonly stage: "budget" | "transport" | "restart" | "adopt" | "owner verification" | "owner mint" | "history read" | "history re-establish";
  readonly classification: "unavailable" | "failed" | "invalid receipt" | "timed out" | "not ready" | "invalid response" | "still not current";
  readonly diagnostic: string;
  constructor(stage: CaseRecoveryError["stage"], classification: CaseRecoveryError["classification"], options?: ErrorOptions & { readonly status?: number; readonly named?: string }) {
    const status = options?.status;
    const diagnostic = `${stage}: ${options?.named ?? (status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599 ? `HTTP ${status}` : classification)}`;
    super(diagnostic, options);
    this.diagnostic = diagnostic;
    this.stage = stage;
    this.classification = classification;
  }
}

export interface RecoveryReceipt {
  readonly expiredEpoch: string;
  /** null means no boot needed adoption; a number identifies a parent-verified generation. */
  readonly generation: number | null;
}

// Separate from the case's evidence budget. Expiry never grants permission to reuse the instance.
// A recovery stops the product, starts it, and signs its owner in again. A product of several servers can take
// 90 s for the start alone on a small CI machine, so two minutes ended good recoveries.
export const recoveryBudgetMs = 300_000;

export const lifecycleMutation = (action: string): boolean =>
  ["crash", "start-again", "stop", "clock", "fault", "restore-state", "second-instance", "second-instance-stop"].includes(action);

export function recoveryTimeLeft(deadlineAt: number | undefined): number {
  return Math.max(0, Math.min(recoveryBudgetMs, deadlineAt === undefined ? recoveryBudgetMs : deadlineAt - Date.now()));
}

export async function withRecoveryBudget<T>(
  run: (signal: AbortSignal) => Promise<T>,
  budgetMs = recoveryBudgetMs,
  timeoutStage: () => CaseRecoveryError["stage"] = () => "budget"
): Promise<T> {
  if (budgetMs <= 0) throw new CaseRecoveryError("budget", "unavailable");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new CaseRecoveryError(timeoutStage(), "timed out");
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

/** A joining caller retains its own deadline while the prior recovery drains. */
async function waitForRecovery(work: Promise<void>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  let cancel!: () => void;
  const abort = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    await Promise.race([work, abort]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/** Parent-side serialization and epoch checks. A queued action rechecks when it gets the lane. */
export function caseLifecycleFence() {
  const expired = new Set<string>();
  let queued: Promise<unknown> = Promise.resolve();
  let recovery: Promise<void> | undefined;
  // Unverified after a failed recovery: actions stay fenced, but recovery itself may be retried (by the next
  // case) and clears this on success. A failed recovery is never a permanent quarantine of the shared product.
  let quarantined = false;
  let closed = false;
  const pending = new Map<string, number>();
  const verified = new Map<string, number>();
  let generation = 0;

  function append<T>(action: () => Promise<T>): Promise<T> {
    const next = queued.then(action);
    queued = next.catch(() => undefined);
    return next;
  }

  function enqueue<T>(epoch: string | undefined, action: () => Promise<T>, mutates = true): Promise<T> {
    if (closed || recovery !== undefined || quarantined || (epoch !== undefined && expired.has(epoch))) {
      return Promise.reject(new Error("case-channel epoch is fenced"));
    }
    const tracked = mutates && epoch !== undefined;
    if (tracked) pending.set(epoch, (pending.get(epoch) ?? 0) + 1);
    return append(async () => {
      if (closed || recovery !== undefined || quarantined || (epoch !== undefined && expired.has(epoch))) {
        throw new Error("queued case-channel action belongs to a fenced epoch");
      }
      if (mutates) generation += 1;
      return await action();
    }).finally(() => {
      if (tracked) {
        const remaining = (pending.get(epoch) ?? 1) - 1;
        if (remaining) pending.set(epoch, remaining);
        else pending.delete(epoch);
      }
    });
  }

  async function recover(
    epoch: string,
    signal: AbortSignal,
    verify: (signal: AbortSignal) => Promise<void>,
    unadopted = false
  ): Promise<RecoveryReceipt> {
    expired.add(epoch);
    // The previous launcher operation can still be draining after its public
    // budget expired. Keep the fence held, then recheck the verified receipt.
    while (recovery !== undefined && !closed) {
      // biome-ignore lint/performance/noAwaitInLoops: Wait for the single operation holding the shared instance.
      await waitForRecovery(recovery, signal);
    }
    signal.throwIfAborted();
    if (closed) throw new CaseRecoveryError("restart", "unavailable");
    const prior = verified.get(epoch);
    // A lost reply must replay the verified restart, not turn it into an apparent no-op.
    if (!quarantined && prior !== undefined && prior === generation && !pending.has(epoch)) return { expiredEpoch: epoch, generation: prior };
    if (!quarantined && prior === undefined && !unadopted && !pending.has(epoch)) {
      return { expiredEpoch: epoch, generation: null };
    }
    let release!: () => void;
    recovery = new Promise<void>((resolve) => { release = resolve; });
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
      generation += 1;
      verified.set(epoch, generation);
      return { expiredEpoch: epoch, generation };
    } catch (error) {
      quarantine();
      throw error;
    } finally {
      signal.removeEventListener("abort", quarantine);
      recovery = undefined;
      release();
    }
  }

  return {
    enqueue,
    recover,
    drain: async () => { await queued; },
    close: () => { closed = true; quarantined = true; },
  };
}
