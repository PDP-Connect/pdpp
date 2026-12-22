// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyRunContext } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { validTopologyEvidence } from "../requirements/applicability.ts";
import { requirementRecord } from "../requirements/records/index.ts";

export function topologyEvidence(context: FamilyRunContext | undefined, state: "separated" | "co-located") {
  const topology = context?.applicability?.topology;
  return topology?.state === state ? validTopologyEvidence(topology.evidence, state) : undefined;
}

/**
 * The suite's own reading that one process holds both the authorization server's and the resource server's listener, and
 * that the resource server names no other authorization server. That is a co-located deployment, so a duty Core states
 * "in a separated deployment" does not bind it. It does not show how the process resolves a token: a duty about a cached
 * introspection result needs the connect trace (measuredCoLocation). A manifest or metadata document is not enough here.
 */
export function oneProcessEvidence(context: FamilyRunContext | undefined) {
  const topology = context?.applicability?.topology;
  return topology?.state === "co-located"
    ? validTopologyEvidence(topology.evidence.filter(({ kind }) => kind === "observed-process"), "co-located")
    : undefined;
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
