// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One case never holds up the cases after it. Each case runs under a time limit; a case over it stops with an Error
// result ("timed out after <n> s"), and the runner goes on to the next case. The rule stays an Error until the cause
// is fixed: this is neither a skip nor a raised limit.
//
// On time-out the case's work is aborted where the suite can reach it: every `fetch` made inside the case (through
// the exchange recorder's wrapper) carries the case's abort signal, so its open requests end and any later request it
// makes fails at once. Work a case starts outside `fetch` (a child process, a browser, a bare timer) is not reached
// here; it keeps running until it ends on its own.

import { isBootCredentialAdoptionError } from "./boot-adoption-error.ts";
import { resetProductClock, restoreProductClock } from "./browser/product-clock.ts";
import { type CaseChannelClient, caseChannelFromEnv, providesProductOwnerProof } from "./case-channel-client.ts";
import { CaseRecoveryError, caseEpoch } from "./case-lifecycle-fence.ts";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { activeRestoreStage, restoreStage } from "./restore-timeline.ts";
import { stop } from "./stop.ts";

/**
 * About three times the slowest honest case of a complete full run (132 s, pairwf-12112352), so a slow case is never
 * cut off and a hang costs at most this long.
 */
export const CASE_TIME_LIMIT_MS = 400_000;

/** An expired epoch that must be recovered before a subsequent body can run. */
const pendingRecovery = new WeakMap<
  CaseChannelClient,
  { readonly id: string; readonly error: string; attemptedFor?: string }
>();
const recoveryReason = (error: unknown): string =>
  error instanceof CaseRecoveryError ? error.diagnostic : "credential adoption or hand-back: failed";
const recoveryStop = (reason: string) =>
  stop.suiteError(`Infrastructure: case timeout recovery could not verify a current instance (${reason}); recovery is retried before the next case.`);
let timedOutCount = 0;

// Only deliberately degrading fixtures opt in. Keep this state outside the evidence body's
// cancellation because that body can still be exiting when the runner owns cleanup.
const repairs = new Map<string, Array<() => Promise<void>>>();
const degraded = new WeakMap<CaseChannelClient, { readonly caseId: string; readonly diagnostic: string }>();

export function requireProductRepair(verify?: () => Promise<void>): void {
  const current = caseEpoch.getStore();
  if (!current || !caseChannelFromEnv()) return;
  current.signal.throwIfAborted();
  if (!providesProductOwnerProof()) {
    throw stop.control("caseHandback.ownerProof", "A declared owner mint or independent protected history read to verify owner access after restart.");
  }
  const list = repairs.get(current.id) ?? [];
  if (verify) list.push(verify);
  repairs.set(current.id, list);
}

const productDegraded = ({ caseId, diagnostic }: { readonly caseId: string; readonly diagnostic: string }) =>
  stop.suiteError(`Infrastructure: product left degraded by case ${caseId}; hand-back proof failed (${diagnostic}); this slice cannot make further product observations.`);

export const MIN_RESTART_STEP_MS = 45_000;

/** Budget before arming, including a first point with no prior timing. This is a guard, not a duration guarantee. */
export function restartStepFits(extraWaitMs = 0, previousStepMs = 0): boolean {
  const left = caseTimeLeftMs();
  return left === undefined || left > Math.max(MIN_RESTART_STEP_MS, previousStepMs * 1.5) + extraWaitMs + 15_000;
}

/** Budget each repeated step before it can arm a destructive control. The longest elapsed step is the next estimate. */
export function budgetRestartSteps(
  restart: () => Promise<void>,
  fits = restartStepFits,
  now = Date.now
): () => Promise<boolean> {
  let slowest = 0;
  return async () => {
    if (!fits(0, slowest)) return false;
    const started = now();
    await restart();
    slowest = Math.max(slowest, now() - started);
    return true;
  };
}

/**
 * How many cases of this process ran over their limit. Their abandoned work (a real wait, a timer) can keep the
 * process alive after the run is complete, so the CLI ends the process itself when this is not zero (cli.ts).
 */
export function casesTimedOut(): number {
  return timedOutCount;
}

/** The abort signal of the case running in this async context, if any. */
export function caseAbortSignal(): AbortSignal | undefined {
  return caseEpoch.getStore()?.signal;
}

/**
 * Milliseconds left before this case's limit stops it, in this async context; undefined outside a case. A step whose
 * cost the suite can measure (a crash and restart, say) reads this before starting another one it cannot finish:
 * the samples already taken are judged, instead of the case ending as a suite-error timeout with none of them read.
 */
export function caseTimeLeftMs(now: number = Date.now()): number | undefined {
  const held = caseEpoch.getStore();
  return held === undefined ? undefined : Math.max(0, held.deadlineAt - now);
}

/** A legitimate real-time clock step, with no timer left running after the case expires. */
export async function waitForCaseWallClock(
  delayMs: number,
  wait: (ms: number, signal?: AbortSignal) => Promise<void> = async (ms, signal) => {
    await sleep(ms, undefined, signal ? { signal } : {});
  }
): Promise<void> {
  const signal = caseAbortSignal();
  signal?.throwIfAborted();
  const remaining = caseTimeLeftMs();
  if (remaining !== undefined && delayMs >= remaining) {
    throw stop.input("real-wait", "The product clock cannot reach the requested instant inside this case's remaining time.");
  }
  await restoreStage("clock-step", () => wait(delayMs, signal));
}

/**
 * Whether another measured step fits in the time left, at the last step's cost plus a quarter and ten seconds to
 * judge what was taken. A crash-and-restart is a whole product boot on some kits, so a sweep that keeps taking kill
 * points until the case limit stops it loses every sample to a suite-error timeout; stopping here judges the
 * samples taken (a pass that needed every point reads as the missing input). No deadline or no measured step yet:
 * the step is taken, as before.
 */
export function nextSweepPointFits(leftMs: number | undefined, lastPointMs: number | undefined): boolean {
  if (leftMs === undefined || lastPointMs === undefined) return true;
  return leftMs > lastPointMs * 1.25 + 10_000;
}

/** `init` with the running case's abort signal joined to the request's own signal. */
export function withCaseSignal(input: Parameters<typeof fetch>[0], init?: RequestInit): RequestInit | undefined {
  const caseSignal = caseAbortSignal();
  if (!caseSignal) {
    return init;
  }
  const own = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  return { ...init, signal: own ? AbortSignal.any([own, caseSignal]) : caseSignal };
}

/** The environment variable naming the instant (epoch ms) by which the whole run must have its verdicts. */
export const RUN_DEADLINE_VARIABLE = "PDPP_RUN_DEADLINE_MS";

/**
 * The run's own deadline, when its operator or executor set one. A run killed from outside at its time budget writes no
 * assessment, so every case in it is lost; a run that knows its deadline records the cases it cannot reach as Error.
 */
export function runDeadlineMs(env: Readonly<Record<string, string | undefined>> = process.env): number | undefined {
  const set = Number(env[RUN_DEADLINE_VARIABLE]);
  return Number.isFinite(set) && set > 0 ? set : undefined;
}

/** One case's time budget, shared by every step run `within` it (open, arrange, the case body). */
export interface CaseTimeLimit {
  /** Stop the clock. Call once the case and its clean-up are done. */
  end: () => void;
  within: <T>(run: () => Promise<T>) => Promise<T>;
}

/** The limit in force: `PDPP_CASE_TIME_LIMIT_MS` when set to a positive number (the runner's self-test), else the default. */
export function caseTimeLimitMs(): number {
  const set = Number(process.env.PDPP_CASE_TIME_LIMIT_MS);
  return Number.isFinite(set) && set > 0 ? set : CASE_TIME_LIMIT_MS;
}

/**
 * With `PDPP_CASE_TIMES_FILE` set, each case appends one line "<kind>:<caseId>\t<ms>" to that file when its clock
 * stops: how long it ran, for an operator who splits a run into shards of equal duration. Unset, nothing is written.
 */
function recordCaseTime(kind: "legacy" | "family", caseId: string, ms: number): void {
  const file = process.env.PDPP_CASE_TIMES_FILE;
  if (!file) {
    return;
  }
  try {
    appendFileSync(file, `${kind}:${caseId}\t${ms}\n`);
  } catch {
    // The timing is advice for the operator; a run never fails for it.
  }
}

/**
 * Start one case's clock. `declaredMs` is a case's own longer limit (FamilyCase.timeLimitMs); absent, the generic one.
 * `kind` names the case's registry (a legacy and a family case can share an id) for the time record.
 */
export function startCaseTimeLimit(
  caseId: string,
  declaredMs?: number,
  kind: "legacy" | "family" = "legacy"
): CaseTimeLimit {
  const startedAt = Date.now();
  const ownLimitMs = declaredMs ?? caseTimeLimitMs();
  const deadline = runDeadlineMs();
  // The evidence clock pauses while repairing another case's instance. The run clock never pauses.
  const runEndsAt = deadline ?? Number.POSITIVE_INFINITY;
  let caseEndsAt = startedAt + ownLimitMs;
  let effectiveEndsAt = Math.min(runEndsAt, caseEndsAt);
  const controller = new AbortController();
  const { signal } = controller;
  const id = randomUUID();
  let expiredByRun = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expire = (runBudget: boolean) => {
    if (signal.aborted) return;
    expiredByRun = runBudget;
    const activeStage = activeRestoreStage();
    const stageDetail = activeStage === undefined ? "" : ` Pending stage: ${activeStage}.`;
    timedOutCount += 1;
    const seconds = Math.round((Math.max(0, runEndsAt - startedAt)) / 100) / 10;
    controller.abort(
      stop.suiteError(
        runBudget
          ? `Case ${caseId} was not decided: the run's time budget ended (${RUN_DEADLINE_VARIABLE}) ${runEndsAt <= startedAt ? "before it started" : `${seconds} s after it started`}; the runner recorded it as an Error and did the same for the cases after it.`
          : `Case ${caseId} timed out after ${Math.round(ownLimitMs / 100) / 10} s; the runner stopped it and went on to the next case.${stageDetail}`
      )
    );
  };
  const arm = (paused = false) => {
    clearTimeout(timer);
    const caseDeadline = paused ? Number.POSITIVE_INFINITY : caseEndsAt;
    effectiveEndsAt = Math.min(runEndsAt, caseDeadline);
    if (!Number.isFinite(effectiveEndsAt)) return;
    const left = effectiveEndsAt - Date.now();
    const runBudget = runEndsAt <= caseDeadline;
    if (left <= 0) expire(runBudget);
    else timer = setTimeout(() => expire(runBudget || Date.now() >= runEndsAt), left);
  };
  const checkDeadline = () => {
    if (Date.now() >= runEndsAt) expire(true);
    signal.throwIfAborted();
  };
  arm();
  return {
    async within<T>(run: () => Promise<T>): Promise<T> {
      const channel = caseChannelFromEnv();
      const poisonedBy = channel ? degraded.get(channel) : undefined;
      if (poisonedBy) throw productDegraded(poisonedBy);
      checkDeadline();
      const pending = channel ? pendingRecovery.get(channel) : undefined;
      if (channel && pending) {
        if (!channel.recoverExpired || pending.attemptedFor === id) throw recoveryStop(pending.error);
        pending.attemptedFor = id;
        const remainingMs = Math.max(0, caseEndsAt - Date.now());
        arm(true);
        try {
          checkDeadline();
          await channel.recoverExpired(pending.id, deadline);
          checkDeadline();
        } catch (error) {
          if (isBootCredentialAdoptionError(error)) throw error;
          if (signal.aborted) throw signal.reason;
          const reason = recoveryReason(error);
          pendingRecovery.set(channel, { id: pending.id, error: reason, attemptedFor: id });
          throw recoveryStop(reason);
        } finally {
          caseEndsAt = Date.now() + remainingMs;
          arm();
        }
        pendingRecovery.delete(channel);
        checkDeadline();
      }
      let onTimeout: () => void = () => undefined;
      const timedOut = new Promise<never>((_, reject) => {
        onTimeout = () => reject(signal.reason);
        signal.addEventListener("abort", onTimeout, { once: true });
      });
      resetProductClock();
      const work = caseEpoch.run({ id, signal, deadlineAt: effectiveEndsAt }, async () => {
        let value: T;
        try {
          value = await run();
        } catch (error) {
          if (isBootCredentialAdoptionError(error)) throw error;
          if (!signal.aborted) await restoreProductClock(channel).catch((cleanup: unknown) => {
            if (isBootCredentialAdoptionError(cleanup)) throw cleanup;
          });
          throw error;
        }
        signal.throwIfAborted();
        await restoreProductClock(channel);
        checkDeadline();
        return value;
      });
      let primaryAdoptionFailed = false;
      try {
        return await Promise.race([work, timedOut]);
      } catch (error) {
        if (isBootCredentialAdoptionError(error)) {
          primaryAdoptionFailed = true;
          throw error;
        }
        if (signal.aborted && channel && !repairs.has(id)) {
          let recovered = false;
          let failure: string | undefined;
          // A run-wide deadline is for recording the remaining verdicts, not for starting another boot.
          if (!expiredByRun && Date.now() < runEndsAt && channel.recoverExpired) {
            try {
              await channel.recoverExpired(id, deadline);
              resetProductClock();
              recovered = true;
            } catch (recoveryError) {
              // The product booted with credentials no case adopted: end the run (exit 70). Until it ends, the next
              // case retries the recovery rather than run on that boot.
              if (isBootCredentialAdoptionError(recoveryError)) {
                pendingRecovery.set(channel, { id, error: recoveryReason(recoveryError) });
                throw recoveryError;
              }
              // Kept as evidence for the next case, which retries recovery; never swallowed, never permanent.
              failure = recoveryReason(recoveryError);
            }
          }
          if (recovered) pendingRecovery.delete(channel);
          else if (!expiredByRun) {
            pendingRecovery.set(channel, { id, error: failure ?? "restart: unavailable" });
          }
        }
        throw error;
      } finally {
        signal.removeEventListener("abort", onTimeout);
        const repair = repairs.get(id);
        repairs.delete(id);
        if (channel && repair) {
          clearTimeout(timer);
          // Fence the original epoch even when it returned early or the last mutation replied normally.
          // This makes a stopped or already-restarted product pass the same adoption and owner-proof path.
          if (!signal.aborted) controller.abort(new Error("case evidence collection ended"));
          if (primaryAdoptionFailed) {
            // Preserve the runner-fatal adoption failure. Do not try another boot to classify it.
            degraded.set(channel, { caseId, diagnostic: "credential adoption: failed" });
          } else {
            if (!channel.recoverExpired || Date.now() >= runEndsAt) {
              const failure = { caseId, diagnostic: !channel.recoverExpired ? "restart: unavailable" : "budget: unavailable" };
              degraded.set(channel, failure);
              // biome-ignore lint/correctness/noUnsafeFinally: a product the case could not hand back replaces the case's result on purpose.
              throw productDegraded(failure);
            }
            try {
              await channel.recoverExpired(id, deadline, {
                force: true,
                beforeOwnerProof: async () => {
                  for (const verify of repair) {
                    caseEpoch.getStore()?.signal.throwIfAborted();
                    await verify();
                  }
                },
              });
              resetProductClock();
              pendingRecovery.delete(channel);
            } catch (error) {
              const failure = { caseId, diagnostic: recoveryReason(error) };
              degraded.set(channel, failure);
              // biome-ignore lint/correctness/noUnsafeFinally: the runner must see a new fatal error from credential adoption.
              if (isBootCredentialAdoptionError(error)) throw error;
              // biome-ignore lint/correctness/noUnsafeFinally: a product the case could not hand back replaces the case's result on purpose.
              throw productDegraded(failure);
            }
          }
        }
        // A boot-changing action of this case that got no answer, timed out or not, and whether or not the case went on:
        // the next case recovers and verifies the boot before its body runs.
        if (channel?.unresolvedFor?.(id) && !pendingRecovery.has(channel)) {
          pendingRecovery.set(channel, { id, error: "transport: failed" });
        }
      }
    },
    end() {
      clearTimeout(timer);
      recordCaseTime(kind, caseId, Date.now() - startedAt);
    },
  };
}

/**
 * End the process once the run is complete if any case timed out: its abandoned work (a real wait, a timer) would
 * otherwise keep the process open after the reports are written. Keeps `process.exitCode`.
 */
export function endAfterAbandonedCases(): void {
  if (timedOutCount > 0) {
    process.stderr.write(
      `${timedOutCount} case(s) timed out; the run ends without waiting for their abandoned work.\n`
    );
    process.exit();
  }
}
