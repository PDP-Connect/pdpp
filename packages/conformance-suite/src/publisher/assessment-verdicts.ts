// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The report-verdict rules on the form a run writes as `assessment.json` (assessment version 3, `result.ts`
// `buildAssessmentReport`). There the claims are the records' verdicts and states, and the evidence is the case
// outcomes listed under `required`, `should` and `may`, one per case and record (`<caseId>@<record>`). A Section 9 case
// is one whose id names its scenario (`section9ScenarioId`).
//
// Older version 3 documents can omit observations and review procedure rows.

import {
  isProcessingProfileCondition,
  section9ProcedureById,
  section9ScenarioId,
} from "../report/section9-scenarios.ts";
import type { Role } from "../requirements/catalog.ts";
import { clauseById } from "../requirements/matrix.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import type { Finding } from "./finding.ts";
import { object, rows, text } from "./finding.ts";
import {
  assessmentRoles,
  DEPLOYMENT_CONTENT,
  excludedAssessmentRoles,
  incompleteDeployment,
  incompleteDisclosureDeployment,
  inRoleScope,
  isAssessment,
  outsideRoleScope,
  proceduresInScope,
  scenarioRoles,
  UNSUPPORTED_REPORT_SHAPE,
} from "./report-scope.ts";

/** One case outcome under one record. */
interface Entry {
  readonly absentPath: Record<string, unknown>;
  /** The case id without its `@<record>` suffix. */
  readonly base: string;
  readonly caseId: string;
  readonly condition: Record<string, unknown>;
  readonly evidence: readonly unknown[];
  readonly legacyCaseId: unknown;
  readonly observation: Record<string, unknown>;
  readonly outcome: string;
  readonly recordId: string;
  readonly scenario: string | undefined;
}

function entriesOf(document: Record<string, unknown>): readonly Entry[] {
  return [...rows(document.required), ...rows(document.should), ...rows(document.may)].map((row) => {
    const caseId = text(row.caseId) ? row.caseId : "";
    const base = caseId.split("@")[0] ?? "";
    return {
      absentPath: object(row.absentPath),
      base,
      caseId,
      condition: object(row.condition),
      evidence: Array.isArray(row.evidence) ? row.evidence : [],
      legacyCaseId: object(row.legacy).caseId,
      observation: object(row.observation),
      outcome: String(row.outcome),
      recordId: String(object(row.requirement).id),
      scenario: section9ScenarioId(base),
    };
  });
}

const deploymentOf = (entry: Entry) => object(entry.observation.deployment);
const describesDeployment = (entry: Entry) => "deployment" in entry.observation;
const observedPass = (entry: Entry) => entry.outcome === "pass" && entry.observation.kind === "adapter-observed";
const SHA256 = /^[a-f0-9]{64}$/u;

interface Reading {
  readonly caseRecords: ReadonlyMap<string, string>;
  readonly entries: readonly Entry[];
  readonly excludedRoles: ReadonlyMap<Role, string>;
  readonly observations: ReadonlySet<string>;
  readonly procedures: readonly Record<string, unknown>[];
  readonly processingProfileClaim: Record<string, unknown>;
  readonly records: ReadonlyMap<string, Record<string, unknown>>;
  readonly roles: ReadonlySet<Role>;
  /** Section 9 case outcomes whose scenario names a claimed role. */
  readonly section9: readonly Entry[];
  readonly target: unknown;
}

function read(document: Record<string, unknown>): Reading {
  const recordRows = rows(document.records);
  const roles = assessmentRoles(recordRows);
  const entries = entriesOf(document);
  const target = object(document.subject).id;
  const cases = Map.groupBy(entries, ({ caseId }) => caseId);
  const caseRecords = new Map(
    [...cases].flatMap(([id, [entry, ...duplicates]]) =>
      text(id) && entry && duplicates.length === 0 ? [[id, entry.recordId] as const] : []
    )
  );
  const observations = new Set<string>();
  for (const entry of entries) {
    if (!caseRecords.has(entry.caseId)) continue;
    // A waiver's citation and its absentPath summaries cannot serve as observations.
    const evidence =
      entry.outcome === "not-applicable"
        ? rows(entry.observation.evidence)
        : entry.outcome === "pass" || entry.outcome === "fail"
          ? entry.evidence
          : [];
    for (const item of evidence) {
      const key = evidenceKey(item, caseRecords, entry.recordId, target, entry.caseId);
      if (key) observations.add(key);
    }
  }
  return {
    caseRecords,
    entries,
    excludedRoles: excludedAssessmentRoles(recordRows),
    observations,
    procedures: rows(document.section9Procedures),
    processingProfileClaim: object(document.processingProfileClaim),
    roles,
    records: new Map(recordRows.map((row) => [String(object(row.record).id), row])),
    section9: entries.filter(({ scenario }) => scenario !== undefined && inRoleScope(scenario, roles)),
    target,
  };
}

/** A record marked Pass must have a deciding case result or a supported case waiver. */
function claimOutcomeProblem(reading: Reading, entry: Entry): string | undefined {
  const record = reading.records.get(entry.recordId);
  const absence = caseAbsenceProblem(reading, entry);
  if (absence?.status === "fail") return `${entry.caseId} ${absence.reason}`;
  if (record?.state === "selected" && record.verdict === "pass" && entry.outcome !== "pass") {
    const validAbsence =
      entry.outcome === "not-applicable" &&
      !absence &&
      reading.entries.some((other) => other.recordId === entry.recordId && other.outcome === "pass");
    // A narrower path is not a claim about the record's trigger. Another case can decide that record.
    const decidedElsewhere =
      entry.outcome === "not-applicable" &&
      narrowPathEvidence(entry) &&
      reading.entries.some(
        (other) =>
          other.recordId === entry.recordId && other.outcome === "pass" && other.evidence.some(sourcedObservation)
      );
    if (!validAbsence && !decidedElsewhere) {
      return `${entry.recordId} passed over ${entry.base} (${entry.outcome})`;
    }
  }
  return undefined;
}

function claimBreak(reading: Reading, entry: Entry): string | undefined {
  const outcomeProblem = claimOutcomeProblem(reading, entry);
  if (outcomeProblem) return outcomeProblem;
  if (observedPass(entry) && incompleteDeployment(deploymentOf(entry))) {
    return `${entry.base} adapter-observed-pass-without-a-complete-deployment`;
  }
  if (entry.outcome === "pass") {
    const binding = decisionBindingProblem(reading, entry);
    if (binding) return `${entry.caseId} ${binding}`;
    const record = reading.records.get(entry.recordId);
    if (record?.state === "selected" && record.verdict === "pass" && !hasDecidingObservation(entry)) {
      return `${entry.caseId} claimed-pass-without-a-deciding-observation`;
    }
  }
  return undefined;
}

const catalog = new Map(CORE_RECORDS.map((record) => [record.id, record]));

function sourcedObservation(value: unknown): boolean {
  const { source, observation, appended } = object(value);
  return appended !== true && text(source) && text(observation);
}

function evidenceKey(
  item: unknown,
  caseRecords: ReadonlyMap<string, string>,
  record: string,
  expectedTarget: unknown,
  sourceCase?: string
): string | undefined {
  const { recordId, caseId, role, target, observationId } = object(object(item).binding);
  const matchesRecord =
    caseId === undefined
      ? recordId === record
      : recordId === undefined &&
        text(caseId) &&
        caseRecords.get(caseId) === record &&
        (sourceCase === undefined || caseId === sourceCase);
  if (
    matchesRecord &&
    text(role) &&
    role === catalog.get(record)?.role &&
    text(target) &&
    target === expectedTarget &&
    text(observationId) &&
    sourcedObservation(item)
  ) {
    return JSON.stringify([record, caseId ?? null, role, target, observationId]);
  }
  return undefined;
}

/** Scoped verdict citations must resolve to the deciding case's own observations. */
function decisionBindingProblem({ caseRecords, target }: Reading, entry: Entry): string | undefined {
  const receipts = rows(entry.observation.evidence);
  const citations = entry.evidence.filter((item) => object(item).binding !== undefined);
  if (!citations.length && !receipts.length) return undefined;
  const key = (item: unknown) => evidenceKey(item, caseRecords, entry.recordId, target, entry.caseId);
  const recorded = new Set(receipts.map(key));
  if (
    recorded.size === 0 ||
    recorded.has(undefined) ||
    citations.some((item) => !key(item) || !recorded.has(key(item)))
  ) {
    return "observation-does-not-belong-to-the-deciding-case-role-and-target";
  }
  return undefined;
}

function hasDecidingObservation(entry: Entry): boolean {
  return (
    (entry.outcome === "pass" || entry.outcome === "fail") &&
    hasResultEvidence(entry) &&
    (entry.observation.kind === "protocol-visible" ||
      (entry.observation.kind === "adapter-observed" && !incompleteDeployment(deploymentOf(entry))))
  );
}

function hasResultEvidence(entry: Entry): boolean {
  return entry.evidence.some(sourcedObservation) || rows(entry.observation.evidence).some(sourcedObservation);
}

type AbsenceProblem = Pick<Finding, "reason"> & { status: "fail" | "incomplete" };

function absenceEvidenceProblem(
  { caseRecords, observations, target }: Reading,
  id: string,
  evidence: readonly unknown[]
): AbsenceProblem | undefined {
  if (evidence.length === 0 || !evidence.every(sourcedObservation)) {
    return { status: "fail", reason: "not-applicable-without-sourced-evidence" };
  }
  if (!text(target) || evidence.some((item) => object(item).binding === undefined)) {
    return {
      status: "incomplete",
      reason: "not-applicable-evidence-missing-record-role-target-or-observation-binding",
    };
  }
  if (!evidence.every((item) => observations.has(evidenceKey(item, caseRecords, id, target) ?? ""))) {
    return { status: "fail", reason: "not-applicable-evidence-not-found-for-the-same-record-role-and-target" };
  }
  return undefined;
}

function absenceProblem(
  reading: Reading,
  id: string,
  condition: Record<string, unknown>,
  evidence: readonly unknown[]
): AbsenceProblem | undefined {
  const trigger = catalog.get(id)?.trigger;
  if (
    !trigger ||
    trigger.kind === "unconditional" ||
    condition.coreLine !== trigger.coreLine ||
    condition.condition !== trigger.condition
  ) {
    return { status: "fail", reason: "not-applicable-condition-does-not-match-the-cited-Core-record" };
  }
  return absenceEvidenceProblem(reading, id, evidence);
}

/** A measured absent path can narrow a case, but only the Core trigger can waive a whole record. */
function narrowPathEvidence({ absentPath, condition }: Entry): readonly unknown[] | undefined {
  const { discovery, refusal, path, gap } = absentPath;
  return text(path) &&
    text(gap) &&
    Number.isInteger(condition.coreLine) &&
    text(condition.condition) &&
    sourcedObservation(discovery) &&
    sourcedObservation(refusal) &&
    (object(discovery).source !== object(refusal).source ||
      object(discovery).observation !== object(refusal).observation)
    ? [discovery, refusal]
    : undefined;
}

function caseAbsenceProblem(reading: Reading, entry: Entry): AbsenceProblem | undefined {
  if (entry.outcome !== "not-applicable") return undefined;
  const narrow = narrowPathEvidence(entry);
  if (!narrow) {
    const problem = absenceProblem(reading, entry.recordId, entry.condition, entry.evidence);
    // A report that supplies a receipt bundle claims independent provenance. It must resolve its citations.
    return problem?.status === "incomplete" && Array.isArray(entry.observation.evidence)
      ? { status: "fail", reason: problem.reason }
      : problem;
  }
  const [discovery, refusal] = narrow.map((item) => object(object(item).binding).observationId);
  return text(discovery) && discovery === refusal
    ? { status: "fail", reason: "absent-path-requires-distinct-discovery-and-refusal-observations" }
    : absenceEvidenceProblem(reading, entry.recordId, narrow);
}

/** A record never passes on Not applicable cases alone. */
function notApplicableProblems(reading: Reading, scope: readonly Entry[]): readonly AbsenceProblem[] {
  const { entries, records } = reading;
  const unsourced = scope.flatMap((entry) => {
    const problem = caseAbsenceProblem(reading, entry);
    return problem ? [{ ...problem, reason: `${entry.caseId} ${problem.reason}` }] : [];
  });
  const passedOnNone = [...new Set(scope.map(({ recordId }) => recordId))].flatMap((id) => {
    const record = records.get(id);
    const under = entries.filter(({ recordId }) => recordId === id);
    return record?.state === "selected" &&
      record.verdict === "pass" &&
      under.length > 0 &&
      under.every(({ outcome }) => outcome === "not-applicable")
      ? [{ status: "fail" as const, reason: `${id} passed-on-not-applicable-cases-only` }]
      : [];
  });
  return [...unsourced, ...passedOnNone];
}

function absenceFinding(rule: string, problems: readonly AbsenceProblem[]): Finding | undefined {
  const status = problems.some((problem) => problem.status === "fail") ? "fail" : "incomplete";
  const reasons = problems.map(({ reason }) => reason);
  return reasons.length ? { rule, status, reason: [...new Set(reasons)].join("; ") } : undefined;
}

function grouped(rule: string, name: string, scope: readonly Entry[], breaks: readonly string[]): Finding {
  if (scope.length === 0) {
    return { rule, status: "incomplete", reason: `no-case-outcome-in-scope: ${name}` };
  }
  return breaks.length
    ? { rule, status: "fail", reason: [...new Set(breaks)].join("; ") }
    : { rule, status: "pass", reason: `every-record-holds-to-its-case-outcomes: ${name}` };
}

function claimFinding(reading: Reading, rule: string, name: string, scope: readonly Entry[]): Finding {
  const result = grouped(
    rule,
    name,
    scope,
    scope.flatMap((entry) => claimBreak(reading, entry) ?? [])
  );
  return result.status === "pass" &&
    !scope.some(
      (entry) =>
        hasDecidingObservation(entry) || (entry.outcome === "not-applicable" && !caseAbsenceProblem(reading, entry))
    )
    ? { rule, status: "incomplete", reason: `no-deciding-observation-in-scope: ${name}` }
    : result;
}

/** Core 2694: an unobserved disclosure assertion cannot establish compliance. */
function disclosureFinding(reading: Reading, scope: readonly Entry[]): Finding {
  const rule = "IR-report-2";
  const claims = claimFinding(reading, rule, "independent-recipient scenarios O", scope);
  if (claims.status === "fail") return claims;
  const deploymentGaps = scope.filter(
    (entry) =>
      entry.outcome === "pass" &&
      entry.scenario !== undefined &&
      scenarioRoles(entry.scenario).includes("client") &&
      (!observedPass(entry) || incompleteDisclosureDeployment(deploymentOf(entry)))
  );
  if (deploymentGaps.length) {
    return {
      rule,
      status: "fail",
      reason: `client-disclosure-pass-without-tested-surfaces: ${deploymentGaps.map(({ caseId }) => caseId).join(", ")}`,
    };
  }
  const missing = scope
    .filter((entry) => {
      if (entry.outcome === "not-applicable") return caseAbsenceProblem(reading, entry) !== undefined;
      return !hasDecidingObservation(entry) || decisionBindingProblem(reading, entry) !== undefined;
    })
    .map(({ caseId }) => caseId);
  const reported = new Set(reading.procedures.map(({ id }) => id));
  for (const id of proceduresInScope(reading.roles).filter(
    (procedure) => procedure.startsWith("O") && reported.has(procedure)
  )) {
    const procedure = exactProcedure(reading, id);
    const definition = section9ProcedureById(id);
    const evidence = rows(procedure?.evidenceByRole);
    for (const role of definition?.roles ?? []) {
      if (!reading.roles.has(role)) continue;
      const outcome = roleOutcome(evidence, role);
      const credited =
        procedure?.verdict === "not-applicable" || outcome === "not-applicable"
          ? procedure && procedureAbsenceStatus(reading, id, procedure, role) === "pass"
          : procedure?.kind === definition?.kind && (outcome === "reviewed" || outcome === "failed");
      if (!credited) missing.push(`${id}/${role}`);
    }
  }
  return missing.length
    ? { rule, status: "incomplete", reason: `missing-disclosure-observation: ${[...new Set(missing)].join(", ")}` }
    : claims;
}

/** Core 2660: an unsupported optional capability is Not applicable with claim or metadata evidence, never passed. */
function capabilityFinding(reading: Reading): Finding {
  const records = [...reading.records.values()];
  const capability = records.filter(
    ({ state, basis }) => state === "not-applicable" && String(object(basis).code).startsWith("capability:")
  );
  const notApplicable = reading.entries.filter(({ outcome }) => outcome === "not-applicable");
  if (capability.length === 0 && notApplicable.length === 0) {
    return { rule: "HD-test-2", status: "incomplete", reason: "no-not-applicable-record-or-case-in-the-document" };
  }
  const unevidenced = capability.flatMap(({ record, basis, caseIds }): readonly AbsenceProblem[] => {
    const id = String(object(record).id);
    const cases = Array.isArray(caseIds)
      ? reading.entries.filter((entry) => entry.recordId === id && caseIds.includes(entry.caseId))
      : [];
    const triggerCases = clauseById(id)?.triggerAbsentCaseIds;
    // The suite lets a designated trigger case settle applicability independently of other diagnostic results.
    const measuredTrigger = cases.some(
      (entry) =>
        entry.outcome === "not-applicable" &&
        Object.keys(entry.absentPath).length === 0 &&
        triggerCases?.includes(text(entry.legacyCaseId) ? entry.legacyCaseId : entry.base) &&
        caseAbsenceProblem(reading, entry)?.status !== "fail"
    );
    if (!measuredTrigger && cases.some(({ outcome }) => outcome === "pass")) {
      return [{ status: "fail", reason: `${id} passed-despite-declared-capability-absence` }];
    }
    const { evidence, condition } = object(basis);
    const problem = absenceProblem(reading, id, object(condition), Array.isArray(evidence) ? evidence : []);
    return problem ? [{ ...problem, reason: `${id} ${problem.reason}` }] : [];
  });
  return (
    absenceFinding("HD-test-2", [...unevidenced, ...notApplicableProblems(reading, notApplicable)]) ?? {
      rule: "HD-test-2",
      status: "pass",
      reason: "every-not-applicable-carries-its-condition-and-evidence",
    }
  );
}

/** C7 and O9: a processing-dependent case is Not applicable with evidence, never passed over. */
function processingFinding(reading: Reading, rule: string, name: string, scope: readonly Entry[]): Finding {
  const claims = claimFinding(reading, rule, name, scope);
  return claims.status === "fail" ? claims : (absenceFinding(rule, notApplicableProblems(reading, scope)) ?? claims);
}

function declaredProfiles(claim: Record<string, unknown>): readonly unknown[] | undefined {
  return claim.status === "declared" &&
    text(claim.sourceSha256) &&
    SHA256.test(claim.sourceSha256) &&
    Array.isArray(claim.profiles)
    ? claim.profiles
    : undefined;
}

function procedureAbsenceStatus(
  { processingProfileClaim, target }: Reading,
  id: string,
  procedure: Record<string, unknown>,
  role: Role
): "pass" | "fail" | "incomplete" {
  const condition = section9ProcedureById(id)?.condition;
  if (
    procedure.verdict !== "not-applicable" ||
    !isProcessingProfileCondition(condition) ||
    procedure.applicableWhen !== condition ||
    declaredProfiles(processingProfileClaim)?.length !== 0 ||
    object(procedure.sourcedAbsence).sourceSha256 !== processingProfileClaim.sourceSha256
  )
    return "fail";
  return roleOutcome(rows(procedure.evidenceByRole), role) === "not-applicable" &&
    text(target) &&
    rows(processingProfileClaim.procedureScopes).some(
      (scope) => scope.caseId === id && scope.role === role && scope.target === target
    )
    ? "pass"
    : "incomplete";
}

/** A single unambiguous finding is required for each named role. */
function roleOutcome(evidence: readonly Record<string, unknown>[], role: Role): unknown {
  const findings = evidence.filter((entry) => entry.role === role);
  return findings.length === 1 ? findings[0]?.outcome : undefined;
}

function exactProcedure({ procedures }: Reading, id: string): Record<string, unknown> | undefined {
  const matches = procedures.filter((entry) => entry.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}

function profileKey(value: unknown): string | undefined {
  const { idSha256, versionSha256, documentSha256 } = object(value);
  const digests = [idSha256, versionSha256, documentSha256];
  return digests.every((digest) => text(digest) && SHA256.test(digest)) ? digests.join("/") : undefined;
}

function procedureObservations({ processingProfileClaim, target }: Reading, id: unknown, role: Role) {
  return rows(processingProfileClaim.procedureObservations).filter(
    (receipt) => receipt.caseId === id && receipt.role === role && receipt.target === target
  );
}

/** A reviewed procedure must carry the receipts for the profiles it claims to have exercised. */
function profileProcedureStatus(
  reading: Reading,
  procedure: Record<string, unknown>,
  role: Role,
  inventory: readonly unknown[],
  requireAll: boolean
): "pass" | "fail" | "incomplete" {
  const outcome = roleOutcome(rows(procedure.evidenceByRole), role);
  if (outcome !== "reviewed" && outcome !== "failed") {
    return procedure.verdict === "pass" || outcome === "not-applicable" ? "fail" : "incomplete";
  }
  const advertised = new Set(
    inventory.map((profile) => (object(profile).status === "declared" ? profileKey(profile) : undefined))
  );
  if (!text(reading.target) || advertised.has(undefined) || advertised.size !== inventory.length) return "fail";
  const receipts = procedureObservations(reading, procedure.id, role);
  const covered = new Set(receipts.map(profileKey));
  if (
    !receipts.length ||
    new Set(receipts.map(({ observationId }) => observationId)).size !== receipts.length ||
    covered.size !== receipts.length ||
    receipts.some(
      (receipt) =>
        !text(receipt.observationId) ||
        !advertised.has(profileKey(receipt)) ||
        (receipt.outcome !== "reviewed" && receipt.outcome !== "failed")
    ) ||
    (outcome === "failed") !== receipts.some((receipt) => receipt.outcome === "failed") ||
    (requireAll && covered.size !== advertised.size)
  )
    return "fail";
  return "pass";
}

function cessationProcedureGap(
  id: string,
  procedure: Record<string, unknown> | undefined,
  reading: Reading,
  inventory: readonly unknown[] | undefined
): { missing?: readonly string[]; broken?: string } {
  if (!procedure) {
    return { missing: [id] };
  }
  const { verdict } = procedure;
  if ((verdict === "pass" && !inventory?.length) || (verdict === "fail" && inventory?.length === 0)) {
    return { broken: `${id} reports ${verdict} without establishing the processing condition` };
  }
  const missing: string[] = [];
  for (const role of (section9ProcedureById(id)?.roles ?? []).filter((role) => reading.roles.has(role))) {
    const status =
      verdict === "not-applicable"
        ? procedureAbsenceStatus(reading, id, procedure, role)
        : inventory?.length
          ? profileProcedureStatus(reading, procedure, role, inventory, true)
          : "incomplete";
    if (status === "fail") return { broken: `${id}/${role} lacks a matching observation for its processing claim` };
    if (status === "incomplete") missing.push(`${id}/${role}`);
  }
  return { missing };
}

function cessationFinding(reading: Reading): Finding {
  const rule = "C7-2";
  const outside = outsideRoleScope(rule, "C7", reading.excludedRoles);
  if (outside) {
    return outside;
  }
  const cases = reading.section9.filter(({ scenario }) => scenario === "C7");
  const caseCheck = processingFinding(reading, rule, "scenario C7", cases);
  if (caseCheck.status === "fail") {
    return caseCheck;
  }
  const claim = reading.processingProfileClaim;
  const inventory = declaredProfiles(claim);
  const missing: string[] = [];
  const breaks: string[] = [];
  if (!inventory) {
    missing.push("sourced-processing-profile-inventory");
  }
  if (inventory?.length === 0) {
    breaks.push(
      ...cases
        .filter(({ outcome }) => outcome === "pass")
        .map(({ caseId }) => `${caseId} passed despite the empty processing profile inventory`)
    );
  }
  const procedures = proceduresInScope(reading.roles).filter((id) => id.startsWith("C7."));
  for (const id of procedures) {
    const gap = cessationProcedureGap(id, exactProcedure(reading, id), reading, inventory);
    missing.push(...(gap.missing ?? []));
    if (gap.broken) {
      breaks.push(gap.broken);
    }
  }
  if (breaks.length > 0) {
    return { rule, status: "fail", reason: breaks.join("; ") };
  }
  if (cases.length > 0 && caseCheck.status === "incomplete") return caseCheck;
  if (inventory?.length && missing.length) {
    missing.push("procedure-evidence-bound-to-each-supported-profile");
  }
  return missing.length
    ? { rule, status: "incomplete", reason: `missing-C7-evidence: ${missing.join(", ")}` }
    : {
        rule,
        status: "pass",
        reason: inventory?.length
          ? "every-supported-profile-has-its-own-C7-procedure-observations"
          : "every-C7-procedure-and-role-reports-sourced-profile-absence",
      };
}

function learnedParameterFinding(reading: Reading): Finding {
  const rule = "O9a-1";
  const outside = outsideRoleScope(rule, "O9a", reading.excludedRoles);
  if (outside) {
    return outside;
  }
  const cases = reading.section9.filter(({ scenario }) => scenario === "O9a");
  const caseCheck = processingFinding(reading, rule, "scenario O9a", cases);
  if (caseCheck.status === "fail") {
    return caseCheck;
  }
  const claim = reading.processingProfileClaim;
  const procedureId = "O9a.supported-profile";
  const procedure = exactProcedure(reading, procedureId);
  const inventory = declaredProfiles(claim);
  const decided = cases.filter(({ outcome }) => outcome === "pass" || outcome === "fail");
  if (procedure?.verdict === "not-applicable") {
    const status = procedureAbsenceStatus(reading, procedureId, procedure, "client");
    if (status === "fail" || decided.length > 0) {
      return {
        rule,
        status: "fail",
        reason: `${procedureId} reports Not applicable without consistent sourced absence`,
      };
    }
    return cases.length > 0 && caseCheck.status === "incomplete"
      ? caseCheck
      : status === "pass"
        ? { rule, status, reason: "the-O9a-procedure-reports-sourced-profile-absence" }
        : { rule, status, reason: `missing-procedure-absence-observation: ${procedureId}/client` };
  }
  if (inventory?.length === 0 && decided.length > 0) {
    return { rule, status: "fail", reason: "O9a-scored-despite-the-empty-processing-profile-inventory" };
  }
  if (decided.length > 0 || procedure?.verdict === "pass") {
    const observations = new Set(
      procedureObservations(reading, procedureId, "client").map(({ observationId }) => observationId)
    );
    if (
      procedure &&
      inventory?.length &&
      profileProcedureStatus(reading, procedure, "client", inventory, false) === "pass" &&
      decided.length > 0 &&
      decided.every(
        (entry) =>
          hasDecidingObservation(entry) &&
          !decisionBindingProblem(reading, entry) &&
          observations.has(entry.observation.processingProfileObservationId)
      )
    )
      return { rule, status: "pass", reason: "O9a-release-observation-has-a-bound-supported-profile" };
    return { rule, status: "fail", reason: "O9a-scored-without-a-bound-supported-profile-and-release-observation" };
  }
  if (
    cases.some(
      (entry) => entry.outcome === "not-applicable" && entry.recordId === "O9a-2" && !narrowPathEvidence(entry)
    )
  ) {
    return caseCheck;
  }
  return { rule, status: "incomplete", reason: `missing-O9a-processing-authority-or-sourced-absence: ${procedureId}` };
}

/** Core 2660: the report identifies the exercised storage failure domains. */
function failureDomainFinding(reading: Reading): Finding {
  const scope = reading.section9.filter(
    ({ scenario, observation }) => !scenario?.startsWith("O") && observation.kind === "adapter-observed"
  );
  const absence = absenceFinding("HD-report-3", notApplicableProblems(reading, scope));
  if (absence?.status === "fail") return absence;
  const seen = scope.filter(({ outcome }) => outcome === "pass" || outcome === "fail");
  if (seen.length === 0) {
    return { rule: "HD-report-3", status: "incomplete", reason: "no-adapter-observed-case-in-scope" };
  }
  const empty = seen.filter((entry) => {
    const domains = deploymentOf(entry).failureDomains;
    const unverified = deploymentOf(entry).unverified;
    return (
      !hasResultEvidence(entry) ||
      decisionBindingProblem(reading, entry) !== undefined ||
      !(Array.isArray(domains) && domains.length > 0 && domains.every(text)) ||
      (Array.isArray(unverified) && domains.every((domain) => unverified.includes(domain)))
    );
  });
  return empty.length
    ? {
        rule: "HD-report-3",
        status: "fail",
        reason: `no-storage-failure-domain-named: ${empty.map((e) => e.caseId).join(", ")}`,
      }
    : { rule: "HD-report-3", status: "pass", reason: "every-adapter-observed-case-names-its-failure-domains" };
}

function deploymentFinding(reading: Reading, rule: keyof typeof DEPLOYMENT_CONTENT): Finding {
  const [scenario, missing] = DEPLOYMENT_CONTENT[rule];
  const outside = outsideRoleScope(rule, scenario, reading.excludedRoles);
  if (outside) {
    return outside;
  }
  const scope = reading.section9.filter((entry) => entry.scenario === scenario);
  const absence = absenceFinding(rule, notApplicableProblems(reading, scope));
  if (absence?.status === "fail") return absence;
  const passes = scope.filter(observedPass);
  if (passes.length === 0) {
    return { rule, status: "incomplete", reason: `no-adapter-observed-pass-in-scope: ${scenario}` };
  }
  const broken = passes.flatMap((entry) => {
    const deployment = deploymentOf(entry);
    const why =
      decisionBindingProblem(reading, entry) ??
      (!hasResultEvidence(entry) ? "no-sourced-case-observation" : undefined) ??
      missing(deployment) ??
      (rule === "C2-2" && incompleteDeployment(deployment) ? "incomplete-cessation-observation" : undefined);
    return why ? [`${entry.base} ${why}`] : [];
  });
  return broken.length
    ? { rule, status: "fail", reason: broken.join("; ") }
    : { rule, status: "pass", reason: `every-observed-pass-records-what-${scenario}-requires` };
}

function unobservedPathFinding(reading: Reading): Finding {
  const outside = outsideRoleScope("C8-5", "C8", reading.excludedRoles);
  if (outside) {
    return outside;
  }
  const scope = reading.section9.filter((entry) => entry.scenario === "C8");
  const absence = absenceFinding("C8-5", notApplicableProblems(reading, scope));
  if (absence?.status === "fail") return absence;
  const passes = scope.filter(
    (entry) =>
      entry.scenario === "C8" && entry.outcome === "pass" && (describesDeployment(entry) || observedPass(entry))
  );
  const broken = passes.filter((entry) => {
    const deployment = deploymentOf(entry);
    return (
      !hasResultEvidence(entry) ||
      decisionBindingProblem(reading, entry) !== undefined ||
      incompleteDeployment(deployment) ||
      (Array.isArray(deployment.unverified) && deployment.unverified.length > 0)
    );
  });
  const unobserved = [
    ...broken.map(({ base }) => base),
    ...scope.filter((entry) => entry.outcome !== "pass" && claimBreak(reading, entry)).map(({ base }) => base),
  ];
  return unobserved.length
    ? { rule: "C8-5", status: "fail", reason: `pass-with-an-unobserved-path: ${unobserved.join(", ")}` }
    : passes.length
      ? { rule: "C8-5", status: "pass", reason: "no-C8-pass-leaves-a-path-unobserved" }
      : { rule: "C8-5", status: "incomplete", reason: "no-C8-pass-with-adapter-observation-or-deployment" };
}

/**
 * Core 2660: tests run mandatory and supported subcases. A pending review cannot show that the procedure ran.
 */
function subcaseFinding(reading: Reading): Finding {
  if (reading.roles.size === 0) {
    return { rule: "HD-test-1", status: "incomplete", reason: "report-claims-no-core-role" };
  }
  const present = new Set(reading.entries.map(({ caseId }) => caseId));
  const listed = [...reading.records.values()].flatMap(({ state, caseIds }) =>
    state === "selected" && Array.isArray(caseIds) ? caseIds.map(String) : []
  );
  const cases = listed.filter((id) => {
    const scenario = section9ScenarioId(id);
    return scenario !== undefined && inRoleScope(scenario, reading.roles) && !present.has(id);
  });
  const procedures = proceduresInScope(reading.roles);
  const reportedProcedures = new Set(reading.procedures.map(({ id }) => id));
  if (!listed.length && !reading.section9.length && !reading.procedures.length) {
    return { rule: "HD-test-1", status: "incomplete", reason: "no-subcase-execution-in-the-document" };
  }
  const missing = [...new Set([...procedures.filter((id) => !reportedProcedures.has(id)), ...cases])];
  if (missing.length) {
    return { rule: "HD-test-1", status: "fail", reason: `subcases-without-a-row: ${missing.join(", ")}` };
  }
  const contradictions = reading.section9.flatMap((entry) => {
    const binding = decisionBindingProblem(reading, entry);
    if (entry.outcome === "pass" && binding) return [`${entry.caseId} ${binding}`];
    if (
      entry.outcome === "pass" &&
      !hasResultEvidence(entry) &&
      reading.records.get(entry.recordId)?.verdict === "pass"
    ) {
      return [`${entry.caseId} claimed-pass-without-a-subcase-result`];
    }
    return claimOutcomeProblem(reading, entry) ?? [];
  });
  if (contradictions.length) {
    return { rule: "HD-test-1", status: "fail", reason: contradictions.join("; ") };
  }
  const pending = procedures.flatMap((id) => {
    const procedure = exactProcedure(reading, id);
    const evidence = rows(procedure?.evidenceByRole);
    return (section9ProcedureById(id)?.roles ?? [])
      .filter((role) => reading.roles.has(role))
      .filter((role) => {
        const outcome = roleOutcome(evidence, role);
        if (procedure?.verdict === "not-applicable" || outcome === "not-applicable") {
          return !procedure || procedureAbsenceStatus(reading, id, procedure, role) !== "pass";
        }
        return outcome !== "reviewed" && outcome !== "failed";
      })
      .map((role) => `${id}/${role}`);
  });
  pending.push(
    ...reading.section9
      .filter((entry) =>
        entry.outcome === "not-applicable"
          ? caseAbsenceProblem(reading, entry)
          : (entry.outcome !== "pass" && entry.outcome !== "fail") || !hasResultEvidence(entry)
      )
      .map(({ caseId }) => caseId)
  );
  return pending.length
    ? {
        rule: "HD-test-1",
        status: "incomplete",
        reason: `missing-subcase-execution-or-absence-evidence: ${pending.join(", ")}`,
      }
    : {
        rule: "HD-test-1",
        status: "pass",
        reason: "every-listed-subcase-has-an-outcome-and-every-procedure-has-role-evidence",
      };
}

export const REPORT_VERDICT_RULES = [
  "HD-report-2",
  "IR-report-2",
  "HD-report-3",
  "HD-test-2",
  "C7-2",
  "O9a-1",
  "C2-2",
  "C2-3",
  "C8-4",
  "C8-5",
  "HD-test-1",
] as const;

/** The report-verdict findings on an assessment version 3 document. */
export function assessmentFindings(document: Record<string, unknown>): readonly Finding[] {
  if (!isAssessment(document)) {
    return REPORT_VERDICT_RULES.map((rule) => ({ rule, status: "incomplete", reason: UNSUPPORTED_REPORT_SHAPE }));
  }
  const reading = read(document);
  const { section9 } = reading;
  const disclosure = (entry: Entry) => entry.scenario?.startsWith("O") === true;
  return [
    claimFinding(
      reading,
      "HD-report-2",
      "scenarios P, C and D",
      section9.filter((e) => !disclosure(e))
    ),
    disclosureFinding(reading, section9.filter(disclosure)),
    failureDomainFinding(reading),
    capabilityFinding(reading),
    cessationFinding(reading),
    learnedParameterFinding(reading),
    deploymentFinding(reading, "C2-2"),
    deploymentFinding(reading, "C2-3"),
    deploymentFinding(reading, "C8-4"),
    unobservedPathFinding(reading),
    subcaseFinding(reading),
  ];
}
