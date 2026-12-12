// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The assessment plan: every duty in Core, joined to the cases that assert it.
// A record's outcome is then decided by what ran, never by what is missing from a list.

import type { ClauseRole, ExternalClauseActor, RequirementRecord } from "../requirements/catalog.ts";
import { CORE_ROLES } from "../requirements/catalog.ts";
import type {
  ImplementationStatement,
  PlannedDeclaration,
  TargetDeclarations,
} from "../requirements/declared-outcomes.ts";
import { declarationFor } from "../requirements/declared-outcomes.ts";
import { clauseById } from "../requirements/matrix.ts";
import type { NotTestedRecord } from "../requirements/not-tested.ts";
import { NOT_TESTED_DIRECTLY, statesRequirement } from "../requirements/not-tested.ts";
import type { OtherPartyDuty } from "../requirements/other-party.ts";
import { CORE_CLIENT_DUTIES } from "../requirements/other-party.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import {
  LEGACY_RECORD_CASES,
  PER_RECORD_LEGACY_CASES,
  RESOURCE_PER_RECORD_LEGACY_CASES,
} from "../tests/case-judgements.ts";
import { registeredFamilyCases } from "../tests/family-registry.ts";
import type { ProvenanceEnforcement } from "./evidence-origin.ts";
import { boundOrigins, decidingCaptures } from "./evidence-origin.ts";
import { caseRole } from "./requirements.ts";
import type {
  AssertionEvidence,
  AssertionPlanItem,
  AssertionResult,
  AssessmentReport,
  AssessmentSubject,
  AssessmentSuite,
  CaseResult,
  CaseVerdictForRecord,
  Evidence,
  ImplementationStatementMismatch,
  SignedStatement,
} from "./result.ts";
import { buildAssessmentReport, observationProvenance } from "./result.ts";
import { isUndecidedRollUp } from "./roll-up.ts";
import { recordedExample, sampledPass } from "./tested-example.ts";
import type { BlockedByCode, NeedCode, Reason } from "./verdict.ts";
import { INPUT, keyOf, kindOf, ownerOf, reason } from "./verdict.ts";

/** One in-scope record and what will decide it. */
export type PlannedRecord =
  /** Decided by the outcomes of these cases. */
  | { readonly kind: "cases"; readonly record: RequirementRecord; readonly cases: readonly AssertionPlanItem[] }
  /** The interface lead-in is judged from the atomic duties, never from a signature. */
  | { readonly kind: "aggregate"; readonly record: RequirementRecord }
  /** A duty only the accountable entity can establish; it waits for a signed statement and its review. */
  | { readonly kind: "statement-slot"; readonly record: RequirementRecord }
  /** A Core record that states no duty of its own. Reported with its reason; never Pass or Fail, never a suite gap. */
  | { readonly kind: "not-tested"; readonly record: RequirementRecord; readonly reason: string }
  /**
   * A MAY record with no case: a permission, so no target can fail it. Reported as optional, never Pass and never a
   * suite gap. V1 asks for no case here, and a case a maintainer adds later replaces this entry.
   */
  | { readonly kind: "optional"; readonly record: RequirementRecord }
  /**
   * A record the target's declaration would settle. The cases or slot it would have had stay in `underlying`: an
   * directly observed outcome stands within its assessed scope. A stale declaration supplies a reason, not a verdict.
   */
  | {
      readonly kind: "declared";
      readonly record: RequirementRecord;
      readonly declaration: PlannedDeclaration;
      readonly underlying: PlannedCaseRecord;
      readonly statementMismatch?: ImplementationStatementMismatch;
    }
  /** A service's observed part and the app's separate duty under the same Core record. */
  | {
      readonly kind: "scoped";
      readonly record: RequirementRecord;
      readonly cases: readonly AssertionPlanItem[];
      readonly appDuty: OtherPartyDuty;
      readonly serviceDuty: string;
      readonly owes?: string;
      /** Who must act when no assertion is planned for the service's part: the suite writes one, or the target cites it. */
      readonly uncoveredCause?: "suite" | "target";
    }
  /** Not run before anything runs. `suite` means this suite has no case; `target` means an input is missing. */
  | {
      readonly kind: "gap";
      readonly record: RequirementRecord;
      readonly cause: "suite" | "target";
      readonly text: string;
    };

/** A planned record a declaration can sit over: one a case, a slot or a missing suite case would have decided. */
export type PlannedCaseRecord = Extract<PlannedRecord, { readonly kind: "cases" | "statement-slot" | "gap" }>;

/** Exact existing legacy assertion links; callers keep unlinked and shared cases unless all their records are opted out. */
export function legacyLinkedRecords(roles: readonly ClauseRole[]): ReadonlyMap<string, readonly RequirementRecord[]> {
  const links = CORE_RECORDS.filter((record) => roles.includes(record.role)).flatMap(legacyPlanItems);
  return new Map(
    [...Map.groupBy(links, (item) => item.legacy?.caseId)].flatMap(([caseId, items]) =>
      caseId === undefined ? [] : [[caseId, items.map(({ requirement }) => requirement)] as const]
    )
  );
}

/** The cases a planned entry runs, including those under a declaration. */
function entryCases(entry: PlannedRecord): readonly AssertionPlanItem[] {
  if (entry.kind === "declared") {
    return entryCases(entry.underlying);
  }
  return entry.kind === "cases" || entry.kind === "scoped" ? entry.cases : [];
}

/** A declaration sits over a record a case, a slot or a missing suite case would decide; never over another outcome. */
function declaredEntry(
  entry: PlannedRecord,
  declarations: TargetDeclarations | undefined,
  statementMismatch: ImplementationStatementMismatch | undefined
): PlannedRecord {
  const declaration = declarationFor(entry.record, declarations);
  const sits =
    entry.kind === "cases" || entry.kind === "statement-slot" || (entry.kind === "gap" && entry.cause === "suite");
  return declaration && sits
    ? {
        kind: "declared",
        record: entry.record,
        declaration,
        underlying: entry,
        ...(statementMismatch && { statementMismatch }),
      }
    : entry;
}

export interface AssessmentPlan {
  /** Every case to run, once. */
  readonly cases: readonly AssertionPlanItem[];
  /** One entry per in-scope record, in Core order. */
  readonly entries: readonly PlannedRecord[];
  readonly implementationStatement?: ImplementationStatement;
  /** Records of roles the subject does not claim. */
  readonly outOfScope: readonly RequirementRecord[];
  readonly statementMismatch?: ImplementationStatementMismatch;
}

const isCoreRole = (role: ClauseRole) => CORE_ROLES.some((core) => core === role);

/** The roles whose records the legacy runner's results can decide. The same run's legacy cases are their result path. */
const LEGACY_ROLES: readonly ClauseRole[] = ["client", "authorization-server", "resource-server"];

/**
 * The legacy cases with an isolated judgement or a clause-matrix link to this record, as plan items keyed
 * by the record id (`<legacy caseId>@<record id>`), so one legacy case linked
 * from several records is one assertion per record and never a repeated case
 * id. Only a client, authorization-server or resource-server record with no
 * family case takes this path: a family case already decides its record. A
 * linked case filed under another role earns the record no credit either way; it
 * stays in the plan as an explicit row only when the record has no case of its own role.
 */
function legacyPlanItems(record: RequirementRecord): readonly AssertionPlanItem[] {
  if (!LEGACY_ROLES.includes(record.role) || record.evidenceMethod === "signed-statement") {
    return [];
  }
  const explicit = LEGACY_RECORD_CASES[record.id];
  if (explicit) {
    return explicit.caseIds
      .filter((caseId) => caseRole(caseId) === record.role)
      .map((caseId) => ({
        caseId: `${caseId}@${record.id}`,
        requirement: record,
        legacy: {
          caseId,
          perRecord: true,
          ...(explicit.sample && { partial: { scope: "sample", reason: explicit.sample } }),
        },
      }));
  }
  const clause = clauseById(record.id);
  if (!clause || clause.caseIds.length === 0 || !clause.role.includes(record.role)) {
    return [];
  }
  const linked = clause.caseIds.map((caseId) => {
    const role = caseRole(caseId);
    return {
      caseId: `${caseId}@${record.id}`,
      requirement: record,
      legacy: {
        caseId,
        ...((PER_RECORD_LEGACY_CASES.has(caseId) || RESOURCE_PER_RECORD_LEGACY_CASES.has(caseId)) && {
          perRecord: true as const,
        }),
        ...(clause.partial?.[record.role] && { partial: clause.partial[record.role] }),
        ...(clause.gapNote && { gapNote: clause.gapNote }),
        ...(role !== record.role && { otherRole: role ?? "unresolved" }),
      },
    };
  });
  // A clause two roles share links each role's cases. A client record keeps its own role's cases: the server's cases
  // observe the server, so listing them beside the client's would leave the client record unresolved whatever the
  // client did. Only a record with no case of its own role keeps the other role's cases, as a visible gap.
  const own = linked.filter(({ legacy }) => legacy.otherRole === undefined);
  return own.length > 0 ? own : linked;
}

/**
 * A record no family case asserts: the reason its duty is not tested directly, else the legacy cases its clause-matrix
 * row links or that judge the record separately, else optional for a MAY record, else a suite gap.
 */
function uncoveredEntry(record: RequirementRecord, reasons: ReadonlyMap<string, string>): PlannedRecord {
  const untestedReason = reasons.get(record.id);
  if (untestedReason !== undefined) {
    return { kind: "not-tested", record, reason: untestedReason };
  }
  const legacy = legacyPlanItems(record);
  if (legacy.length > 0) {
    return { kind: "cases", record, cases: legacy };
  }
  if (record.level === "may") {
    return { kind: "optional", record };
  }
  return {
    kind: "gap",
    record,
    cause: "suite",
    text: `Suite case for ${record.id} (${record.evidenceMethod}); no case asserts this record yet`,
  };
}

function scopedEntry(
  record: RequirementRecord,
  candidates: readonly AssertionPlanItem[],
  declarations: TargetDeclarations | undefined
): PlannedRecord | undefined {
  const allocation = (declarations?.hostedClientDuties?.[record.id] ?? CORE_CLIENT_DUTIES[record.id])?.service;
  const app = allocation && declarationFor(record, declarations);
  if (!(allocation && app?.kind === "other-party")) {
    return;
  }
  const familyIds = new Set(candidates.map(({ caseId }) => caseId));
  const legacyOnly = legacyPlanItems(record).filter(({ caseId }) => !familyIds.has(caseId));
  const found = [...candidates, ...legacyOnly].filter(({ caseId }) => allocation.caseIds.includes(caseId));
  const unregistered = allocation.caseIds.filter((id) => !found.some(({ caseId }) => caseId === id));
  // A registered hosted-client assertion for this record that the statement does not cite: the target must cite it.
  const uncited = [
    ...new Set(
      candidates
        .filter(({ caseId, hostedClientOnly }) => hostedClientOnly && !allocation.caseIds.includes(caseId))
        .map(({ caseId }) => caseId)
    ),
  ];
  const uncovered = found.length === 0 && uncited.length > 0;
  const citation = `A statement that cites ${uncited.join(", ")}, the registered assertions of the service's part of ${record.id}`;
  const registered = uncovered ? citation : allocation.owes;
  const owes = unregistered.length ? `Registered assertions for ${unregistered.join(", ")}` : registered;
  return {
    kind: "scoped",
    record,
    cases: found.map((item) => ({ ...item, assessedPart: allocation.basis })),
    appDuty: app.duty,
    serviceDuty: allocation.basis,
    ...(owes === undefined ? {} : { owes }),
    ...(found.length === 0 && { uncoveredCause: uncovered ? ("target" as const) : ("suite" as const) }),
  };
}

function regularEntry(
  record: RequirementRecord,
  candidates: readonly AssertionPlanItem[],
  reasons: ReadonlyMap<string, string>
): PlannedRecord {
  if (record.evidenceMethod === "aggregate") {
    return { kind: "aggregate", record };
  }
  if (record.evidenceMethod === "signed-statement") {
    return { kind: "statement-slot", record };
  }
  const cases = candidates.filter((item) => !item.hostedClientOnly);
  return cases.length ? { kind: "cases", record, cases } : uncoveredEntry(record, reasons);
}

/**
 * Plan every Core duty for the claimed roles.
 *
 * A signed-statement record always gets a statement slot. Other records get each case that asserts the id. A record in
 * `notTested` with no case gets its reason. A client, authorization-server or resource-server record no family case
 * asserts gets the legacy cases its clause-matrix row links, partial rows included. A MAY record with no case is
 * optional. Any other record without a case is Uncovered for a suite gap. An external actor's records are assessed only when that actor's artifact is supplied.
 *
 * A target's `declarations` sit over the records they name, never over an observed outcome: the record keeps its cases,
 * and the declaration fills gaps or identifies the scope of a pass.
 */
export function buildAssessmentPlan({
  roles,
  artifacts = [],
  cases = registeredFamilyCases(),
  records = CORE_RECORDS,
  notTested = NOT_TESTED_DIRECTLY,
  declarations,
}: {
  readonly roles: readonly ClauseRole[];
  readonly artifacts?: readonly ExternalClauseActor[];
  readonly cases?: readonly AssertionPlanItem[];
  readonly records?: readonly RequirementRecord[];
  readonly notTested?: readonly NotTestedRecord[];
  /** What the target declares about its own outcomes. Absent leaves every record planned as before. */
  readonly declarations?: TargetDeclarations | undefined;
}): AssessmentPlan {
  const statement = declarations?.implementationStatement;
  const assessedRevision = declarations?.subjectRevision;
  const statementMismatch =
    statement && assessedRevision !== undefined && statement.revision !== assessedRevision
      ? { reviewedRevision: statement.revision, assessedRevision }
      : undefined;
  const claimed = new Set<ClauseRole>(roles);
  const supplied = new Set<ClauseRole>(artifacts);
  const known = new Set(records.map(({ id }) => id));
  const byRecord = new Map<string, AssertionPlanItem[]>();
  for (const item of cases) {
    if (!known.has(item.requirement.id)) {
      throw new Error(`Case ${item.caseId} asserts unknown requirement record ${item.requirement.id}.`);
    }
    byRecord.set(item.requirement.id, [...(byRecord.get(item.requirement.id) ?? []), item]);
  }
  const regularCases = cases.filter((item) => !item.hostedClientOnly);
  const reasons = notTestedReasons(
    notTested,
    records,
    Map.groupBy(regularCases, ({ requirement }) => requirement.id)
  );
  const entries: PlannedRecord[] = [];
  const outOfScope: RequirementRecord[] = [];
  for (const record of records) {
    if (!claimed.has(record.role)) {
      outOfScope.push(record);
      continue;
    }
    if (!(isCoreRole(record.role) || supplied.has(record.role))) {
      entries.push({
        kind: "gap",
        record,
        cause: "target",
        text: `Artifact from the ${record.role} for ${record.id}`,
      });
      continue;
    }
    const scoped = !statementMismatch && scopedEntry(record, byRecord.get(record.id) ?? [], declarations);
    if (scoped) {
      entries.push(scoped);
      continue;
    }
    const regular = regularEntry(record, byRecord.get(record.id) ?? [], reasons);
    entries.push(declaredEntry(regular, declarations, statementMismatch));
  }
  const plannedCases = entries.flatMap(entryCases);
  const byCaseId = new Map(plannedCases.filter((item) => !item.legacy).map((item) => [item.caseId, item]));
  return {
    entries,
    outOfScope,
    ...(statementMismatch ? { statementMismatch } : statement && { implementationStatement: statement }),
    cases: [...cases.flatMap((item) => byCaseId.get(item.caseId) ?? []), ...plannedCases.filter((item) => item.legacy)],
  };
}

/**
 * A legacy result under the plan's rules, whatever path produced it: a case
 * filed under another role decides nothing here. A passing case with a distinct
 * gap stays undecided. A sampled pass needs a record of what the case observed.
 * An observed failure always stands.
 */
function legacyOutcome(item: AssertionPlanItem, result: AssertionResult): AssertionResult {
  const { legacy } = item;
  if (!legacy) {
    return result;
  }
  if (legacy.otherRole) {
    return {
      caseId: result.caseId,
      outcome: "error",
      reason: reason.suiteError(
        `A ${item.requirement.role} case for ${item.requirement.id}; ${legacy.caseId} is filed under ${legacy.otherRole} and earns no ${item.requirement.role} credit`
      ),
    };
  }
  if (legacy.partial && legacy.partial.scope !== "sample" && result.outcome === "pass") {
    const base = { ...observationProvenance(result), caseId: result.caseId };
    const text = legacy.gapNote ?? legacy.partial.reason;
    // A statement is supplied by its author; a distinct observation needs another suite case.
    return legacy.partial.scope === "statement"
      ? {
          ...base,
          outcome: "not-run",
          reason: reason.input(INPUT.statementList, text),
          evidence: result.evidence,
          observedPass: true,
        }
      : { ...base, outcome: "error", reason: reason.suiteError(text) };
  }
  return result;
}

/** A server verdict rests on what the target answered, so a pass with no recorded exchange has no deciding evidence. */
const serverNeedsExchange = (item: AssertionPlanItem, statuses: readonly number[]) =>
  item.requirement.role !== "client" && statuses.length === 0;

/** The client role's bridge predates the exchange rule and is unchanged; only server passes take it. */
function withoutExchange(item: AssertionPlanItem, legacyCaseId: string, answersInProcess: boolean): AssertionResult {
  // A target that answers in its own process sends no request for any case to record: that is the target's, not a
  // case that forgot to record one. The same case records its exchange against a target reached over HTTP.
  return answersInProcess
    ? {
        caseId: item.caseId,
        outcome: "not-run",
        reason: reason.input(
          INPUT.httpTarget,
          `A target reached over HTTP: this target decided ${item.requirement.id} in its own process through ${legacyCaseId}, so no exchange was sent to record`
        ),
      }
    : {
        caseId: item.caseId,
        outcome: "error",
        reason: reason.suiteError(
          `A recorded exchange from the same run that decides ${item.requirement.id}; ${legacyCaseId} passed without recording one`
        ),
      };
}

const passOf = (
  item: AssertionPlanItem,
  evidence: readonly [AssertionEvidence, ...AssertionEvidence[]],
  result: Pick<CaseResult, "assertion" | "caseId" | "evidence" | "testedExample">
): AssertionResult => {
  const example = item.legacy?.partial?.scope === "sample" ? recordedExample(result) : undefined;
  return {
    caseId: item.caseId,
    outcome: "pass",
    evidence,
    ...(example && sampledPass([example])),
  };
};

const exchangeKey = ({ request, response }: Evidence) => `${request.method} ${request.url} ${response.status}`;

/**
 * With the provenance flag on, a legacy result's exchanges with the recorder's copy attached where the recorder kept
 * the same exchange for the case (`pool`, the case's whole result): only the recorder's rows can decide.
 */
function recorderConfirmed(rows: readonly Evidence[], pool: readonly Evidence[]): readonly Evidence[] {
  const kept = new Map(pool.flatMap((row) => (row.wire ? [[exchangeKey(row), row.wire] as const] : [])));
  return rows.map((row) => {
    const wire = row.wire ?? kept.get(exchangeKey(row));
    return wire && !row.wire ? { ...row, wire } : row;
  });
}

/**
 * The suite-owned text that crosses from a legacy result: its assertion and the HTTP statuses it captured. With the
 * provenance flag on, only the statuses of the recorder's deciding captures count (an appended setup exchange decides
 * nothing), and the rows carry their origin: a legacy case states one assertion and lists the exchanges it rests on,
 * so the assertion is a product capture when that list holds a deciding capture, and untagged otherwise.
 */
function capturedEvidence(
  legacyCaseId: string,
  result: Pick<CaseResult, "assertion" | "evidence">,
  enforced: { readonly pool: readonly Evidence[] } | undefined
) {
  const exchanges = enforced ? recorderConfirmed(result.evidence ?? [], enforced.pool) : (result.evidence ?? []);
  const counted = enforced ? decidingCaptures(exchanges) : exchanges;
  const statuses = [
    ...new Set(
      counted
        .map(({ response }) => response.status)
        .filter((status) => Number.isInteger(status) && status >= 100 && status < 600)
    ),
  ];
  const captured = enforced && statuses.length > 0 ? ({ origin: "product-capture" } as const) : {};
  const evidence = [
    { source: legacyCaseId, observation: result.assertion, ...captured },
    ...statuses.map((status) => ({
      source: "Captured exchange",
      observation: `The case captured HTTP ${status}.`,
      ...(enforced && ({ origin: "product-capture" } as const)),
    })),
  ] as const;
  return { statuses, evidence, captures: decidingCaptures(exchanges), exchanges };
}

/**
 * The verdict for a record a per-record legacy case returned no entry for. A case that could not run passes on its own
 * outcome and who must act. A case that decided, but gave this record no verdict, has a suite defect: the target
 * supplied what the case asked for.
 */
function missingRecordVerdict(
  item: AssertionPlanItem,
  legacy: NonNullable<AssertionPlanItem["legacy"]>,
  aggregate: CaseResult
): CaseVerdictForRecord {
  if (isUndecidedRollUp(aggregate.outcome)) {
    const text = aggregate.reason?.text ?? `A completed observation of ${item.requirement.id} from ${legacy.caseId}`;
    return aggregate.reason && ownerOf(aggregate.reason.code) === "suite"
      ? { outcome: "error", reason: reason.suiteError(text) }
      : { outcome: "not-run", reason: reason.fixture("completed-observation", text) };
  }
  return {
    outcome: "error",
    reason: reason.suiteError(
      `A per-record verdict for ${item.requirement.id} from ${legacy.caseId}, which decided its run but returned none for this record`
    ),
  };
}

function legacyRecordVerdict(
  item: AssertionPlanItem,
  legacy: NonNullable<AssertionPlanItem["legacy"]>,
  aggregate: CaseResult | undefined,
  enforced = false
): CaseVerdictForRecord & Pick<CaseResult, "caseId" | "assertion" | "testedExample"> {
  if (!aggregate) {
    return {
      caseId: legacy.caseId,
      assertion: item.requirement.text,
      outcome: "error",
      reason: reason.suiteError(`Same-run legacy case result for ${legacy.caseId} deciding ${item.requirement.id}`),
    };
  }
  if (!legacy.perRecord) {
    return aggregate;
  }
  const verdict = aggregate.byRecord?.[item.requirement.id] ?? missingRecordVerdict(item, legacy, aggregate);
  // A per-record verdict is the case's own judgement of one record; the exchanges the case recorded while deciding
  // belong to the case, so a record that passed on them keeps them when its verdict carries none of its own. With the
  // provenance flag on it does not: the case's other exchanges may decide another record, so this one names its own.
  const inherited =
    !enforced && verdict.outcome === "pass" && !("evidence" in verdict) && aggregate.evidence
      ? { evidence: aggregate.evidence }
      : {};
  return {
    caseId: legacy.caseId,
    assertion: legacy.partial?.reason ?? item.requirement.text,
    ...inherited,
    ...verdict,
  };
}

/**
 * The same-run legacy results as assertion results for the plan's legacy items.
 * Only suite-authored text and bounded exchange summaries cross. An
 * authorization-server or resource-server pass needs at least one captured exchange. A
 * planned legacy case with no same-run result is an Error naming it, so an
 * assessment built without the legacy run says what is missing instead of
 * reading as a suite gap with no case.
 */
export function legacyAssertionResults(
  plan: AssessmentPlan,
  legacyResults: readonly CaseResult[],
  options: {
    readonly answersInProcess?: boolean;
    /** The provenance flag (ADAPTER-CONTRACT.md 5.1): present means on. Absent, nothing here changes. */
    readonly provenance?: ProvenanceEnforcement;
  } = {}
): readonly AssertionResult[] {
  const enforced = options.provenance !== undefined;
  const byCaseId = new Map(legacyResults.map((result) => [result.caseId, result]));
  return plan.cases.flatMap((item): AssertionResult[] => {
    const { legacy } = item;
    if (!legacy) {
      return [];
    }
    if (legacy.otherRole) {
      return [legacyOutcome(item, { caseId: item.caseId, outcome: "error", reason: reason.suiteError(legacy.caseId) })];
    }
    const aggregate = byCaseId.get(legacy.caseId);
    const result = legacyRecordVerdict(item, legacy, aggregate, enforced);
    const pool = aggregate?.evidence ?? [];
    const { statuses, evidence, captures, exchanges } = capturedEvidence(
      legacy.caseId,
      result,
      enforced ? { pool } : undefined
    );
    // The provenance check reads every exchange the case recorded (a grant's journey may sit in the case's setup).
    const kept = enforced ? { exchanges: [...exchanges, ...pool.filter((row) => !exchanges.includes(row))] } : {};
    const provenance = recordProvenance(result, aggregate);
    switch (result.outcome) {
      case "pass":
        return [
          {
            ...(serverNeedsExchange(item, statuses)
              ? withoutExchange(item, legacy.caseId, options.answersInProcess === true)
              : passOf(item, evidence, result)),
            ...provenance,
            ...kept,
          },
        ];
      case "fail":
        return [
          {
            caseId: item.caseId,
            outcome: "fail",
            ...provenance,
            detail: `The observed behavior failed this check. ${result.assertion}`,
            evidence,
            ...kept,
          },
        ];
      case "not-applicable": {
        const { condition, recordEvidenceGap } = result.applicability ?? {};
        // With the provenance flag on, the case's condition rows are tagged from its deciding captures, as a family
        // case's are; whatever origin the case wrote on them is dropped.
        const bind = (rows: readonly AssertionEvidence[]) => (enforced ? boundOrigins(rows, captures) : rows);
        const [first, ...rest] = bind(result.applicability?.evidence ?? []);
        const declared = result.applicability?.declaredAbsentPath;
        const [discovery, refusal] = declared ? bind([declared.discovery, declared.refusal]) : [];
        const declaredAbsentPath = declared && discovery && refusal ? { ...declared, discovery, refusal } : undefined;
        const { trigger } = item.requirement;
        const applies =
          condition &&
          first &&
          trigger.kind !== "unconditional" &&
          condition.coreLine === trigger.coreLine &&
          condition.condition === trigger.condition;
        // A narrower case that measured its own path absent (discovery does not offer it, a request on it was
        // refused) stands outside this record's trigger: it decides nothing here, and the record's other cases do.
        if (!applies && condition && first && recordEvidenceGap && declaredAbsentPath) {
          return [
            {
              caseId: item.caseId,
              outcome: "not-applicable",
              condition,
              evidence: [first, ...rest],
              absentPath: { ...declaredAbsentPath, gap: recordEvidenceGap },
              ...kept,
            },
          ];
        }
        return applies
          ? [{ caseId: item.caseId, outcome: "not-applicable", condition, evidence: [first, ...rest], ...kept }]
          : [
              {
                caseId: item.caseId,
                outcome: "error",
                reason: reason.suiteError(
                  (condition && first && recordEvidenceGap) ||
                    `Evidence for the planned Core condition of ${item.requirement.id}; ${legacy.caseId} reported not applicable without it`
                ),
              },
            ];
      }
      case "warning":
        return [
          {
            caseId: item.caseId,
            outcome: "error",
            reason: reason.suiteError(
              `A pass/fail verdict for ${item.requirement.id}; ${legacy.caseId} reported only a warning`
            ),
          },
        ];
      default:
        return [undecidedOutcome(item.caseId, provenance, legacy.caseId, result, evidence)];
    }
  });
}

/** A per-record verdict that states its own provenance keeps it; the others take the case's. */
function recordProvenance(result: CaseVerdictForRecord, aggregate: CaseResult | undefined) {
  return observationProvenance(result.observation ?? aggregate?.observation);
}

/** Carry the case's own typed stop and its actual blocking evidence into the record. */
function undecidedOutcome(
  caseId: string,
  provenance: ReturnType<typeof observationProvenance>,
  legacyCaseId: string,
  result: CaseVerdictForRecord,
  observed: readonly [AssertionEvidence, ...AssertionEvidence[]]
): AssertionResult {
  const base = { caseId, ...provenance };
  const stopped = result.reason;
  if (!stopped) {
    return {
      ...base,
      outcome: "not-run",
      reason: reason.fixture("completed-observation", `A completed observation from ${legacyCaseId}`),
    };
  }
  if (result.outcome === "inconclusive" && stopped.code === "rerun") {
    return { ...base, outcome: "inconclusive", reason: { code: stopped.code, text: stopped.text } };
  }
  if (result.outcome === "error" && (stopped.code === "adapter-error" || stopped.code === "suite-error")) {
    return { ...base, outcome: "error", reason: { code: stopped.code, text: stopped.text } };
  }
  if (result.outcome === "not-run" && stopped) {
    const kind = kindOf(stopped.code);
    if (kind === "blocked-by" && result.violation?.recordId === keyOf(stopped.code) && result.violation) {
      return {
        ...base,
        outcome: "not-run",
        reason: stopped as Reason<BlockedByCode>,
        violation: result.violation,
      };
    }
    if (kind === "control" || kind === "input" || kind === "fixture" || kind === "product-answered") {
      // The case observed and passed the part it can see; the rest is the statement's (see AssertionResult observedPass).
      const residue = result.observedPass === true && stopped.code === `input:${INPUT.statementList}`;
      return {
        ...base,
        outcome: "not-run",
        reason: stopped as Reason<NeedCode>,
        ...(residue && { observedPass: true as const, evidence: observed }),
      };
    }
  }
  return {
    ...base,
    outcome: "error",
    reason: reason.suiteError(`A typed stop with its required evidence from ${legacyCaseId}`),
  };
}

/**
 * Check the not-tested table against the Core records and the cases. A listed record must state no
 * requirement, must have no case, and must give a reason. A violation fails the build, not the report.
 */
function notTestedReasons(
  notTested: readonly NotTestedRecord[],
  records: readonly RequirementRecord[],
  byRecord: ReadonlyMap<string, readonly AssertionPlanItem[]>
): ReadonlyMap<string, string> {
  const byId = new Map(records.map((record) => [record.id, record]));
  const reasons = new Map<string, string>();
  for (const { id, reason: untestedReason, negated, maintainers } of notTested) {
    const record = byId.get(id);
    if (!record) {
      // A caller may plan over a subset of the Core records; an entry outside that subset is unchecked here.
      if (CORE_RECORDS.some((core) => core.id === id)) {
        continue;
      }
      throw new Error(`Not-tested entry ${id} names no Core record.`);
    }
    if (maintainers === true) {
      if (!untestedReason.includes("maintainers-list")) {
        throw new Error(`Maintainers' record ${id} must point at the maintainers' list in its reason.`);
      }
    } else if (record.level !== "normative-statement" || statesRequirement(record.text, negated === true)) {
      throw new Error(`Not-tested record ${id} states a requirement; it must have a test or stay a suite gap.`);
    }
    if (byRecord.has(id)) {
      throw new Error(`Not-tested record ${id} is asserted by a case; a record is either tested or not tested.`);
    }
    if (untestedReason.trim().length === 0) {
      throw new Error(`Not-tested record ${id} has no reason.`);
    }
    reasons.set(id, untestedReason);
  }
  return reasons;
}

/** Assess a plan from the results of its cases. Every in-scope record gets one outcome. */
export function assessPlan({
  subject,
  plan,
  results,
  signedStatements,
  suite,
  provenance,
}: {
  readonly suite?: AssessmentSuite;
  /** The provenance flag (ADAPTER-CONTRACT.md 5.1): present means on. */
  readonly provenance?: ProvenanceEnforcement;
  readonly subject: AssessmentSubject;
  readonly plan: AssessmentPlan;
  readonly results: readonly AssertionResult[];
  readonly signedStatements?: readonly SignedStatement[];
}): AssessmentReport {
  const byCaseId = new Map(plan.cases.map((item) => [item.caseId, item]));
  return buildAssessmentReport({
    subject,
    plan: plan.cases,
    results: results.map((result) => {
      const item = byCaseId.get(result.caseId);
      return item ? legacyOutcome(item, result) : result;
    }),
    inventory: plan,
    ...(suite && { suite }),
    ...(signedStatements && { signedStatements }),
    ...(provenance && { provenance }),
  });
}
