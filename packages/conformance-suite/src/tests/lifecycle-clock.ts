// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A verdict rests only on what the target answered over HTTP. A case that can reach its state only by moving the
// fixture clock (advanceTo, a fixed T0 the deployment is opened at) has no such answer: the clock the target reads
// is not one the suite may move. When the state is reachable with real elapsed time inside the run, the case waits for
// it. When the target's own lifetime is longer than that, the case is not run, and the reason names the clock state.

import { stop } from "../harness/case-stop.ts";
import type { LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { notRun } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import type { WireObject } from "./lifecycle-case.ts";
import type { LifecycleClock } from "./lifecycle-case.ts";
import { matches, time } from "./lifecycle-case.ts";

export { lifecycleClock } from "./lifecycle-case.ts";
export type { LifecycleClock } from "./lifecycle-case.ts";
import { endedWithinRequest, longestCaseWaitMs } from "./lifecycle-real-expiry.ts";

/** Not run: the case needs the target's clock to be at a state real elapsed time does not reach in this run. */
export function clockStateNeeded(state: string): CaseVerdict {
  return notRun(
    reason.control(
      "clock",
      `The case needs the target's own clock to reach: ${state}. The suite may not move the target's clock, and the target's own lifetime is longer than a run can wait.`
    )
  );
}

/**
 * A grant the owner just ended answers with the product's own ended_at: a time that is not after the assessed_at of the
 * same answer. No fixture time stands in for the ending, so the answer is judged against itself.
 */
export function endedByAssessment(answer: WireObject, readState: string, heldData: "permitted" | "erase"): boolean {
  const endedAt = time(answer.ended_at);
  return (
    Number.isFinite(endedAt) && endedAt <= time(answer.assessed_at) && matches(answer, readState, heldData, endedAt)
  );
}

/**
 * Advance to `at`. On the real clock this is a wait, and a wait longer than the run allows (the one for a lifetime
 * the product cannot be set shorter than, capped by PDPP_CONFORMANCE_MAX_REAL_WAIT_SECONDS) ends the case Not run
 * naming the wait; nothing is shortened or skipped.
 */
export async function advance(fixture: LifecycleFixture, clock: LifecycleClock, at: number): Promise<void> {
  const wait = at - Date.now();
  if (clock.real && wait > longestCaseWaitMs()) {
    throw stop.input(
      "real-wait",
      `The case needs the product's own clock to reach an instant ${Math.round(wait / 1000)} s ahead, longer than the ${Math.round(longestCaseWaitMs() / 1000)} s this run waits (raise PDPP_CONFORMANCE_MAX_REAL_WAIT_SECONDS to wait it out).`
    );
  }
  await fixture.advanceTo(at);
}

/**
 * Now, as the product's clock reads it. A run that moves the product's clock keeps the distance in `fixture.now`; the
 * suite's own clock is behind by that distance, so a window made from it does not hold the times the product records.
 */
export const productNow = (fixture: Pick<LifecycleFixture, "now">): number => fixture.now?.() ?? Date.now();

/** The moments an owner request was sent and answered: the product's recorded ending of the grant it ended lies between them. */
export interface EndWindow {
  readonly sentAt: number;
  readonly receivedAt: number;
}

/**
 * The answer shows the grant ended in the given state. On a virtual clock the ending is the exact fixture time `at`.
 * On the real clock the ending is the product's own time, and it must lie inside the window of the request that ended
 * the grant, within the clock difference the suite allows.
 */
export function endedAtClock(
  clock: LifecycleClock,
  answer: WireObject,
  readState: string,
  heldData: "permitted" | "erase",
  at: number,
  window: EndWindow
): boolean {
  return clock.real
    ? endedWithinRequest(answer, readState, heldData, window.sentAt, window.receivedAt)
    : matches(answer, readState, heldData, at);
}
