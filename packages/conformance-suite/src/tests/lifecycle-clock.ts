// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A verdict rests only on what the target answered over HTTP. A case that can reach its state only by moving the
// fixture clock (advanceTo, a fixed T0 the deployment is opened at) has no such answer: the clock the target reads
// is not one the suite may move. When the state is reachable with real elapsed time inside the run, the case waits for
// it. When the target's own lifetime is longer than that, the case is not run, and the reason names the clock state.

import type { CaseVerdict } from "../harness/runner.ts";
import { notRun } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import type { WireObject } from "./lifecycle-case.ts";
import { matches, time } from "./lifecycle-case.ts";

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
