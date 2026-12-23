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
import type { CaseRecords, CaseVerdict, ConformanceCase, FamilyCase } from "../harness/runner.ts";
import { makeContext, runCase } from "../harness/runner.ts";
import type {
  AssertionEvidence,
  AssertionOutcome,
  CaseApplicability,
  CaseVerdictForRecord,
  Evidence,
  TypedCaseVerdict,
} from "../report/result.ts";
import { observationProvenance } from "../report/result.ts";
import { describeTestedExample, recordedExample, sampledPass } from "../report/tested-example.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { clauseById } from "../requirements/matrix.ts";
import { SelfTestAdapter } from "../targets/self-test-adapter.ts";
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
  /** Additional duties judged only when the case gives a specifically attributed result. */
  readonly separatelyObserved?: readonly string[];
  /**
   * A pass whose evidence carries this readback source observed only a hosted service's part of the duty. It stands
   * only for a record whose split between the service and its application the target declares for this case.
   */
  readonly servicePartSource?: string;
}

/** Without a declared split, a service-part pass leaves the application's part unobserved. */
function servicePartOnly(source: string): NonNullable<FamilyCase<"heldData">["scopePass"]> {
  return (record, verdict, sharedPart) => {
    if (sharedPart || !verdict.evidence.some((item) => item.source === source)) {
      return verdict;
    }
    return {
      outcome: "not-run",
      ...observationProvenance(verdict),
      reason: reason.input(
        INPUT.capability("hosted-client-duties"),
        `The split of ${record.id} between this pass-through service and the application it hands data to, declared in the target's hostedClientDuties: the case observed only the service's part, and the application's part is unobserved.`
      ),
    };
  };
}

const triggersOn = (requirements: CaseRecords, condition: { readonly coreLine: number }): boolean =>
  requirements.some(({ trigger }) => "coreLine" in trigger && trigger.coreLine === condition.coreLine);

/** A typed case verdict as a family outcome: the reason stays; a Warning has no family form and asks for the completed observation. */
function typedOutcome(result: TypedCaseVerdict, observed: readonly AssertionEvidence[]): AssertionOutcome {
  switch (result.outcome) {
    case "not-run":
      return "violation" in result
        ? { outcome: result.outcome, reason: result.reason, violation: result.violation }
        : { outcome: result.outcome, reason: result.reason };
    case "error":
      return { outcome: result.outcome, reason: result.reason };
    case "inconclusive":
      return { outcome: result.outcome, reason: result.reason, ...(observed.length ? { evidence: observed } : {}) };
    case "warning":
      return { outcome: "not-run", reason: reason.fixture("completed-observation", "A completed observation") };
    default:
      return { outcome: "error", reason: reason.suiteError("The suite returned an unknown typed outcome.") };
  }
}

export function outcomeOf(
  requirements: CaseRecords,
  assertion: string,
  result:
    | TypedCaseVerdict
    | {
        readonly outcome: string;
        readonly detail?: string;
        readonly evidence?: readonly Evidence[] | undefined;
        readonly applicability?: CaseApplicability;
      },
  observed: readonly AssertionEvidence[] = []
): AssertionOutcome {
  if ("reason" in result) {
    return typedOutcome(result, observed);
  }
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
        : { outcome: "error", reason: reason.suiteError(`Observed evidence supporting: ${assertion}`) };
    case "fail":
      return {
        outcome: "fail",
        detail: `The observed behavior failed this check. ${assertion}`,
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
          outcome: "not-run",
          reason: reason.input(
            INPUT.capability("core-condition-evidence"),
            `A client declaration for the condition the cited requirements are conditioned on, not Core line ${condition.coreLine}: ${detail}`
          ),
        };
      }
      return condition && firstClaim
        ? { outcome: "not-applicable", condition, evidence: [firstClaim, ...otherClaims] }
        : {
            outcome: "not-run",
            reason: reason.input(
              INPUT.capability("core-condition-evidence"),
              `The Core condition and the client's evidence for it: ${detail}`
            ),
          };
    }
    default:
      return {
        outcome: "not-run",
        reason: reason.fixture("completed-observation", detail || "A completed observation"),
      };
  }
}

function observeCaseRecord(
  record: CaseRecords[number],
  assertion: string,
  input: CaseVerdictForRecord,
  observed: readonly AssertionEvidence[],
): AssertionOutcome {
  if (input.reason && ["not-run", "inconclusive", "error", "warning"].includes(input.outcome)) {
    // runCase's private per-record serializer retained this suite-owned typed reason.
    return outcomeOf([record], assertion, input as TypedCaseVerdict, observed);
  }
  // Omit an absent reason member: outcomeOf discriminates on the presence of the key.
  const { reason: _reason, ...decided } = input;
  return outcomeOf([record], assertion, decided, observed);
}

export function legacyFamilyCase({
  client: options,
  legacy,
  matrixScope,
  requirements,
  separatelyObserved,
  servicePartSource,
}: LegacyBinding): FamilyCase<"heldData"> {
  return {
    caseId: legacy.caseId,
    family: "heldData",
    requirements,
    // One scripted scenario states its whole oracle together, so the one verdict it returns
    // judges every record the binding cites. `CASE_JUDGEMENTS` records the same claim per case.
    verdict: separatelyObserved ? "per-record" as const : "every-record" as const,
    ...(servicePartSource && { scopePass: servicePartOnly(servicePartSource) }),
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
          outcome: "error",
          ...observationProvenance(verdict),
          reason: reason.suiteError(tested ? `${missing} Tested on: ${tested}` : missing),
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
          let observedOutcome: CaseVerdict | undefined;
          const recordingCase: ConformanceCase = {
            ...legacy,
            async run(context) {
              const verdict = await legacy.run(context);
              observedOutcome = verdict;
              return verdict;
            },
          };
          const { result, observations: local } = await captureClientLocalReadbacks(() =>
            captureHeldDataReadbacks(() =>
              captureClientSessions(async () => {
                registerCapturedClientSession(() => client.fixture.requestLog().slice(start));
                return await runCase(recordingCase, { ...makeContext(new SelfTestAdapter(), []), client });
              })
            )
          );
          const { result: captured, evidence: readbacks } = result;
          const exchanges = capturedExchangeEvidence(captured.sessions);
          const wire = exchanges.map(({ response }) => ({
            source: "Captured peer exchange",
            observation: `The peer fixture recorded HTTP ${response.status}.`,
          }));
          if (separatelyObserved) {
            const { byRecord } = captured.result;
            const overall = observedOutcome && "reason" in observedOutcome ? observedOutcome : captured.result;
            return {
              byRecord: Object.fromEntries(requirements.map((record) => {
                const row = client.heldDataPassThrough ? byRecord?.[record.id] : undefined;
                const unobserved = (): AssertionOutcome => ({
                  outcome: "not-run",
                  reason: reason.fixture("separate-reporting-observation", "A separate attributed instruction-report exchange for this duty."),
                });
                const outcome = row
                  ? observeCaseRecord(record, legacy.assertion, row, [...readbacks, ...wire])
                  : separatelyObserved.includes(record.id)
                    ? unobserved()
                    : outcomeOf([record], legacy.assertion, overall, [...readbacks, ...wire]);
                return [record.id, { ...outcome, ...observationProvenance(captured.result.observation) }];
              })),
            };
          }
          const verdict = {
            ...outcomeOf(
              requirements,
              legacy.assertion,
              observedOutcome && "reason" in observedOutcome ? observedOutcome : captured.result,
              [...readbacks, ...wire]
            ),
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
