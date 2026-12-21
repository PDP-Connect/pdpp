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
import { type CaseChannelClient, caseChannelFromEnv } from "./case-channel-client.ts";
import { caseEpoch } from "./case-lifecycle-fence.ts";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { stop } from "./stop.ts";

/**
 * About three times the slowest honest case of a complete full run (132 s, pairwf-12112352), so a slow case is never
 * cut off and a hang costs at most this long.
 */
export const CASE_TIME_LIMIT_MS = 400_000;

const quarantinedCaseChannels = new WeakSet<CaseChannelClient>();
let timedOutCount = 0;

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
  // The case never runs past the run's deadline: a case that would is stopped there, and a case that starts after it
  // is stopped before it runs. Each is an Error of its own; the cases the run can still reach keep their verdicts.
  const runLeftMs = deadline === undefined ? Number.POSITIVE_INFINITY : Math.max(0, deadline - startedAt);
  const runOut = runLeftMs < ownLimitMs;
  const limitMs = runOut ? runLeftMs : ownLimitMs;
  const controller = new AbortController();
  const seconds = Math.round(limitMs / 100) / 10;
  const expire = () => {
    timedOutCount += 1;
    controller.abort(
      stop.suiteError(
        runOut
          ? `Case ${caseId} was not decided: the run's time budget ended (${RUN_DEADLINE_VARIABLE}) ${limitMs === 0 ? "before it started" : `${seconds} s after it started`}; the runner recorded it as an Error and did the same for the cases after it.`
          : `Case ${caseId} timed out after ${seconds} s; the runner stopped it and went on to the next case.`
      )
    );
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (limitMs === 0) {
    expire();
  } else {
    timer = setTimeout(expire, limitMs);
  }
  const { signal } = controller;
  const id = randomUUID();
  return {
    async within<T>(run: () => Promise<T>): Promise<T> {
      const channel = caseChannelFromEnv();
      if (signal.aborted) throw signal.reason;
      if (channel && quarantinedCaseChannels.has(channel)) {
        throw stop.suiteError("Infrastructure: the shared product is quarantined after case timeout recovery could not verify a current instance.");
      }
      const timedOut = new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      resetProductClock();
      const work = caseEpoch.run({ id, signal, deadlineAt: startedAt + limitMs }, async () => {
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
        return value;
      });
      try {
        return await Promise.race([work, timedOut]);
      } catch (error) {
        if (isBootCredentialAdoptionError(error)) throw error;
        if (signal.aborted && channel) {
          let recovered = false;
          // A run-wide deadline is for recording the remaining verdicts, not for starting another boot.
          if (!runOut && (deadline === undefined || Date.now() < deadline) && channel.recoverExpired) {
            try {
              await channel.recoverExpired(id, deadline);
              resetProductClock();
              recovered = true;
            } catch (recoveryError) {
              // The product booted with credentials no case adopted: quarantine it, then end the run (exit 70).
              if (isBootCredentialAdoptionError(recoveryError)) {
                quarantinedCaseChannels.add(channel);
                throw recoveryError;
              }
              // An unverified recovery quarantines the channel below.
            }
          }
          if (!recovered) quarantinedCaseChannels.add(channel);
        }
        throw error;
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
