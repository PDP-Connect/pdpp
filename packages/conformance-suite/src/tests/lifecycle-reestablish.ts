// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's recovery after a detected restore (Core 1823, 1827).
//
// A server that finds its restored history may be missing a terminal event answers every issuance, refresh and
// lifecycle write with a coded 503 until the owner re-establishes it (Core 1825). A restore case therefore cannot
// reach its post-restore steps by itself. The target declares the owner's recovery as the optional fixture member
// `reestablishAfterRestore`. This file only arranges that step. The case chooses each grant's disposition, and every
// verdict still rests on what the product answers after the recovery. A coded 503 seen before it is kept as evidence
// and decides nothing: it is neither a refusal nor a pass.

import type { LifecycleDisposition, LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { notRun } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { object } from "./lifecycle-case.ts";

export const REESTABLISH_MEMBER = "reestablishAfterRestore";

/**
 * The target's declared owner recovery after a restore. `dispositions` names the grants the case knows; `otherwise`
 * is the disposition for any other grant the restore left active. The owner's answer says only whether the history
 * is current again; the case reads everything else from the product's own routes.
 */
export interface ReestablishMember {
  readonly reestablishAfterRestore?: (
    dispositions: Readonly<Record<string, LifecycleDisposition>>,
    otherwise: LifecycleDisposition
  ) => Promise<{ readonly acknowledged: boolean; readonly status: number }>;
}

/** The answer that says the history is not yet known to be current: 503 `temporarily_unavailable`. */
export const codedFailClosed = (status: number, body: unknown): boolean =>
  status === 503 && object(body).error === "temporarily_unavailable";

const MISSING_MEMBER =
  "The restored server answered 503 temporarily_unavailable and the target declares no owner re-establishment of the restored history, so the post-restore behavior was not observed.";

/**
 * Re-establish the restored history through the target's declared owner recovery. Returns the verdict that stops the
 * case when the recovery is not declared or not acknowledged, and undefined when the history is current again. The
 * stop is Not run, never a failure; `seen` carries the exchanges observed before it, as evidence only.
 */
export async function reestablishRestoredHistory(
  fixture: LifecycleFixture,
  grantIds: readonly string[],
  seen: readonly Evidence[] = []
): Promise<CaseVerdict | undefined> {
  const { reestablishAfterRestore } = fixture as LifecycleFixture & ReestablishMember;
  if (!reestablishAfterRestore) {
    return notRun(reason.control(`lifecycleDeployment.open.${REESTABLISH_MEMBER}`, MISSING_MEMBER), seen);
  }
  const answer = await reestablishAfterRestore(Object.fromEntries(grantIds.map((id) => [id, "keep"] as const)), "keep");
  return answer.acknowledged
    ? undefined
    : notRun(
        reason.fixture(
          "reestablished-history",
          `The owner's re-establishment of the restored history was not acknowledged (HTTP ${answer.status}).`
        ),
        seen
      );
}
