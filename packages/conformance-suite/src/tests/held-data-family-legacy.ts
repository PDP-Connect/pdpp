// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Runs a legacy `ConformanceCase` oracle against the held-data family and states its result as a
// typed assertion. The legacy oracle is unchanged; what moves is the subject (the family's client,
// not a TargetAdapter) and the vocabulary (a skip names the missing input, an unsupported
// declaration becomes a Core-conditioned not-applicable).

import type { HeldDataClientOptions, HeldDataFamily } from "../harness/families/held-data.ts";
import type { CaseRecords, ConformanceCase, FamilyCase } from "../harness/runner.ts";
import { makeContext, runCase } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome, CaseApplicability, Evidence } from "../report/result.ts";
import { ReferenceTargetAdapter } from "../targets/reference-adapter.ts";
import type { HeldDataVerdict } from "./held-data.ts";
import { finishHeldDataScenario } from "./held-data.ts";

export const PEER_LOG = "Peer fixture request log and client readback";

export interface LegacyBinding {
  /** Options for the family's client. */
  readonly client?: HeldDataClientOptions | undefined;
  readonly legacy: ConformanceCase;
  /** The shared scenario proves its separately named, explicitly returned record predicates. */
  readonly perRecord?: boolean;
  readonly requirements: CaseRecords;
}

const triggersOn = (requirements: CaseRecords, condition: { readonly coreLine: number }): boolean =>
  requirements.some(({ trigger }) => "coreLine" in trigger && trigger.coreLine === condition.coreLine);

export function outcomeOf(
  requirements: CaseRecords,
  assertion: string,
  result: {
    readonly outcome: string;
    readonly detail?: string;
    readonly evidence?: readonly Evidence[] | undefined;
    readonly applicability?: CaseApplicability;
    readonly heldDataEvidence?: AssertionEvidence | undefined;
  }
): AssertionOutcome {
  const detail = result.detail ?? "";
  switch (result.outcome) {
    case "pass":
      if (result.heldDataEvidence) {
        return { outcome: "pass", evidence: [result.heldDataEvidence] };
      }
      if (result.evidence?.length) {
        const [first, ...rest] = result.evidence.map(({ request, response }) => ({
          source: "Captured peer exchange",
          observation: `${request.method} ${request.url} returned HTTP ${response.status}.`,
        }));
        if (!first) {
          return { outcome: "not-verified", missingInput: `Observed evidence supporting: ${assertion}` };
        }
        return { outcome: "pass", evidence: [first, ...rest] };
      }
      return { outcome: "not-verified", missingInput: `Observed evidence supporting: ${assertion}` };
    case "fail":
      return {
        outcome: "fail",
        detail,
        evidence: [{ source: PEER_LOG, observation: detail || assertion }],
      };
    case "not-applicable": {
      // The oracle states the Core condition and the client's claim; the runner keeps it only
      // for a record whose trigger is that condition.
      const { condition } = result.applicability ?? {};
      const [first, ...rest] = result.applicability?.evidence ?? [];
      if (condition && first && !triggersOn(requirements, condition)) {
        return {
          outcome: "not-verified",
          missingInput: `A client declaration for the condition the cited requirements are conditioned on, not Core line ${condition.coreLine}: ${detail}`,
        };
      }
      return condition && first
        ? { outcome: "not-applicable", condition, evidence: [first, ...rest] }
        : { outcome: "not-verified", missingInput: `The Core condition and the client's evidence for it: ${detail}` };
    }
    default:
      return { outcome: "not-verified", missingInput: detail || "A completed observation" };
  }
}

export function legacyFamilyCase({
  client: options,
  legacy,
  perRecord,
  requirements,
}: LegacyBinding): FamilyCase<"heldData"> {
  return {
    caseId: legacy.caseId,
    family: "heldData",
    requirements,
    ...(perRecord && { verdict: "per-record" }),
    async run(family: HeldDataFamily) {
      const client = await family.openClient({
        ...options,
        caseId: legacy.caseId,
        requirementId: requirements[0].id,
        requirementIds: requirements.map(({ id }) => id),
      });
      return finishHeldDataScenario(
        () => client.fixture.close(),
        async () => {
          let heldDataEvidence: AssertionEvidence | undefined;
          let heldDataByRecord: HeldDataVerdict["heldDataByRecord"];
          const result = await runCase(
            {
              ...legacy,
              async run(context) {
                const verdict: HeldDataVerdict = await legacy.run(context);
                ({ heldDataEvidence, heldDataByRecord } = verdict);
                return verdict;
              },
            },
            { ...makeContext(new ReferenceTargetAdapter(), []), client }
          );
          if (perRecord) {
            return {
              byRecord: Object.fromEntries(
                requirements.map(({ id }) => [
                  id,
                  heldDataByRecord?.[id] ?? {
                    outcome: "not-verified",
                    missingInput: result.detail ?? "A completed observation for this record.",
                  },
                ])
              ),
            };
          }
          return outcomeOf(requirements, legacy.assertion, { ...result, heldDataEvidence });
        }
      );
    },
  };
}
