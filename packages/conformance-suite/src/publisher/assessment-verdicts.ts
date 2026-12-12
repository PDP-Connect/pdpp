// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The report-verdict rules on the form a run writes as `assessment.json` (assessment version 3, `result.ts`
// `buildAssessmentReport`). There the claims are the records' verdicts and states, and the evidence is the case
// outcomes listed under `required`, `should` and `may`, one per case and record (`<caseId>@<record>`). A Section 9 case
// is one whose id names its scenario (`section9ScenarioId`).
//
// Older version 3 documents can omit observations and review procedure rows.

import { section9ProcedureById, section9ScenarioId } from "../report/section9-scenarios.ts";
import type { Role } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { Finding } from "./finding.ts";
import { object, rows, text } from "./finding.ts";
import {
  assessmentRoles,
  DEPLOYMENT_CONTENT,
  incompleteDeployment,
  inRoleScope,
  outsideRoleScope,
  proceduresInScope,
  scenarioRoles,
} from "./report-scope.ts";

export const isAssessment = (document: Record<string, unknown>): boolean =>
  document.assessmentVersion === "3" && Array.isArray(document.records);

/** One case outcome under one record. */
interface Entry {
  /** The case id without its `@<record>` suffix. */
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
const observedPass = (entry: Entry) =>
  entry.outcome === "pass" && entry.observation.kind === "adapter-observed" && describesDeployment(entry);
const SHA256 = /^[a-f0-9]{64}$/u;

interface Reading {
  readonly entries: readonly Entry[];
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
  return {
    entries,
    procedures: rows(document.section9Procedures),
    processingProfileClaim: object(document.processingProfileClaim),
    roles,
    records: new Map(recordRows.map((row) => [String(object(row.record).id), row])),
    section9: entries.filter(({ scenario }) => scenario !== undefined && inRoleScope(scenario, roles)),
  };
}

/** A record claimed passed over a case under it that did not pass, or an adapter-observed pass on a partial deployment. */
function claimBreak({ records }: Reading, entry: Entry): string | undefined {
  const record = records.get(entry.recordId);
  if (
    record?.state === "selected" &&
    record.verdict === "pass" &&
    entry.outcome !== "pass" &&
    entry.outcome !== "not-applicable"
  ) {
    return `${entry.recordId} passed over ${entry.base} (${entry.outcome})`;
  }
  if (observedPass(entry) && incompleteDeployment(deploymentOf(entry))) {
    return `${entry.base} adapter-observed-pass-without-a-complete-deployment`;
  }
  return undefined;
}

/** Not applicable needs a Core condition and evidence it is absent; a record never passes on Not applicable cases alone. */
function notApplicableBreaks({ entries, records }: Reading, scope: readonly Entry[]): readonly string[] {
  const unsourced = scope.flatMap((entry) =>
    entry.outcome === "not-applicable" &&
    !(text(entry.condition.condition) && Number.isInteger(entry.condition.coreLine) && entry.evidence.length > 0)
      ? [`${entry.base} not-applicable-without-a-condition-or-evidence`]
      : []
  );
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
    const { evidence, condition } = object(basis);
    return Array.isArray(evidence) && evidence.length > 0 && text(object(condition).condition)
      ? []
      : [`${String(object(record).id)} not-applicable-capability-without-evidence`];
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
  inventory: readonly unknown[] | undefined,
  claimSource: unknown
): { missing?: readonly string[]; broken?: string } {
  if (!procedure) {
    return { missing: [id] };
  }
  const { verdict, sourcedAbsence } = procedure;
  if (verdict === "not-applicable") {
    if (inventory?.length !== 0 || object(sourcedAbsence).sourceSha256 !== claimSource) {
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
  const outside = outsideRoleScope(rule, "C7", reading.roles);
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
    const gap = cessationProcedureGap(id, exactProcedure(reading, id), inventory, claim.sourceSha256);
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
  const outside = outsideRoleScope(rule, "O9a", reading.roles);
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
      inventory?.length === 0 &&
      object(procedure.sourcedAbsence).sourceSha256 === claim.sourceSha256 &&
      roleOutcome(rows(procedure.evidenceByRole), "client") === "not-applicable";
    return absent && !cases.some(({ outcome }) => outcome === "pass")
      ? { rule, status: "pass", reason: "the-O9a-procedure-reports-sourced-profile-absence" }
      : { rule, status: "fail", reason: `${procedureId} reports Not applicable without consistent sourced absence` };
  }
  if (inventory?.length === 0 && cases.some(({ outcome }) => outcome === "pass")) {
    return { rule, status: "fail", reason: "O9a-passed-despite-the-empty-processing-profile-inventory" };
  }
  const { trigger } = requirementRecord("O9a-2");
  if (
    trigger.kind !== "unconditional" &&
    cases.some(
      ({ outcome, condition }) =>
        outcome === "not-applicable" &&
        condition.coreLine === trigger.coreLine &&
        condition.condition === trigger.condition
    )
  ) {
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
  const outside = outsideRoleScope(rule, scenario, reading.roles);
  if (outside) {
    return outside;
  }
  const passes = reading.section9.filter((entry) => entry.scenario === scenario && observedPass(entry));
  if (passes.length === 0) {
    return { rule, status: "incomplete", reason: `no-adapter-observed-pass-describes-its-deployment: ${scenario}` };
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
  const outside = outsideRoleScope("C8-5", "C8", reading.roles);
  if (outside) {
    return outside;
  }
  const described = reading.section9.filter((entry) => entry.scenario === "C8" && describesDeployment(entry));
  if (described.length === 0) {
    return { rule: "C8-5", status: "incomplete", reason: "no-C8-case-outcome-describes-its-deployment" };
  }
  const passed = described.filter((entry) => {
    const { unverified } = deploymentOf(entry);
    return entry.outcome === "pass" && Array.isArray(unverified) && unverified.length > 0;
  });
  return passed.length
    ? { rule: "C8-5", status: "fail", reason: `pass-with-an-unobserved-path: ${passed.map((e) => e.base).join(", ")}` }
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
    const evidence = rows(exactProcedure(reading, id)?.evidenceByRole);
    return (section9ProcedureById(id)?.roles ?? [])
      .filter((role) => reading.roles.has(role))
      .filter((role) => !["reviewed", "failed", "not-applicable"].includes(String(roleOutcome(evidence, role))))
      .map((role) => `${id}/${role}`);
  });
  pending.push(...reading.section9.filter(({ outcome }) => outcome === "not-run").map(({ caseId }) => caseId));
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

/** The report-verdict findings on an assessment version 3 document. */
export function assessmentFindings(document: Record<string, unknown>): readonly Finding[] {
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
