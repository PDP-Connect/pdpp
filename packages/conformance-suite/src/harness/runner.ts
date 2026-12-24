// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The case runner: how a conformance case declares itself and how outcomes are
// produced.
//
// A case is a value, not a function call with side effects, so the suite can
// enumerate what it WOULD run without running it. That is what makes the
// undecided denominator honest: `listCases()` answers "which requirements
// does this suite version cover" without a target present.
//
// Outcome discipline is enforced here rather than trusted to each case:
//   - a case that throws is `not-verified` (a harness error, the suite's to fix), never a
//     silent pass and never a verdict on the target
//   - a case whose `appliesWhen` predicate is false is `not-verified`, and the
//     body never runs, so it cannot accidentally report success
//   - a case that cannot arrange its precondition is `not-verified`, naming the input

import { guardedFamilySource } from "./declaration-snapshot-revisions.ts";
import type {
  AssertionOutcome,
  AssertionPlanItem,
  AssertionResult,
  CaseApplicability,
  CaseObservation,
  CaseResult,
  CaseScope,
  CaseVerdictForRecord,
  Evidence,
  TypedCaseVerdict,
} from "../report/result.ts";
import { assertCaseScope } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, isUndecidedOutcome, ownerOf, parseReasonCode, reason } from "../report/verdict.ts";
import type { ApplicabilityDecision, TopologyCondition } from "../requirements/applicability.ts";
import { topologyDecision } from "../requirements/applicability.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { declarationFor } from "../requirements/declared-outcomes.ts";
import type { SeededStream, TargetAdapter } from "./adapter.ts";
import { redactCredentials } from "./adapter.ts";
import { attributeProductAnswer } from "./answer-attribution.ts";
import {
  familyResultWithExchanges,
  installExchangeRecorder,
  outsideCaseLog,
  replayExchanges,
  withExchangeLog,
  withRecordedExchanges,
} from "./case-exchanges.ts";
import type { StopOutcome } from "./case-stop.ts";
import { CaseStop, isBootCredentialAdoptionError, isStop, stop, stopEvidence, stopOutcomeOf } from "./case-stop.ts";
import type { CaseTimeLimit } from "./case-time-limit.ts";
import { startCaseTimeLimit } from "./case-time-limit.ts";
import type { ClientUnderTest } from "./client-adapter.ts";
import { controlCallsOf, withControlCallLog } from "./control-calls.ts";
import { CORE_QUERY_BASE, CORE_QUERY_ROUTES, RESOURCE_METADATA_PATH } from "./evidence-routes.ts";
import type { ResourcesFamily } from "./families/resources.ts";
import type { FamilyAdapters } from "./family.ts";
import { withEvidenceRoutes } from "./http.ts";
import { ObservedConformanceFailure } from "./observed-conformance-failure.ts";
import { ProductAnswer } from "./product-answer.ts";
import { publishedFailure } from "./published-failure.ts";
import { missingPrerequisite } from "./stop.ts";
import { withSingleAssertionRecorder } from "./verdict-policy.ts";

/** Independent target evidence available to a family oracle, when supplied by the adapter. */
export type FamilyRunContext = Pick<TargetAdapter, "applicability" | "controls" | "declarations" | "disposableTarget" | "lifecycleDeployment">;

/** The records a family case asserts: at least one, each taken from the inventory. */
export type CaseRecords = readonly [RequirementRecord, ...RequirementRecord[]];

/**
 * Family cases use the typed assertion path. Legacy ConformanceCase keeps its v2 verdict.
 * One case can observe several Core sentences; each cited record gets the case's outcome.
 */
export interface FamilyCase<Kind extends keyof FamilyAdapters> {
  readonly caseId: string;
  /** This case can stop, restart, or leave the shared product unable to serve later observations. */
  readonly disruptive?: true;
  /**
   * A time limit for a case whose honest wait is longer than the runner's generic one (case-time-limit.ts), with the
   * reason in the case. Absent: the generic limit.
   */
  readonly timeLimitMs?: number;
  readonly family: Kind;
  /**
   * The case waits for a grant to end in real time, so the target's own clock must run: a stand-in whose clock is held at
   * one instant never reaches the ending. The runner tells the target before the case begins.
   */
  readonly realTime?: true;
  /**
   * The case reads a client that authenticates at the token endpoint with a secret; every other token case reads a public
   * client. The runner tells the target before the case begins so a target that registers clients can register the one
   * the case needs.
   */
  readonly confidentialClient?: true;
  /**
   * The case judges a failure that depends on a declaration accepted privately for the owner (Core 2543), so it needs a target
   * whose acceptance of the fixture source's declaration is the owner's own, not public. A target that registers its own
   * acceptance is read for it (`declarationAcceptance`); a target that can choose it is told here.
   */
  readonly ownerAcceptsDeclaration?: true;
  /** This case reads previously captured evidence; never open or arrange a target for it. */
  readonly receiptOnly?: true;
  /** This case may read a selection fixture only from its matched disposable target. */
  readonly usesDisposableSelectionFixture?: true;
  /**
   * Records in `unjudged` that stay Not run until the TARGET exposes an input the suite cannot supply itself (a
   * fixture, a trace, a second subject), each with the typed need that says what to supply. A record only in
   * `unjudged` is one this suite could still observe and has not: that is a suite error.
   */
  readonly recordNeeds?: Readonly<Record<string, Reason<NeedCode>>>;
  /**
   * Records in `recordNeeds` whose need is the implementer's statement (`input:statement-list`) and whose case
   * observed and passed the part it can see. That pass is kept as measured, marked `observedPass`, so a statement
   * covers only the part no exchange shows. A failure still stands as the failure it was.
   */
  readonly statementResidue?: readonly string[];
  readonly requirements: CaseRecords;
  run: (
    family: FamilyAdapters[Kind],
    context?: FamilyRunContext,
    disposableSelectionFixture?: TargetAdapter["selectionFixture"]
  ) => Promise<AssertionOutcome | PerRecordOutcomes>;
  /** Bound the credit a successful oracle earns for an individual record. */
  readonly scopePass?: (
    record: RequirementRecord,
    outcome: Extract<AssertionOutcome, { outcome: "pass" }>,
    sharedPart: boolean
  ) => AssertionOutcome;
  /** Cited records the case's verdict does not judge, each with what the case leaves unobserved. */
  readonly unjudged?: Readonly<Record<string, string>>;
  /**
   * A case that cites several records says how its verdict reaches them. `every-record` declares
   * that one verdict judges each cited record, except those named in `unjudged`, which stay undecided
   * with the reason the case does not observe them. `per-record` declares that the case
   * returns `byRecord`, one outcome for each record it observes. A multi-record case that does
   * neither is a suite error.
   */
  readonly verdict?: "every-record" | "per-record";
}

/** A case's outcome for each record it cites, keyed by record id. A cited record left out was not observed. */
export interface PerRecordOutcomes {
  readonly byRecord: Readonly<Record<string, AssertionOutcome>>;
}

const isPerRecord = (outcome: AssertionOutcome | PerRecordOutcomes): outcome is PerRecordOutcomes =>
  "byRecord" in outcome;

/** The identifier of the assertion a case makes about one record. A single-record case keeps its own. */
export function assertionId(
  testCase: Pick<FamilyCase<keyof FamilyAdapters>, "caseId" | "requirements">,
  record: RequirementRecord
) {
  return testCase.requirements.length === 1 ? testCase.caseId : `${testCase.caseId}@${record.id}`;
}

/** One planned assertion per cited record, in citation order. */
export function familyPlanItems(
  testCase: Pick<FamilyCase<keyof FamilyAdapters>, "caseId" | "requirements">
): readonly AssertionPlanItem[] {
  return testCase.requirements.map((requirement) => ({ caseId: assertionId(testCase, requirement), requirement }));
}

/**
 * What a case leaves unobserved for a record. A need the target can meet is Not run with that need. A record the case
 * only leaves unjudged is the suite's gap: an Error.
 */
function leftUnobserved(
  testCase: Pick<FamilyCase<keyof FamilyAdapters>, "recordNeeds" | "unjudged">,
  recordId: string
): StopOutcome | undefined {
  const need = testCase.recordNeeds?.[recordId];
  if (need !== undefined) {
    return missingPrerequisite(need);
  }
  const left = testCase.unjudged?.[recordId];
  return left === undefined ? undefined : stop.suiteError(`Observation of ${recordId}: ${left}`).outcome;
}

/** The suite's own gap on one result: the case cannot decide, and no product action would help. */
const suiteGap = (caseId: string, text: string): AssertionResult => ({
  caseId,
  ...stop.suiteError(text).outcome,
});

const hasNamedObservation = (outcome: AssertionOutcome): boolean =>
  "evidence" in outcome &&
  Array.isArray(outcome.evidence) &&
  outcome.evidence.some(({ source, observation }) => source.trim() && observation.trim());

function isSourcedFailure(outcome: AssertionOutcome | undefined): boolean {
  return outcome?.outcome === "fail" && hasNamedObservation(outcome);
}

function familyFrom<Kind extends keyof FamilyAdapters>(
  adapter: Pick<TargetAdapter, "families">,
  kind: Kind
): FamilyAdapters[Kind] | undefined {
  const direct = adapter.families?.[kind];
  if (direct || kind !== "authorizationDiscovery") return direct;
  const authorization = adapter.families?.authorization;
  if (!authorization) return;
  const discovery: FamilyAdapters["authorizationDiscovery"] = {
    kind: "authorizationDiscovery",
    limits: authorization.limits,
    metadataUrl: authorization.metadataUrl,
    ...(authorization.metadataIssuer !== undefined && { metadataIssuer: authorization.metadataIssuer }),
    request: authorization.request.bind(authorization),
  };
  return discovery as FamilyAdapters[Kind];
}

function runRecordedFamilyCase<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  family: FamilyAdapters[Kind],
  context: FamilyRunContext & Pick<TargetAdapter, "families">
) {
  const run = async () => {
    const disposable =
      !testCase.receiptOnly && context.disposableTarget?.matches(testCase.caseId) ? context.disposableTarget : undefined;
    const shared = !(testCase.receiptOnly || disposable);
    if (shared) await requireSeededStore(testCase.caseId, context);
    // One time limit covers opening, arranging and running the case; closing the disposable server runs after it.
    const limit = startCaseTimeLimit(testCase.caseId, testCase.timeLimitMs, "family");
    let opened: Awaited<ReturnType<NonNullable<FamilyRunContext["disposableTarget"]>["open"]>> | undefined;
    let adoptionFailed = false;
    let used: FamilyAdapters[Kind] | undefined;
    try {
      return await limit.within(async () => {
        if (testCase.receiptOnly) {
          // Pass evidence about applicability, never operational target controls.
          const { approvalCapabilities, topology } = context.applicability ?? {};
          return await testCase.run(family, approvalCapabilities || topology ? {
            applicability: { ...(approvalCapabilities && { approvalCapabilities }), ...(topology && { topology }) },
          } : undefined);
        }
        // A case the target runs on its own disposable server reads that server's family, never the measured one.
        opened = disposable && (await outsideCaseLog(() => disposable.open(testCase.caseId)));
        await opened?.arrange?.();
        used = opened ? familyFrom(opened.adapter, testCase.family) : family;
        if (!used) {
          throw stop.control(`families.${testCase.family}`, "The disposable server supplies no such family adapter.");
        }
        // A target whose store outlives one case returns it to the fixture first (see ResourcesFamily.beforeCase).
        if ("beforeCase" in used && typeof used.beforeCase === "function") {
          await used.beforeCase();
        }
        const disposableSelectionFixture = opened && testCase.usesDisposableSelectionFixture
          ? opened.adapter.selectionFixture?.bind(opened.adapter)
          : undefined;
        return await testCase.run(used, opened ? opened.adapter : context, disposableSelectionFixture);
      });
    } catch (error) {
      adoptionFailed = isBootCredentialAdoptionError(error);
      throw error;
    } finally {
      limit.end();
      if (shared) await settleOwed(testCase.caseId, context);
      await closeDisposable(opened, adoptionFailed);
    }
  };
  if (testCase.requirements.length === 1) {
    // Once a protocol contradiction has been recorded, a fixture error or teardown cannot erase it.
    return withSingleAssertionRecorder(run, () => true);
  }
  // The shared recorder has no record identity. Do not attribute its result to multiple duties.
  return run();
}

// Adapters read `fetch` when they are built; wrap it before any of them is.
installExchangeRecorder();

/** The one record a case speaks for; a case that states several records apart gives each its own result instead. */
const onlyRecordId = (testCase: { readonly requirements: readonly { readonly id: string }[] }): string | undefined =>
  testCase.requirements.length === 1 ? testCase.requirements[0]?.id : undefined;

function observedFailure(error: ObservedConformanceFailure) {
  const proof = error.evidence.find(
    ({ response }) => Number.isInteger(response.status) && response.status >= 100 && response.status <= 599
  );
  if (!(proof && error.message.trim())) {
    return;
  }
  const detail = redactCredentials(error.message);
  return {
    outcome: "fail" as const,
    detail,
    evidence: [
      {
        source: redactCredentials(proof.request.url) || "wire response",
        observation: detail,
      },
    ] as const,
  };
}

export async function runFamilyCase<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Pick<TargetAdapter, "families" | "applicability" | "controls" | "disposableTarget" | "lifecycleDeployment">
): Promise<AssertionResult> {
  installExchangeRecorder();
  const {
    calls,
    restoreTimeline,
    value: { value, exchanges },
  } = await withControlCallLog(() => withExchangeLog(() => runFamilyCaseUnrecorded(testCase, adapter)));
  return { ...familyResultWithExchanges(value, exchanges), ...controlCallsOf(calls, restoreTimeline) };
}

async function runFamilyCaseUnrecorded<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Pick<TargetAdapter, "families" | "applicability" | "controls" | "disposableTarget" | "lifecycleDeployment">
): Promise<AssertionResult> {
  const { caseId } = testCase;
  const family = guardFamily(familyFrom(adapter, testCase.family));
  if (!family) {
    return { caseId, ...familyAdapterAbsent(testCase.family) };
  }
  try {
    const outcome = await runRecordedFamilyCase(testCase, family, adapter);
    if (isPerRecord(outcome)) {
      return unjudged(caseId, new Error("a per-record outcome needs runFamilyAssertions"));
    }
    if (isSourcedFailure(outcome)) {
      return { caseId, ...outcome };
    }
    if (testCase.requirements.length > 1) {
      const unobserved = testCase.requirements.filter(({ id }) => testCase.unjudged?.[id] !== undefined);
      if (unobserved.length > 0 || testCase.verdict !== "every-record") {
        const missing = unobserved.length ? unobserved.map(({ id }) => id).join(", ") : "all cited records";
        return suiteGap(caseId, `Per-record observations for ${missing} in ${caseId}`);
      }
    }
    const [record] = testCase.requirements;
    if (testCase.requirements.length === 1 && record) {
      const unobserved = leftUnobserved(testCase, record.id);
      return unobserved === undefined ? recordOutcome(record, caseId, outcome) : { caseId, ...unobserved };
    }
    // A multi-record case has one result: a not-applicable outcome must hold for every record it cites.
    const refused = testCase.requirements
      .map((cited) => recordOutcome(cited, caseId, outcome))
      .find((result) => isUndecidedOutcome(result) && outcome.outcome === "not-applicable");
    return refused ?? checkPassEvidence(caseId, outcome);
  } catch (error) {
    if (isBootCredentialAdoptionError(error)) throw error;
    if (error instanceof ObservedConformanceFailure) {
      const witnessed = observedFailure(error);
      return witnessed &&
        (error.recordId === undefined || testCase.requirements.some(({ id }) => id === error.recordId))
        ? { caseId, ...witnessed }
        : suiteGap(caseId, "A captured response and cited Core record for the observed failure");
    }
    return unjudged(caseId, error, onlyRecordId(testCase));
  }
}

/**
 * Run a case once and state its outcome for every record it cites. A not-applicable outcome
 * carries one Core condition, so it holds only for a record whose trigger is that condition; any
 * other record the case cites is a suite error, naming the condition it still needs.
 */
export async function runFamilyAssertions<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Pick<TargetAdapter, "families" | "declarations" | "applicability" | "controls" | "disposableTarget" | "lifecycleDeployment">
): Promise<readonly AssertionResult[]> {
  installExchangeRecorder();
  const {
    calls,
    restoreTimeline,
    value: { value, exchanges },
  } = await withControlCallLog(() => withExchangeLog(() => runFamilyAssertionsUnrecorded(testCase, adapter)));
  return value.map((result) => ({ ...familyResultWithExchanges(result, exchanges), ...controlCallsOf(calls, restoreTimeline) }));
}

async function runFamilyAssertionsUnrecorded<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Pick<TargetAdapter, "families" | "declarations" | "applicability" | "controls" | "disposableTarget" | "lifecycleDeployment">
): Promise<readonly AssertionResult[]> {
  const family = guardFamily(familyFrom(adapter, testCase.family));
  if (!family) {
    return testCase.requirements.map((record) => ({
      caseId: assertionId(testCase, record),
      ...familyAdapterAbsent(testCase.family),
    }));
  }
  let outcome: AssertionOutcome | PerRecordOutcomes;
  try {
    outcome = await runRecordedFamilyCase(testCase, family, adapter);
  } catch (error) {
    if (isBootCredentialAdoptionError(error)) throw error;
    if (error instanceof ObservedConformanceFailure) {
      const witnessed = observedFailure(error);
      const attributedId = error.recordId ?? onlyRecordId(testCase);
      if (!witnessed || (attributedId !== undefined && !testCase.requirements.some(({ id }) => id === attributedId))) {
        return testCase.requirements.map((record) =>
          suiteGap(assertionId(testCase, record), "A captured response and cited Core record for the observed failure")
        );
      }
      if (attributedId !== undefined) {
        return testCase.requirements.map((record) => {
          const caseId = assertionId(testCase, record);
          if (record.id === attributedId) {
            return recordOutcome(record, caseId, witnessed);
          }
          return {
            caseId,
            ...(leftUnobserved(testCase, record.id) ??
              stop.input(
                "separate-record-observation",
                "The probe stopped after a different record was judged; this duty still needs its own observation."
              ).outcome),
          };
        });
      }
      // An unbound shared observation remains a group result, not proof about every constituent.
      outcome = witnessed;
    } else {
      return testCase.requirements.map((record) => unjudged(assertionId(testCase, record), error, record.id));
    }
  }
  return testCase.requirements.map((record): AssertionResult => {
    const caseId = assertionId(testCase, record);
    if (isPerRecord(outcome)) {
      return perRecordAssertion(
        record,
        caseId,
        outcome.byRecord[record.id],
        leftUnobserved(testCase, record.id),
        testCase.caseId,
        testCase.statementResidue?.includes(record.id) === true
      );
    }
    const unobserved = leftUnobserved(testCase, record.id);
    // Keep a group failure visible without overriding an explicit coverage boundary.
    // If every cited duty is unjudged, still carry the group evidence rather than lose it.
    const noJudgedDuty = testCase.requirements.every(({ id }) => testCase.unjudged?.[id] !== undefined);
    if (
      outcome.outcome === "fail" &&
      hasNamedObservation(outcome) &&
      (testCase.requirements.length === 1 || unobserved === undefined || noJudgedDuty)
    ) {
      if (testCase.requirements.length === 1 || (testCase.verdict === "every-record" && unobserved === undefined)) {
        return recordOutcome(record, caseId, outcome);
      }
      return {
        ...outcome,
        caseId,
        detail: `Group failure in ${testCase.caseId} (not attributed to an individual duty): ${outcome.detail}`,
      };
    }
    if (unobserved !== undefined) {
      return { caseId, ...unobserved };
    }
    if (testCase.requirements.length > 1 && testCase.verdict !== "every-record") {
      return suiteGap(
        caseId,
        `Per-record outcome of ${record.id}: ${testCase.caseId} cites ${testCase.requirements.length} records and returned one verdict that does not say which it judges.`
      );
    }
    if (outcome.outcome === "pass" && testCase.scopePass) {
      const { declarations } = adapter;
      const allocation = declarations?.hostedClientDuties?.[record.id]?.service;
      const sharedPart =
        allocation?.caseIds.includes(caseId) === true && declarationFor(record, declarations)?.kind === "other-party";
      return recordOutcome(record, caseId, testCase.scopePass(record, outcome, sharedPart));
    }
    return recordOutcome(record, caseId, outcome);
  });
}

/**
 * Not applicable carries one Core condition, so it holds only for a record whose trigger is that
 * condition; any other record is a suite error, naming the condition it still needs.
 */
function perRecordAssertion(
  record: RequirementRecord,
  caseId: string,
  own: AssertionOutcome | undefined,
  unobserved: StopOutcome | undefined,
  familyCaseId: string,
  statementResidue = false
): AssertionResult {
  if (own && isSourcedFailure(own)) {
    return recordOutcome(record, caseId, own);
  }
  // A condition shown absent leaves the duty nothing to observe, so no missing control can hold it back.
  if (own?.outcome === "not-applicable") {
    return recordOutcome(record, caseId, own);
  }
  if (unobserved !== undefined) {
    // The case saw and passed the part it can; the rest is the implementer's statement. Keep the pass as measured.
    if (
      statementResidue &&
      own?.outcome === "pass" &&
      unobserved.outcome === "not-run" &&
      unobserved.reason.code === `input:${INPUT.statementList}` &&
      hasNamedObservation(own)
    ) {
      return { caseId, ...unobserved, evidence: own.evidence, observedPass: true };
    }
    return { caseId, ...unobserved };
  }
  if (own === undefined) {
    return suiteGap(caseId, `Observation of ${record.id}: ${familyCaseId} returned no outcome for it`);
  }
  if (own.outcome === "fail" && !hasNamedObservation(own)) {
    return suiteGap(caseId, `Named failure observation for ${caseId}`);
  }
  return recordOutcome(record, caseId, own);
}

function checkPassEvidence(caseId: string, outcome: AssertionOutcome): AssertionResult {
  return outcome.outcome === "pass" && !hasNamedObservation(outcome)
    ? suiteGap(caseId, `Named observation for ${caseId}`)
    : { ...outcome, caseId };
}

function recordOutcome(record: RequirementRecord, caseId: string, outcome: AssertionOutcome): AssertionResult {
  if (outcome.outcome !== "not-applicable") {
    return checkPassEvidence(caseId, outcome);
  }
  const { trigger } = record;
  const matches =
    trigger.kind !== "unconditional" &&
    trigger.coreLine === outcome.condition.coreLine &&
    trigger.condition === outcome.condition.condition;
  return matches
    ? { ...outcome, caseId }
    : suiteGap(
        caseId,
        `Evidence that the Core condition of ${record.id} is absent (the case observed: ${outcome.condition.condition})`
      );
}

/**
 * A case that threw did not judge the target. A stop carries its own typed outcome: a named missing input is the
 * target's to supply, a wrong HTTP version blocks the case until the version duty is settled, an exchange that broke
 * off in a transient condition is a rerun, and an adapter member that threw is the adapter's. Any other exception
 * is a harness error, the suite's to fix. None of them is a pass or a fail.
 */
function unjudged(caseId: string, error: unknown, recordId?: string): AssertionResult {
  if (error instanceof ProductAnswer) {
    const attributable = attributedProductOutcome(error, recordId);
    if (attributable?.outcome === "fail") {
      return { caseId, ...attributable };
    }
    if (attributable) {
      return { caseId, ...redactedStop(attributable) };
    }
  }
  const stopped = stopOutcomeOf(error);
  if (stopped) {
    return { caseId, ...redactedStop(stopped) };
  }
  // The cause goes to the run's private log only; the result keeps its fixed text.
  const cause = thrownCause(error);
  process.stderr.write(`[harness] ${caseId} threw ${cause.name}: ${cause.message}\n${cause.stack}\n`);
  return suiteGap(caseId, `Completed observation for ${caseId}: the harness could not decode or complete this probe.`);
}

function attributedProductOutcome(
  error: ProductAnswer,
  recordId?: string
): StopOutcome | Extract<AssertionOutcome, { outcome: "fail" }> | undefined {
  const attribution = attributeProductAnswer(error);
  if (!attribution || "proceed" in attribution) {
    return undefined;
  }
  if ("fail" in attribution) {
    if (attribution.fail.recordId !== recordId) {
      return attribution.dependent;
    }
    return {
      outcome: "fail",
      detail: attribution.fail.detail,
      evidence: attribution.fail.evidence,
      // The product's answer is already in hand; the private pack keeps its exchange.
      exchanges: [error.exchange],
    };
  }
  return attribution;
}

/** A stop's text can quote what a target said; keep credentials out of the result. */
function redactedStop(stopped: StopOutcome): StopOutcome {
  return { ...stopped, reason: { ...stopped.reason, text: redactCredentials(stopped.reason.text) } } as StopOutcome;
}

const familyAdapterAbsent = (kind: string): StopOutcome =>
  stop.control(`families.${kind}`, `The target supplies no ${kind} family adapter.`).outcome;

/** Strips one trailing slash so a declared base and a suffix do not double up. */
const TRAILING_SLASH = /\/$/u;

/** What a case body receives. The adapter plus what setup() provisioned. */
export interface CaseContext {
  readonly adapter: TargetAdapter;
  /** Present only when a client-under-test run is driving the case. */
  readonly client?: ClientUnderTest;
  /** Identity for observations shared by cases in one runCases invocation. */
  readonly observationScope?: object;
  /**
   * Compose a Section 8 endpoint path under the target's query base, so a case
   * never assumes a "/v1" prefix that Core does not fix. Section 8 publishes
   * `pdpp_core_query_base` precisely "so a client composes a record query
   * without assuming a version segment"; a suite that hardcoded the prefix
   * would fail a conforming server and be testing its own assumption.
   */
  path: (suffix: string) => string;
  readonly streams: readonly SeededStream[];
  /** A seeded stream by semantics, for cases that need a particular kind. */
  streamWith: (semantics: NonNullable<SeededStream["semantics"]>) => SeededStream | undefined;
  /** Where this target publishes its RFC 9728 metadata document. */
  wellKnownPath: () => string;
}

/**
 * The verdict a case body returns. A case that cannot decide returns a typed stop (Not run, Inconclusive or Error),
 * each with a reason code that names who acts. `not-applicable` requires a Core condition and the evidence for it: an
 * absence of evidence that does not say why is indistinguishable from a bug in the suite.
 */
export type CaseVerdict = {
  readonly observation?: CaseObservation;
  /** What a case threw that was not a stop: kept in the private results only (see `thrownCause`). */
  readonly thrown?: ThrownCause;
  /** Per-record verdicts. `runCase` redacts their reasons for the report. */
  readonly byRecord?: Readonly<Record<string, TypedCaseVerdict | CaseVerdictForRecord>>;
} & (
  | { readonly outcome: "pass"; readonly evidence?: readonly Evidence[] }
  | {
      readonly outcome: "fail";
      readonly detail: string;
      readonly evidence?: readonly Evidence[];
    }
  | {
      readonly outcome: "not-applicable";
      readonly detail: string;
      readonly evidence?: readonly Evidence[];
      /** The Core condition and the evidence that it is absent. A flag alone is not evidence. */
      readonly applicability: CaseApplicability;
    }
  | TypedCaseVerdict
);

export function splitDisruptiveCases<T extends { readonly disruptive?: true }>(cases: readonly T[]): { readonly ordinary: T[]; readonly disruptive: T[] } {
  const ordinary: T[] = [];
  const disruptive: T[] = [];
  for (const entry of cases) (entry.disruptive ? disruptive : ordinary).push(entry);
  return { ordinary, disruptive };
}

export function disruptiveCase<T>(entry: T): T & { readonly disruptive: true } {
  return { ...entry, disruptive: true };
}

export type ConformanceCase = CaseScope & {
  /** A case's own longer time limit (case-time-limit.ts), with the reason in the case. Absent: the generic limit. */
  readonly timeLimitMs?: number;
  readonly disruptive?: true;
  /**
   * Gate on declared capability, seeded stream inventory, or both. When false
   * the body does not run and the case is Not run: a declaration cannot remove a
   * duty, only a role manifest or verified metadata can (use `topology` for that).
   * Absent means the case always applies.
   *
   * `streams` is the second argument, not a merged capability flag, because a
   * requirement's real applicability can depend on what data the target
   * actually seeded (e.g. an update-in-place test needs a `mutable_state` stream) rather than on a target's self-reported feature boolean, which a
   * target can under-declare while still serving the data that triggers the
   * MUST.
   */
  appliesWhen?: (adapter: TargetAdapter, streams: readonly SeededStream[]) => boolean;
  /** One line stating what this case asserts. Appears in the report. */
  readonly assertion: string;
  /**
   * The deployment topology this duty is conditioned on. A flag cannot remove the duty: without a role
   * manifest or verified metadata the case is Not run naming that input, never `not-applicable`.
   */
  readonly topology?: TopologyCondition;
  /** Stable identifier, conventionally "<requirementId>/<slug>". */
  readonly caseId: string;
  readonly observation?: CaseObservation;
  run: (context: CaseContext) => Promise<CaseVerdict>;
};

/** Helpers so a case body reads as an assertion rather than a result literal. */
export const pass = (evidence?: readonly Evidence[]): CaseVerdict =>
  evidence?.length ? { outcome: "pass", evidence } : { outcome: "pass" };

export const fail = (detail: string, evidence?: readonly Evidence[]): CaseVerdict =>
  evidence ? { outcome: "fail", detail, evidence } : { outcome: "fail", detail };

/**
 * The target met every MUST this case checks, but not a SHOULD it also observed.
 *
 * Reporting a SHOULD as `fail` would overstate the finding: a reader acting on it
 * would call a conforming implementation non-conformant. Reporting it as `pass`
 * would discard a real observation. A Warning is the third thing, and it never blocks a claim.
 */
export const warning = (text: string, evidence?: readonly Evidence[]): CaseVerdict => ({
  outcome: "warning",
  reason: reason.shouldDeparture(text),
  ...(evidence && { evidence }),
});

/** The case ran and could not decide: the answer decided nothing, so run it again. Not a verdict on the target. */
export const inconclusive = (text: string, evidence?: readonly Evidence[]): CaseVerdict => ({
  outcome: "inconclusive",
  reason: reason.rerun(text),
  ...(evidence && { evidence }),
});

/** The case needs a control, an input or a fixture the run lacks. `need` says which and how to supply it. */
export const notRun = (need: Reason<NeedCode>, evidence?: readonly Evidence[]): CaseVerdict => ({
  ...missingPrerequisite(need),
  ...(evidence && { evidence }),
});

/** The suite's own bug or gap: the case cannot decide, and no product action would help. */
export const suiteError = (text: string, evidence?: readonly Evidence[]): CaseVerdict => ({
  outcome: "error",
  reason: reason.suiteError(text),
  ...(evidence && { evidence }),
});

/** The duty's trigger is absent. Needs the Core condition and the evidence that it is absent. */
export const notApplicable = (
  detail: string,
  applicability: CaseApplicability,
  evidence?: readonly Evidence[]
): CaseVerdict => ({ outcome: "not-applicable", detail, applicability, ...(evidence && { evidence }) });

/**
 * The verdict a topology-conditioned duty gets when it does not apply, or undefined when it runs.
 * Not applicable carries the Core condition and the evidence for it; anything less is Not run naming
 * the evidence that would settle it.
 */
export function topologyGate(adapter: TargetAdapter, condition: TopologyCondition): CaseVerdict | undefined {
  return verdictFor(topologyDecision(condition, adapter));
}

function verdictFor(decision: ApplicabilityDecision): CaseVerdict | undefined {
  switch (decision.outcome) {
    case "applies":
      return;
    case "not-applicable":
      return {
        outcome: "not-applicable",
        detail: `Core line ${decision.condition.coreLine}: ${decision.condition.condition}. Not applicable on this evidence.`,
        applicability: { condition: decision.condition, evidence: decision.evidence },
      };
    case "not-run":
      return { outcome: "not-run", reason: decision.reason };
    default:
      throw new Error("Unknown applicability decision.");
  }
}

/**
 * Adapter hooks that ARRANGE a case's precondition (mint a token, issue or
 * revoke a grant, seed a fixture). They are not the oracle: a case judges what
 * the target does in answer to the request it sends, not whether the harness
 * could set the scene. A transport or decoding error thrown from one of these
 * means the precondition did not exist, so it must read as an adapter error, not `fail`.
 *
 * Hooks that report the target's own decision (`submitSelection`,
 * `submitDeclaration`, `reissueAgainstConsumedGrant`, `grantWithSchemaVersion`,
 * `offerUrlHostedClientIdentity`, ...) are deliberately absent: a throw there
 * stays a failed case.
 */
const ARRANGEMENT_HOOKS: ReadonlySet<string | symbol> = new Set([
  "authorizationPrivacyFixture",
  "blobFixture",
  "declaredViews",
  "envelopeConsentFixture",
  "evidenceBindingFixture",
  "evidenceDisclosureFixture",
  "expireSyncCursor",
  "fieldRefusalFixture",
  "expiredGrantToken",
  "foreignSubjectOwnerToken",
  "foreignSubjectRecordIds",
  "issueGrant",
  "issueMultiInstanceGrant",
  "issueRefreshableGrant",
  "openProviderAction",
  "ownerSubjectExchange",
  "ownerToken",
  "passiveOperatorEvidence",
  "projectionMeaningFixture",
  "provenancePolicyFixture",
  "revokeGrant",
  "recordOperatorFixture",
  "resourceReferenceFixture",
  "signedBlobExpiryFixture",
  "singleInstanceClientReadFixture",
  "singleInstanceOwnerReadFixture",
  "selectionFixture",
  "separatedIntrospectionFixture",
  "stageApproval",
  "sparseProjectionFixture",
  "tokenWithIntrospectedKind",
  "unrecognizedSemanticsFixture",
  "widenView",
  "writeRecordField",
]);

/** The cause of an arrangement failure, as text for the reason: its class and message, credentials removed. */
function causeSuffix(error: unknown): string {
  const { name, message } = thrownCause(error);
  return `: ${name}: ${message}`;
}

/**
 * Run one ARRANGEMENT step -- a call whose only purpose is to set the scene for
 * the oracle (approving a staged request to read its grant, minting a token,
 * reading a prerequisite introspection). An explicitly unsupported control is Not run. An unclassified exception
 * is an adapter error unless the throw already preserves a decoded contradiction.
 *
 * Use this for methods on objects an arrangement hook RETURNS (the hook proxy
 * below cannot see those) and for prerequisite oracle-adjacent reads. Never wrap
 * the call that IS the oracle: a throw there must stay a failed case.
 */
export async function arrange<T>(label: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (isStop(error) || isBootCredentialAdoptionError(error) || error instanceof ObservedConformanceFailure) {
      throw error;
    }
    throw unsupportedControl(label, error) ?? stop.adapterError(`${label} failed while arranging the case${causeSuffix(error)}`, error);
  }
}

// These arrangement hooks are non-optional on TargetAdapter. Optional hooks keep their observable absence for
// cases that check them or use alternatives; their callers already have a named need at that boundary.
const REQUIRED_ARRANGEMENT_HOOKS: ReadonlySet<string | symbol> = new Set(["issueGrant", "ownerToken", "revokeGrant"]);

function unsupportedControl(member: string, error: unknown): CaseStop | undefined {
  if (
    error instanceof DOMException &&
    error.name === "NotSupportedError" &&
    parseReasonCode(`control:${member}`) !== undefined
  ) {
    return stop.control(member, `The adapter does not support the ${member} control.`, error);
  }
  return undefined;
}

/** Wrap a target adapter's setup controls without treating arbitrary exceptions as missing controls. */
export function guardArrangement(adapter: TargetAdapter): TargetAdapter {
  return new Proxy(adapter, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if ((value === undefined || value === null) && REQUIRED_ARRANGEMENT_HOOKS.has(property)) {
        const member = String(property);
        throw stop.control(member, `The adapter does not supply the ${member} control.`);
      }
      if (!(ARRANGEMENT_HOOKS.has(property) && typeof value === "function")) {
        return value;
      }
      return (...args: unknown[]) =>
        arrange(String(property), async () => await (value as (...a: unknown[]) => unknown).apply(target, args));
    },
  });
}

/** A throw from a family adapter member that is not already a stop, a product answer or an observed failure. */
function adapterThrew(member: string, error: unknown): unknown {
  if (isStop(error) || isBootCredentialAdoptionError(error) || error instanceof ObservedConformanceFailure) {
    return error;
  }
  const said = error instanceof Error ? error.message : String(error);
  return unsupportedControl(member, error) ?? stop.adapterError(`${member} threw: ${redactCredentials(said)}`, error);
}

/**
 * Wrap each top-level function member of a family adapter, so an error the adapter's own code throws reads as the
 * adapter's (Error, adapter-error). Members reached through objects a member returns are not wrapped: an error from one
 * of them reads as a suite error, which is wrong but conservative.
 */
function guardFamily<Family extends object>(family: Family | undefined): Family | undefined {
  if (family === undefined) {
    return;
  }
  const guarded = new Proxy(family, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== "function") {
        return value;
      }
      const member = String(property);
      return (...args: unknown[]) => {
        try {
          const result = (value as (...a: unknown[]) => unknown).apply(target, args);
          return result instanceof Promise
            ? result.catch((error: unknown) => {
                throw adapterThrew(member, error);
              })
            : result;
        } catch (error) {
          throw adapterThrew(member, error);
        }
      };
    },
  });
  guardedFamilySource.set(guarded, family);
  return guarded;
}

function caseApplies(conformanceCase: ConformanceCase, context: CaseContext): boolean {
  try {
    const applies = conformanceCase.appliesWhen ? conformanceCase.appliesWhen(context.adapter, context.streams) : true;
    if (typeof applies !== "boolean") {
      throw new Error("The applicability check did not return a boolean.");
    }
    return applies;
  } catch (error) {
    if (isStop(error) || isBootCredentialAdoptionError(error) || error instanceof ObservedConformanceFailure) {
      throw error;
    }
    throw stop.suiteError("Applicability could not be determined while arranging the case.", error);
  }
}

/**
 * Run one case and normalise it to a CaseResult.
 *
 * The requirement ID is validated first so a typo surfaces as a loud error
 * rather than a case that silently contributes to no requirement's coverage.
 */
export async function runCase(conformanceCase: ConformanceCase, rawContext: CaseContext): Promise<CaseResult> {
  installExchangeRecorder();
  const {
    calls,
    restoreTimeline,
    value: { value, exchanges },
  } = await withControlCallLog(() => withExchangeLog(() => runCaseUnrecorded(conformanceCase, rawContext)));
  // A warning is a judgment on the product like a pass or a failure; a stop or an error decides nothing.
  // A not run keeps every exchange it made too (none marked deciding unless a `decidingRun` made it), so the answers a
  // reviewer needs to see why the case could not decide are not dropped; its reason and outcome stay as they were.
  const recorded =
    value.outcome === "pass" || value.outcome === "fail" || value.outcome === "warning" || value.outcome === "not-run"
      ? {
          ...value,
          ...optionalEvidence(withRecordedExchanges("evidence" in value ? value.evidence : undefined, exchanges)),
        }
      : value;
  return { ...recorded, ...controlCallsOf(calls, restoreTimeline) };
}

/**
 * Do what an ended case still owes the shared store (`ResourcesFamily.afterCase`), on a clock of its own. The store itself
 * says what is owed, so work that failed, or that a case's time limit cut short, is still owed when the next case asks.
 */
async function putBack(caseId: string, adapter: Pick<TargetAdapter, "families">): Promise<void> {
  const owed = adapter.families?.resources?.afterCase?.();
  if (!owed) return;
  const limit = startCaseTimeLimit(`${caseId}#put-back`, undefined, "family");
  try {
    await limit.within(owed);
  } finally {
    limit.end();
  }
}

/** After a case on the shared store: it is already decided, so a failure here is said and left to the next case. */
async function settleOwed(caseId: string, adapter: Pick<TargetAdapter, "families">): Promise<void> {
  try {
    await putBack(caseId, adapter);
  } catch (error) {
    process.stderr.write(`the store was not put back after ${caseId}: ${publishedFailure(error)}\n`);
  }
}

/** Before a case on the shared store: a case is never judged on a store another case changed and nobody put back. */
async function requireSeededStore(caseId: string, adapter: Pick<TargetAdapter, "families">): Promise<void> {
  try {
    await outsideCaseLog(() => putBack(caseId, adapter));
  } catch (error) {
    throw stop.fixture(
      "store-as-seeded",
      `The store as seeded: a connection an earlier case ended could not be put back (${publishedFailure(error)}).`,
      error
    );
  }
}

async function closeDisposable(opened: { close: () => Promise<void> } | undefined, adoptionFailed: boolean): Promise<void> {
  if (adoptionFailed) {
    // Cleanup must not mask the original failed adoption.
    await Promise.resolve().then(() => opened?.close()).catch(() => undefined);
  } else {
    await opened?.close();
  }
}

const optionalEvidence = (evidence: readonly Evidence[] | undefined) => (evidence ? { evidence } : {});

async function runCaseUnrecorded(conformanceCase: ConformanceCase, rawContext: CaseContext): Promise<CaseResult> {
  const disposable = rawContext.adapter.disposableTarget;
  if (!disposable?.matches(conformanceCase.caseId)) {
    const limit = startCaseTimeLimit(conformanceCase.caseId, conformanceCase.timeLimitMs);
    try {
      return await runCaseOn(conformanceCase, rawContext, limit);
    } finally {
      limit.end();
    }
  }
  // This case runs on the target's own disposable server, never the measured one.
  const startedAt = Date.now();
  const unarranged = (error: unknown): CaseResult => {
    assertCaseScope(conformanceCase);
    return {
      caseId: conformanceCase.caseId,
      ...(conformanceCase.requirementId === undefined
        ? { clauseId: conformanceCase.clauseId }
        : { requirementId: conformanceCase.requirementId }),
      assertion: conformanceCase.assertion,
      ...thrownResult(verdictOfThrown(error, conformanceCase.requirementId ?? conformanceCase.clauseId)),
      durationMs: Date.now() - startedAt,
    };
  };
  // One time limit covers opening, arranging and running the case; closing the disposable server runs after it.
  const limit = startCaseTimeLimit(conformanceCase.caseId, conformanceCase.timeLimitMs);
  let opened: Awaited<ReturnType<typeof disposable.open>> | undefined;
  let adoptionFailed = false;
  try {
    let streams: readonly SeededStream[];
    try {
      opened = await limit.within(() => outsideCaseLog(() => disposable.open(conformanceCase.caseId)));
      const arrangeOpened = opened.arrange?.bind(opened);
      streams = (arrangeOpened && (await limit.within(arrangeOpened))) ?? opened.streams;
    } catch (error) {
      return unarranged(error);
    }
    return await runCaseOn(conformanceCase, { ...makeContext(opened.adapter, streams), observationScope: {} }, limit);
  } catch (error) {
    adoptionFailed = isBootCredentialAdoptionError(error);
    throw error;
  } finally {
    limit.end();
    await closeDisposable(opened, adoptionFailed);
  }
}

async function runCaseOn(
  conformanceCase: ConformanceCase,
  rawContext: CaseContext,
  limit: CaseTimeLimit
): Promise<CaseResult> {
  const context: CaseContext = { ...rawContext, adapter: guardArrangement(rawContext.adapter) };
  assertCaseScope(conformanceCase);
  const startedAt = Date.now();

  const base = {
    caseId: conformanceCase.caseId,
    ...(conformanceCase.requirementId === undefined
      ? { clauseId: conformanceCase.clauseId }
      : { requirementId: conformanceCase.requirementId }),
    assertion: conformanceCase.assertion,
    ...(conformanceCase.observation && { observation: conformanceCase.observation }),
  };

  let verdict: CaseVerdict;
  try {
    const topologyVerdict = conformanceCase.topology
      ? topologyGate(context.adapter, conformanceCase.topology)
      : undefined;
    if (topologyVerdict) {
      return { ...base, ...resultOf(topologyVerdict), durationMs: Date.now() - startedAt };
    }
    if (!caseApplies(conformanceCase, context)) {
      return {
        ...base,
        ...resultOf(
          notRun(
            reason.input(
              INPUT.capability(conformanceCase.caseId),
              "A role manifest or verified metadata showing the capability this requirement is conditional on. A capability declaration alone does not remove the duty."
            )
          )
        ),
        durationMs: Date.now() - startedAt,
      };
    }

    // An opened disposable server owes nothing; the shared one is judged only as seeded.
    await requireSeededStore(conformanceCase.caseId, rawContext.adapter);
    verdict = await withEvidenceRoutes(
      context.adapter.baseUrl,
      context.adapter.queryBase,
      context.adapter.wellKnownPath,
      () => limit.within(() => conformanceCase.run(context)),
      context.adapter.authorizationServerUrl
    );
  } catch (error) {
    verdict = verdictOfThrown(error, conformanceCase.requirementId ?? conformanceCase.clauseId);
  }

  const durationMs = Date.now() - startedAt;
  const observed = { ...base, ...(verdict.observation && { observation: verdict.observation }) };
  return {
    ...observed,
    ...thrownResult(verdict),
    ...(verdict.byRecord && { byRecord: resultByRecord(verdict.byRecord) }),
    durationMs,
  };
}

/** A verdict as result fields, with the private cause of a thrown error beside it. */
function thrownResult(verdict: CaseVerdict) {
  return { ...resultOf(verdict), ...(verdict.thrown && { thrown: verdict.thrown }) };
}

function resultByRecord(byRecord: NonNullable<CaseVerdict["byRecord"]>): NonNullable<CaseResult["byRecord"]> {
  return Object.fromEntries(Object.entries(byRecord).map(([id, verdict]) => [id, redactedVerdict(verdict)]));
}

/** An error a case threw that is not a stop, as kept in the private results. */
export interface ThrownCause {
  readonly message: string;
  readonly name: string;
  readonly stack: string;
}

const THROWN_TEXT_LIMIT = 2000;
const THROWN_STACK_LINES = 6;

/**
 * What a case's thrown error means. A stop carries its own typed outcome. Any other error is a harness error: it says
 * nothing about the target, so it is neither a failure nor a pass but an Error, and the suite's to fix. An explicit
 * `fail()` the case returns is the only way a case blames the target.
 */
function verdictOfThrown(error: unknown, recordId?: string): CaseVerdict {
  if (isBootCredentialAdoptionError(error)) throw error;
  if (error instanceof ObservedConformanceFailure) {
    const witnessed = observedFailure(error);
    if (!witnessed || (error.recordId !== undefined && error.recordId !== recordId)) {
      return suiteError("An observed failure is missing a captured response or a matching Core record.");
    }
    return { outcome: "fail", detail: witnessed.detail, evidence: error.evidence };
  }
  if (error instanceof ProductAnswer) {
    const attributable = attributedProductOutcome(error, recordId);
    if (attributable?.outcome === "fail") {
      return { outcome: "fail", detail: redactCredentials(attributable.detail), evidence: stopEvidence(error) };
    }
    if (attributable) {
      return stopVerdict(redactedStop(attributable), stopEvidence(error));
    }
  }
  if (error instanceof CaseStop || error instanceof ProductAnswer) {
    return verdictOfStop(error);
  }
  return { ...suiteError("Harness error: the suite could not decode or complete this probe."), thrown: thrownCause(error) };
}

/**
 * What an error that is not a stop carried: its class, message and first stack lines, with credentials removed. The public
 * reason text above stays fixed; this goes to the private results only (the shareable projection lists its fields, and
 * this is not one of them).
 */
function thrownCause(error: unknown): ThrownCause {
  const text = (value: unknown): string => redactCredentials(String(value)).slice(0, THROWN_TEXT_LIMIT);
  if (error instanceof Error) {
    return {
      name: error.name,
      message: text(error.message),
      stack: (error.stack ?? "").split("\n").slice(0, THROWN_STACK_LINES).map(text).join("\n"),
    };
  }
  return { name: typeof error, message: text(error), stack: "" };
}

/** A stopped outcome as the verdict a legacy case returns, with the HTTP exchanges it kept. */
export function stopVerdict(stopped: StopOutcome, evidence?: readonly Evidence[]): CaseVerdict {
  const exchange = evidence?.length ? { evidence } : {};
  switch (stopped.outcome) {
    case "inconclusive":
      return { outcome: "inconclusive", reason: stopped.reason, ...exchange };
    case "error":
      return { outcome: "error", reason: stopped.reason, ...exchange };
    default:
      return "violation" in stopped
        ? { outcome: "not-run", reason: stopped.reason, violation: stopped.violation, ...exchange }
        : { outcome: "not-run", reason: stopped.reason, ...exchange };
  }
}

/** A stop or a product answer thrown out of a legacy case, as the verdict it reaches. */
function verdictOfStop(thrown: CaseStop | ProductAnswer): CaseVerdict {
  const verdict = stopVerdict(redactedStop(stopOutcomeOf(thrown)), stopEvidence(thrown));
  // An error stop keeps what caused it beside the reason, in the private results only.
  return verdict.outcome === "error" && thrown.cause !== undefined
    ? { ...verdict, thrown: thrownCause(thrown.cause) }
    : verdict;
}

/**
 * The report shows a reason's suite-authored text with credentials removed, and the case's code unchanged. A programme
 * reason (errata pending) says so, so a developer does not read it as a product failure.
 */
function redactedReason(typed: Reason): Reason {
  const text = redactCredentials(typed.text);
  return {
    code: typed.code,
    text: ownerOf(typed.code) === "programme" ? `Programme: errata pending; no product action. ${text}` : text,
  };
}

/** A verdict with its reason redacted; a verdict that has none passes through. */
function redactedVerdict<V extends TypedCaseVerdict | CaseVerdictForRecord>(verdict: V): V {
  return "reason" in verdict && verdict.reason ? { ...verdict, reason: redactedReason(verdict.reason) } : verdict;
}

function resultOf(verdict: CaseVerdict) {
  if ("reason" in verdict) {
    return redactedVerdict(verdict);
  }
  return verdict.outcome === "pass"
    ? { outcome: "pass" as const, ...(verdict.evidence && { evidence: verdict.evidence }) }
    : {
        outcome: verdict.outcome,
        detail: verdict.detail,
        ...("evidence" in verdict && verdict.evidence ? { evidence: verdict.evidence } : {}),
        ...("applicability" in verdict && verdict.applicability ? { applicability: verdict.applicability } : {}),
      };
}

/** Reuse an observation across related cases in one run, including concurrent consumers. */
export function shareObservation<T>(
  capture: (context: CaseContext) => Promise<T>
): (context: CaseContext) => Promise<T> {
  const observations = new WeakMap<object, Promise<{ exchanges: Evidence[]; value: T }>>();
  return async (context) => {
    const scope = context.observationScope;
    if (!scope) {
      return capture(context);
    }
    let observation = observations.get(scope);
    if (!observation) {
      observation = withExchangeLog(() => capture(context));
      observations.set(scope, observation);
    }
    // Every case that reads the shared observation cites the exchanges that produced it.
    const shared = await observation;
    replayExchanges(shared.exchanges);
    return shared.value;
  };
}

/** Run every case in order against one target. */
export async function runCases(
  cases: readonly ConformanceCase[],
  context: CaseContext
): Promise<readonly CaseResult[]> {
  const results: CaseResult[] = [];
  const runContext = { ...context, observationScope: {} };
  for (const conformanceCase of cases) {
    // Sequential by design, not by oversight: cases share one target and mutate
    // its state (issuing and revoking grants). Running them concurrently would
    // let one case's revocation surface as another's failure, so the suite
    // trades wall-clock time for attributable results.
    results.push(await runCase(conformanceCase, runContext));
  }
  return results;
}

export function makeContext(adapter: TargetAdapter, streams: readonly SeededStream[]): CaseContext {
  const base = (adapter.queryBase ?? CORE_QUERY_BASE).replace(TRAILING_SLASH, "");
  return {
    adapter,
    streams,
    streamWith: (semantics) => streams.find((s) => s.semantics === semantics),
    path: (suffix) => {
      const queryEndpoint = [CORE_QUERY_ROUTES.streams, CORE_QUERY_ROUTES.blobs].some(
        (route) => suffix === route || suffix.startsWith(`${route}/`)
      );
      if (queryEndpoint && adapter.queryBaseRequired && adapter.queryBase === undefined) {
        throw stop.input("core-query-base", "The target metadata did not provide a valid pdpp_core_query_base.");
      }
      return `${base}${suffix.startsWith("/") ? suffix : `/${suffix}`}`;
    },
    wellKnownPath: () => adapter.wellKnownPath ?? RESOURCE_METADATA_PATH,
  };
}
