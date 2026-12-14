// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that cross a product lifetime wait in real time. They never move a clock: the deployment was started with a
// short lifetime (a `lifetimes` member of its fixture), the case issues, waits past it and judges answers read after.

import type { DeploymentLifetimes } from "../harness/lifecycle-deployment.ts";
import { notRun } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";

/** Every read judged "before" ends this long before the earliest expiry, and every read judged "after" starts this long past the latest. */
export const MARGIN_MS = 2000;
const DEFAULT_LONGEST_REAL_WAIT_SECONDS = 600;

/**
 * The longest lifetime a case waits out in real time. The default is 600 s. A run raises it with
 * PDPP_CONFORMANCE_MAX_REAL_WAIT_SECONDS (a positive number of seconds) for the few cases that must wait the server's
 * full lifetime; a value that is not a positive finite number keeps the default.
 */
export function longestRealWaitSeconds(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raised = Number(env.PDPP_CONFORMANCE_MAX_REAL_WAIT_SECONDS);
  return Number.isFinite(raised) && raised > 0
    ? Math.max(DEFAULT_LONGEST_REAL_WAIT_SECONDS, raised)
    : DEFAULT_LONGEST_REAL_WAIT_SECONDS;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Wait until the wall clock reaches `untilMs`. */
export async function sleepUntil(untilMs: number): Promise<void> {
  const remaining = untilMs - Date.now();
  if (remaining > 0) {
    await sleep(remaining);
  }
}

/** A lifetime short enough to wait out and long enough to read inside it with the margin kept. */
export const usableLifetime = (
  seconds: number | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env
): seconds is number =>
  seconds !== undefined &&
  Number.isFinite(seconds) &&
  seconds * 1000 >= 2 * MARGIN_MS &&
  seconds <= longestRealWaitSeconds(env);

export function missingLifetime(name: keyof DeploymentLifetimes, why: string) {
  return notRun(reason.input(`lifetimes.${name}`, `needs settable lifetime ${name}: ${why}`));
}
