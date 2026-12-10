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
const LONGEST_REAL_WAIT_SECONDS = 600;

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Wait until the wall clock reaches `untilMs`. */
export async function sleepUntil(untilMs: number): Promise<void> {
  const remaining = untilMs - Date.now();
  if (remaining > 0) {
    await sleep(remaining);
  }
}

/** A lifetime short enough to wait out and long enough to read inside it with the margin kept. */
export const usableLifetime = (seconds: number | undefined): seconds is number =>
  seconds !== undefined &&
  Number.isFinite(seconds) &&
  seconds * 1000 >= 2 * MARGIN_MS &&
  seconds <= LONGEST_REAL_WAIT_SECONDS;

export function missingLifetime(name: keyof DeploymentLifetimes, why: string) {
  return notRun(reason.input(`lifetimes.${name}`, `needs settable lifetime ${name}: ${why}`));
}
