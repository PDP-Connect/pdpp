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

import { AsyncLocalStorage } from "node:async_hooks";
import { stop } from "./stop.ts";

/**
 * About three times the slowest honest case of a complete full run (132 s, pairwf-12112352), so a slow case is never
 * cut off and a hang costs at most this long.
 */
export const CASE_TIME_LIMIT_MS = 400_000;

const caseSignals = new AsyncLocalStorage<AbortSignal>();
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
  return caseSignals.getStore();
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

/** Start one case's clock. `declaredMs` is a case's own longer limit (FamilyCase.timeLimitMs); absent, the generic one. */
export function startCaseTimeLimit(caseId: string, declaredMs?: number): CaseTimeLimit {
  const limitMs = declaredMs ?? caseTimeLimitMs();
  const controller = new AbortController();
  const seconds = Math.round(limitMs / 100) / 10;
  const timer = setTimeout(() => {
    timedOutCount += 1;
    controller.abort(
      stop.suiteError(
        `Case ${caseId} timed out after ${seconds} s; the runner stopped it and went on to the next case.`
      )
    );
  }, limitMs);
  const { signal } = controller;
  return {
    within<T>(run: () => Promise<T>): Promise<T> {
      if (signal.aborted) {
        return Promise.reject(signal.reason);
      }
      const timedOut = new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      return Promise.race([caseSignals.run(signal, run), timedOut]);
    },
    end() {
      clearTimeout(timer);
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
