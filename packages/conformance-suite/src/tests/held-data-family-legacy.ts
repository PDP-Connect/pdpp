// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Runs a legacy `ConformanceCase` oracle against the held-data family and states its result as a
// typed assertion. The legacy oracle is unchanged; what moves is the subject (the family's client,
// not a TargetAdapter) and the vocabulary (a skip names the missing input, an unsupported
// declaration becomes a Core-conditioned not-applicable).

import type { HeldDataClientOptions, HeldDataFamily } from "../harness/families/held-data.ts";
import type { ConformanceCase, FamilyCase } from "../harness/runner.ts";
import { makeContext, runCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { ReferenceTargetAdapter } from "../targets/reference-adapter.ts";

export const PEER_LOG = "Peer fixture request log and client readback";

export interface LegacyBinding {
  /** Options for the family's client. */
  readonly client?: HeldDataClientOptions | undefined;
  readonly legacy: ConformanceCase;
  readonly requirement: RequirementRecord;
}

function outcomeOf(
  requirement: RequirementRecord,
  assertion: string,
  result: { readonly outcome: string; readonly detail?: string }
): AssertionOutcome {
  const detail = result.detail ?? "";
  switch (result.outcome) {
    case "pass":
      return { outcome: "pass", evidence: [{ source: PEER_LOG, observation: assertion }] };
    case "fail":
      return {
        outcome: "fail",
        detail,
        evidence: [{ source: PEER_LOG, observation: detail || assertion }],
      };
    case "unsupported":
      return requirement.trigger.kind === "unconditional"
        ? { outcome: "not-verified", missingInput: `Declaration that this requirement applies: ${detail}` }
        : {
            outcome: "not-applicable",
            condition: { coreLine: requirement.trigger.coreLine, condition: requirement.trigger.condition },
            evidence: [{ source: "Client declaration", observation: detail }],
          };
    default:
      return { outcome: "not-verified", missingInput: detail || "A completed observation" };
  }
}

export function legacyFamilyCase({ client: options, legacy, requirement }: LegacyBinding): FamilyCase<"heldData"> {
  return {
    caseId: legacy.caseId,
    family: "heldData",
    requirement,
    async run(family: HeldDataFamily) {
      const client = await family.openClient({ ...options, caseId: legacy.caseId, requirementId: requirement.id });
      try {
        const result = await runCase(legacy, { ...makeContext(new ReferenceTargetAdapter(), []), client });
        return outcomeOf(requirement, legacy.assertion, result);
      } finally {
        await client.fixture.close();
      }
    },
  };
}
