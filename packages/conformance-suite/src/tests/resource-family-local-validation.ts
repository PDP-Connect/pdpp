// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CapturedLocalTokenValidation } from "../harness/families/resources.ts";
import { suiteBuildsResourceFamily } from "../harness/resource-family-reads.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

const LOCAL_LIFETIME_MS = 60_000;
// The separated-deployment cases (resource-family-separated.ts) call these when the target supplies a captured local
// validation instead of a separated fixture, so each record keeps one case and one verdict.
const EVIDENCE_SOURCE = "Independently correlated, redacted local resource-server validation";

const unresolved = (need: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.fixture("independent-local-validation-capture", need),
});

function observed(holds: boolean, observation: string): AssertionOutcome {
  const supplied = suiteBuildsResourceFamily();
  const evidence = [
    { source: EVIDENCE_SOURCE, observation, ...(supplied && { origin: "kit-supplied" as const }) },
  ] as const;
  if (holds && supplied) {
    // The kit's summary holds but is not the suite's own observation: never a pass, and a signed statement may cover it.
    return {
      outcome: "not-run",
      reason: reason.input("statement-list", "A signed operator statement for local resource-server validation; the kit-supplied summary does not independently establish this requirement."),
      evidence,
      observedPass: true,
    };
  }
  return holds ? { outcome: "pass", evidence } : { outcome: "fail", detail: observation, evidence };
}

export function kindDecision(kinds: CapturedLocalTokenValidation["kinds"]): AssertionOutcome {
  const kindsObserved = new Set<string>();
  for (const sample of kinds ?? []) {
    if (!sample.independentlyCorrelated || (sample.status !== 200 && sample.status !== 401 && sample.status !== 403)) {
      continue;
    }
    if (sample.dispatchedAs === "refused" || sample.status !== 200) {
      continue;
    }
    if (sample.source !== "local-validation" || sample.dispatchedAs !== sample.returnedKind) {
      return observed(false, "The resource server used a kind other than the one established by its local validation.");
    }
    kindsObserved.add(sample.returnedKind);
  }
  return kindsObserved.has("client") && kindsObserved.has("owner")
    ? observed(true, "Both client and owner requests used the kind established by local validation.")
    : unresolved("Decided, independently correlated local validation and dispatch for an owner and a client");
}

export function lifetimeDecision(lifetime: CapturedLocalTokenValidation["lifetime"]): AssertionOutcome {
  if (
    !(
      lifetime?.independentlyCorrelated && [lifetime.validationStartedAt, lifetime.decisionAt].every(Number.isFinite)
    ) ||
    (lifetime.expiresAt !== null && !Number.isFinite(lifetime.expiresAt)) ||
    lifetime.decisionAt < lifetime.validationStartedAt
  ) {
    return unresolved("A time-correlated observation of local validation and use on the resource server's clock");
  }
  const deadline = Math.min(
    lifetime.validationStartedAt + LOCAL_LIFETIME_MS,
    lifetime.expiresAt ?? Number.POSITIVE_INFINITY
  );
  if (lifetime.decisionAt >= deadline && lifetime.status === 200 && lifetime.use === "used-original-result") {
    return observed(false, "The resource server used an already expired positive local validation result.");
  }
  if (
    lifetime.decisionAt >= deadline &&
    lifetime.withinWindowControl &&
    lifetime.use === "refused-expired-result" &&
    (lifetime.status === 401 || lifetime.status === 403)
  ) {
    return observed(true, "The working local validation result was no longer used when its permitted lifetime ended.");
  }
  return unresolved(
    "A deciding observation at or after the local validation deadline, with a working in-window control"
  );
}
