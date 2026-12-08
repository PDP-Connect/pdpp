// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Runs a legacy `ConformanceCase` oracle against the held-data family and states its result as a
// typed assertion. The legacy oracle is unchanged; what moves is the subject (the family's client,
// not a TargetAdapter) and the vocabulary (a skip names the missing input, an unsupported
// declaration becomes a Core-conditioned not-applicable).

import {
  captureClientLocalReadbacks,
  captureClientSessions,
  registerCapturedClientSession,
} from "../harness/client-adapter.ts";
import type { HeldDataClientOptions, HeldDataFamily } from "../harness/families/held-data.ts";
import type { CaseRecords, ConformanceCase, FamilyCase } from "../harness/runner.ts";
import { makeContext, runCase } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome, CaseApplicability, Evidence } from "../report/result.ts";
import { observationProvenance } from "../report/result.ts";
import { describeTestedExample, recordedExample, sampledPass } from "../report/tested-example.ts";
import { clauseById } from "../requirements/matrix.ts";
import { ReferenceTargetAdapter } from "../targets/reference-adapter.ts";
import { capturedExchangeEvidence } from "./client-observation.ts";
import { captureHeldDataReadbacks, finishHeldDataScenario } from "./held-data.ts";

export const PEER_LOG = "Peer fixture request log and client readback";

export interface LegacyBinding {
  /** Options for the family's client. */
  readonly client?: HeldDataClientOptions | undefined;
  readonly legacy: ConformanceCase;
  /** Apply the limits on the linked matrix rows to the assessment verdict. */
  readonly matrixScope?: true;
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
  },
  observed: readonly AssertionEvidence[] = []
): AssertionOutcome {
  const detail = result.detail ?? "";
  // Use only status from legacy exchanges, not request URLs or peer text.
  const exchanges = (result.evidence ?? [])
    .filter(({ response }) => Number.isInteger(response.status) && response.status >= 100 && response.status < 600)
    .map(({ response }) => ({
      source: "Captured peer exchange",
      observation: `The case captured HTTP ${response.status}.`,
    }));
  const [first, ...rest] = [...observed, ...exchanges];
  switch (result.outcome) {
    case "pass":
      return first
        ? { outcome: "pass", evidence: [first, ...rest] }
        : { outcome: "not-verified", missingInput: `Observed evidence supporting: ${assertion}` };
    case "fail":
      return {
        outcome: "fail",
        detail: `The observed behavior failed this assertion: ${assertion}`,
        evidence: first
          ? [first, ...rest]
          : [{ source: "Suite legacy oracle", observation: "The oracle recorded a failed assertion." }],
      };
    case "not-applicable": {
      // The oracle states the Core condition and the client's claim; the runner keeps it only
      // for a record whose trigger is that condition.
      const { condition } = result.applicability ?? {};
      const [firstClaim, ...otherClaims] = result.applicability?.evidence ?? [];
      if (condition && firstClaim && !triggersOn(requirements, condition)) {
        return {
          outcome: "not-verified",
          missingInput: `A client declaration for the condition the cited requirements are conditioned on, not Core line ${condition.coreLine}: ${detail}`,
        };
      }
      return condition && firstClaim
        ? { outcome: "not-applicable", condition, evidence: [firstClaim, ...otherClaims] }
        : { outcome: "not-verified", missingInput: `The Core condition and the client's evidence for it: ${detail}` };
    }
    default:
      return { outcome: "not-verified", missingInput: detail || "A completed observation" };
  }
}

export function legacyFamilyCase({
  client: options,
  legacy,
  matrixScope,
  requirements,
}: LegacyBinding): FamilyCase<"heldData"> {
  return {
    caseId: legacy.caseId,
    family: "heldData",
    requirements,
    // One scripted scenario states its whole oracle together, so the one verdict it returns
    // judges every record the binding cites. `CASE_JUDGEMENTS` records the same claim per case.
    verdict: "every-record" as const,
    ...(matrixScope && {
      scopePass(record, verdict, sharedPart) {
        const clause = clauseById(record.id);
        const scope = clause?.caseIds.includes(legacy.caseId) ? clause.partial?.[record.role] : undefined;
        if (!scope) {
          return { outcome: "pass", evidence: verdict.evidence, ...observationProvenance(verdict) };
        }
        const sample = scope.scope === "sample" || (scope.scope === "distinct" && sharedPart);
        if (sample && verdict.testedOn?.length) {
          return verdict;
        }
        const tested =
          verdict.testedOn?.map(describeTestedExample).join("; ") ??
          (scope.scope === "distinct" ? `${legacy.caseId} · ${legacy.assertion}` : undefined);
        const missing = sample ? "A recorded exchange from the tested example." : scope.reason;
        return {
          outcome: "not-verified",
          cause: "suite",
          ...observationProvenance(verdict),
          missingInput: tested ? `${missing} Tested on: ${tested}` : missing,
        };
      },
    }),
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
          const start = client.fixture.requestLog().length;
          const { result, observations: local } = await captureClientLocalReadbacks(() =>
            captureHeldDataReadbacks(() =>
              captureClientSessions(async () => {
                registerCapturedClientSession(() => client.fixture.requestLog().slice(start));
                return await runCase(legacy, { ...makeContext(new ReferenceTargetAdapter(), []), client });
              })
            )
          );
          const { result: captured, evidence: readbacks } = result;
          const exchanges = capturedExchangeEvidence(captured.sessions);
          const wire = exchanges.map(({ response }) => ({
            source: "Captured peer exchange",
            observation: `The peer fixture recorded HTTP ${response.status}.`,
          }));
          const verdict = {
            ...outcomeOf(requirements, legacy.assertion, captured.result, [...readbacks, ...wire]),
            ...observationProvenance(captured.result.observation),
          };
          if (verdict.outcome !== "pass" && verdict.outcome !== "fail") {
            return verdict;
          }
          const example =
            matrixScope && verdict.outcome === "pass"
              ? recordedExample({ ...captured.result, evidence: captured.result.evidence ?? exchanges })
              : undefined;
          return {
            ...verdict,
            ...(example && sampledPass([example])),
            evidence: [
              verdict.evidence[0],
              ...verdict.evidence.slice(1),
              ...local.map((observation) => ({ source: "Synthetic local grant readback", observation })),
            ],
          };
        }
      );
    },
  };
}
