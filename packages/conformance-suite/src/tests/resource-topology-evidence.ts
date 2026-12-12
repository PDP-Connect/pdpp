// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyRunContext } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { deploymentEvidence, validTopologyEvidence } from "../requirements/applicability.ts";
import { requirementRecord } from "../requirements/records/index.ts";

export function topologyEvidence(context: FamilyRunContext | undefined, state: "separated" | "co-located") {
  if (state === "co-located" && context?.declaredColocation) {
    return deploymentEvidence(context.declaredColocation);
  }
  const topology = context?.applicability?.topology;
  return topology?.state === state ? validTopologyEvidence(topology.evidence, state) : undefined;
}

export function observedConditionAbsent(
  recordId: string,
  evidence: readonly [AssertionEvidence, ...AssertionEvidence[]]
): AssertionOutcome {
  const { trigger } = requirementRecord(recordId);
  if (trigger.kind !== "core-condition") {
    throw new Error(`${recordId} has no Core condition.`);
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence,
  };
}
