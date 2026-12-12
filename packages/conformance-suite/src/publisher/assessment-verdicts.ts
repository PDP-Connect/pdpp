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
import { CORE_RECORDS } from "../requirements/records/index.ts";
import type { Finding } from "./finding.ts";
import { object, rows, text } from "./finding.ts";
import {
  assessmentRoles,
  DEPLOYMENT_CONTENT,
  excludedAssessmentRoles,
  incompleteDeployment,
  inRoleScope,
  isAssessment,
  outsideRoleScope,
  proceduresInScope,
  scenarioRoles,
  UNSUPPORTED_REPORT_SHAPE,
} from "./report-scope.ts";

/** One case outcome under one record. */
interface Entry {
  /** The case id without its `@<record>` suffix. */
  readonly absentPath: Record<string, unknown>;
  readonly base: string;
  readonly caseId: string;
  readonly condition: Record<string, unknown>;
  readonly evidence: readonly unknown[];
  readonly observation: Record<string, unknown>;
  readonly outcome: string;
  readonly recordId: string;
  readonly scenario: string | undefined;
}

function entriesOf(document: Record<string, unknown>): readonly Entry[] {
  return [...rows(document.required), ...rows(document.should), ...rows(document.may)].map((row) => {
    const caseId = String(row.caseId);
    const base = caseId.split("@")[0] ?? "";
    return {
      absentPath: object(row.absentPath),
      base,
      caseId,
      condition: object(row.condition),
      evidence: Array.isArray(row.evidence) ? row.evidence : [],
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
  readonly entries: readonly Entry[];
  readonly excludedRoles: ReadonlyMap<Role, string>;
  readonly observations: ReadonlySet<string>;
  readonly procedures: readonly Record<string, unknown>[];
  readonly processingProfileClaim: Record<string, unknown>;
  readonly records: ReadonlyMap<string, Record<string, unknown>>;
  readonly roles: ReadonlySet<Role>;
  /** Section 9 case outcomes whose scenario names a claimed role. */
  readonly section9: readonly Entry[];
}

function read(document: Record<string, unknown>): Reading {
  const recordRows = rows(document.records);
  const roles = assessmentRoles(recordRows);
  const entries = entriesOf(document);
  const observations = entries.flatMap((entry) =>
    entry.outcome === "not-applicable" ? [entry.absentPath.discovery, entry.absentPath.refusal] : entry.evidence
  );
  return {
    entries,
    excludedRoles: excludedAssessmentRoles(recordRows),
    observations: new Set(observations.flatMap((value) => evidenceKey(value) ?? [])),
    procedures: rows(document.section9Procedures),
    processingProfileClaim: object(document.processingProfileClaim),
    roles,
    records: new Map(recordRows.map((row) => [String(object(row.record).id), row])),
    section9: entries.filter(({ scenario }) => scenario !== undefined && inRoleScope(scenario, roles)),
  };
}

/** A record claimed passed over a case under it that did not pass, or an adapter-observed pass on a partial deployment. */
function claimBreak(reading: Reading, entry: Entry): string | undefined {
  const record = reading.records.get(entry.recordId);
  if (
    record?.state === "selected" &&
    record.verdict === "pass" &&
    entry.outcome !== "pass" &&
    (entry.outcome !== "not-applicable" || caseAbsenceProblem(reading, entry))
  ) {
    return `${entry.recordId} passed over ${entry.base} (${entry.outcome})`;
  }
  if (observedPass(entry) && incompleteDeployment(deploymentOf(entry))) {
    return `${entry.base} adapter-observed-pass-without-a-complete-deployment`;
  }
  return undefined;
}

const triggers = new Map(CORE_RECORDS.map(({ id, trigger }) => [id, trigger]));

function evidenceKey(value: unknown): string | undefined {
  const { source, observation } = object(value);
  return text(source) && text(observation) ? JSON.stringify([source, observation]) : undefined;
}

function absenceProblem(
  reading: Reading,
  id: string,
  condition: Record<string, unknown>,
  evidence: readonly unknown[]
): string | undefined {
  const trigger = triggers.get(id);
  if (
    !trigger ||
    trigger.kind === "unconditional" ||
    condition.coreLine !== trigger.coreLine ||
    condition.condition !== trigger.condition
  ) {
    return "not-applicable-condition-does-not-match-the-cited-Core-record";
  }
  if (evidence.length === 0 || !evidence.every((item) => reading.observations.has(evidenceKey(item) ?? ""))) {
    return "not-applicable-evidence-not-found-in-assessment-observations";
  }
  return undefined;
}

function caseAbsenceProblem(reading: Reading, entry: Entry): string | undefined {
  return entry.outcome === "not-applicable"
    ? absenceProblem(reading, entry.recordId, entry.condition, entry.evidence)
    : undefined;
}

/** A record never passes on Not applicable cases alone. */
function notApplicableBreaks(reading: Reading, scope: readonly Entry[]): readonly string[] {
  const { entries, records } = reading;
  const unsourced = scope.flatMap((entry) => {
    const problem = caseAbsenceProblem(reading, entry);
    return problem ? [`${entry.caseId} ${problem}`] : [];
  });
  const passedOnNone = [...new Set(scope.map(({ recordId }) => recordId))].flatMap((id) => {
    const record = records.get(id);
    const under = entries.filter(({ recordId }) => recordId === id);
    return record?.state === "selected" &&
      record.verdict === "pass" &&
      under.length > 0 &&
      under.every(({ outcome }) => outcome === "not-applicable")
      ? [`${id} passed-on-not-applicable-cases-only`]
      : [];
  });
  return [...unsourced, ...passedOnNone];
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
  return grouped(
    rule,
    name,
    scope,
    scope.flatMap((entry) => claimBreak(reading, entry) ?? [])
  );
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
  const unevidenced = capability.flatMap(({ record, basis }) => {
    const id = String(object(record).id);
    const { evidence, condition } = object(basis);
    const problem = absenceProblem(reading, id, object(condition), Array.isArray(evidence) ? evidence : []);
    return problem ? [`${id} ${problem}`] : [];
  });
  const breaks = [...unevidenced, ...notApplicableBreaks(reading, notApplicable)];
  return breaks.length
    ? { rule: "HD-test-2", status: "fail", reason: breaks.join("; ") }
    : { rule: "HD-test-2", status: "pass", reason: "every-not-applicable-carries-its-condition-and-evidence" };
}

/** C7 and O9: a processing-dependent case is Not applicable with evidence, never passed over. */
function processingFinding(reading: Reading, rule: string, name: string, scope: readonly Entry[]): Finding {
  return grouped(rule, name, scope, [
    ...scope.flatMap((entry) => claimBreak(reading, entry) ?? []),
    ...notApplicableBreaks(reading, scope),
  ]);
}

function declaredProfiles(claim: Record<string, unknown>): readonly unknown[] | undefined {
  return claim.status === "declared" &&
    text(claim.sourceSha256) &&
    SHA256.test(claim.sourceSha256) &&
    Array.isArray(claim.profiles)
    ? claim.profiles
    : undefined;
}

function procedureAbsenceIsSourced(
  { processingProfileClaim }: Reading,
  id: string,
  procedure: Record<string, unknown>
): boolean {
  const condition = section9ProcedureById(id)?.condition;
  return (
    procedure.verdict === "not-applicable" &&
    isProcessingProfileCondition(condition) &&
    procedure.applicableWhen === condition &&
    declaredProfiles(processingProfileClaim)?.length === 0 &&
    object(procedure.sourcedAbsence).sourceSha256 === processingProfileClaim.sourceSha256
  );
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
  if (verdict === "not-applicable") {
    if (!procedureAbsenceIsSourced(reading, id, procedure)) {
      return { broken: `${id} reports Not applicable without a sourced empty profile inventory` };
    }
  } else if (verdict === "pass" || (verdict === "fail" && inventory?.length === 0)) {
    return { broken: `${id} reports ${verdict} without establishing the processing condition` };
  }
  const evidence = rows(procedure.evidenceByRole);
  const missing = (section9ProcedureById(id)?.roles ?? [])
    .filter((role) => verdict !== "not-applicable" || roleOutcome(evidence, role) !== "not-applicable")
    .map((role) => `${id}/${role}`);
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
  const procedures = proceduresInScope(new Set(scenarioRoles("C7"))).filter((id) => id.startsWith("C7."));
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
  // Procedure reviews bind a role, but the assessment has no receipt binding them to each supported profile.
  if (inventory?.length) {
    missing.push("procedure-evidence-bound-to-each-supported-profile");
  }
  return missing.length
    ? { rule, status: "incomplete", reason: `missing-C7-evidence: ${missing.join(", ")}` }
    : { rule, status: "pass", reason: "every-C7-procedure-and-role-reports-sourced-profile-absence" };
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
  if (procedure?.verdict === "not-applicable") {
    const absent =
      procedureAbsenceIsSourced(reading, procedureId, procedure) &&
      roleOutcome(rows(procedure.evidenceByRole), "client") === "not-applicable";
    return absent && !cases.some(({ outcome }) => outcome === "pass")
      ? { rule, status: "pass", reason: "the-O9a-procedure-reports-sourced-profile-absence" }
      : { rule, status: "fail", reason: `${procedureId} reports Not applicable without consistent sourced absence` };
  }
  if (inventory?.length === 0 && cases.some(({ outcome }) => outcome === "pass")) {
    return { rule, status: "fail", reason: "O9a-passed-despite-the-empty-processing-profile-inventory" };
  }
  if (cases.some(({ outcome, recordId }) => outcome === "not-applicable" && recordId === "O9a-2")) {
    return caseCheck;
  }
  return { rule, status: "incomplete", reason: `missing-O9a-processing-authority-or-sourced-absence: ${procedureId}` };
}

/** Core 2660: the report identifies the exercised storage failure domains. */
function failureDomainFinding({ section9 }: Reading): Finding {
  const seen = section9.filter(({ observation }) => observation.kind === "adapter-observed");
  if (seen.length === 0) {
    return { rule: "HD-report-3", status: "incomplete", reason: "no-adapter-observed-case-in-scope" };
  }
  const empty = seen.filter((entry) => {
    const domains = deploymentOf(entry).failureDomains;
    return !(Array.isArray(domains) && domains.length > 0 && domains.every(text));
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
  const passes = reading.section9.filter((entry) => entry.scenario === scenario && observedPass(entry));
  if (passes.length === 0) {
    return { rule, status: "incomplete", reason: `no-adapter-observed-pass-in-scope: ${scenario}` };
  }
  const broken = passes.flatMap((entry) => {
    const why = missing(deploymentOf(entry));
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
  const passes = reading.section9.filter(
    (entry) =>
      entry.scenario === "C8" && entry.outcome === "pass" && (describesDeployment(entry) || observedPass(entry))
  );
  if (passes.length === 0) {
    return { rule: "C8-5", status: "incomplete", reason: "no-C8-pass-with-adapter-observation-or-deployment" };
  }
  const broken = passes.filter((entry) => {
    const deployment = deploymentOf(entry);
    return (
      (observedPass(entry) && incompleteDeployment(deployment)) ||
      (Array.isArray(deployment.unverified) && deployment.unverified.length > 0)
    );
  });
  return broken.length
    ? { rule: "C8-5", status: "fail", reason: `pass-with-an-unobserved-path: ${broken.map((e) => e.base).join(", ")}` }
    : { rule: "C8-5", status: "pass", reason: "no-C8-pass-leaves-a-path-unobserved" };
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
  const missing = [...new Set([...procedures.filter((id) => !reportedProcedures.has(id)), ...cases])];
  if (missing.length) {
    return { rule: "HD-test-1", status: "fail", reason: `subcases-without-a-row: ${missing.join(", ")}` };
  }
  const pending = procedures.flatMap((id) => {
    const procedure = exactProcedure(reading, id);
    const evidence = rows(procedure?.evidenceByRole);
    return (section9ProcedureById(id)?.roles ?? [])
      .filter((role) => reading.roles.has(role))
      .filter((role) => {
        const outcome = roleOutcome(evidence, role);
        if (procedure?.verdict === "not-applicable" || outcome === "not-applicable") {
          return !(outcome === "not-applicable" && procedure && procedureAbsenceIsSourced(reading, id, procedure));
        }
        return outcome !== "reviewed" && outcome !== "failed";
      })
      .map((role) => `${id}/${role}`);
  });
  pending.push(
    ...reading.section9
      .filter((entry) => entry.outcome === "not-run" || caseAbsenceProblem(reading, entry))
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
    claimFinding(reading, "IR-report-2", "independent-recipient scenarios O", section9.filter(disclosure)),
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
