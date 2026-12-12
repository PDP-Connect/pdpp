// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The report-verdict rules on the form a run writes as `assessment.json` (assessment version 3, `result.ts`
// `buildAssessmentReport`). There the claims are the records' verdicts and states, and the evidence is the case
// outcomes listed under `required`, `should` and `may`, one per case and record (`<caseId>@<record>`). A Section 9 case
// is one whose id names its scenario (`section9ScenarioId`).
//
// Older version 3 documents can omit observations and review procedure rows.

import { section9ScenarioId } from "../report/section9-scenarios.ts";
import type { Role } from "../requirements/catalog.ts";
import type { Finding } from "./finding.ts";
import { object, rows, text } from "./finding.ts";
import {
  assessmentRoles,
  DEPLOYMENT_CONTENT,
  incompleteDeployment,
  inRoleScope,
  outsideRoleScope,
  proceduresInScope,
} from "./report-scope.ts";

export const isAssessment = (document: Record<string, unknown>): boolean =>
  document.assessmentVersion === "3" && Array.isArray(document.records);

/** One case outcome under one record. */
interface Entry {
  /** The case id without its `@<record>` suffix. */
  readonly base: string;
  readonly condition: Record<string, unknown>;
  readonly evidence: readonly unknown[];
  readonly observation: Record<string, unknown>;
  readonly outcome: string;
  readonly recordId: string;
  readonly scenario: string | undefined;
}

function entriesOf(document: Record<string, unknown>): readonly Entry[] {
  return [...rows(document.required), ...rows(document.should), ...rows(document.may)].map((row) => {
    const base = String(row.caseId).split("@")[0] ?? "";
    return {
      base,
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

function cessationFinding(reading: Reading): Finding {
  const rule = "C7-2";
  const procedures = reading.procedures.filter(({ id }) => String(id).startsWith("C7."));
  const cases = reading.section9.filter(({ scenario }) => scenario === "C7");
  if (procedures.length === 0) {
    return processingFinding(reading, rule, "scenario C7", cases);
  }
  const claim = reading.processingProfileClaim;
  const sourcedInventory =
    claim.status === "declared" && text(claim.sourceSha256) && Array.isArray(claim.profiles)
      ? claim.profiles
      : undefined;
  const breaks = procedures.flatMap(({ id, verdict, sourcedAbsence }) => {
    if (verdict === "not-applicable") {
      return sourcedInventory?.length === 0 && object(sourcedAbsence).sourceSha256 === claim.sourceSha256
        ? []
        : [`${String(id)} reports Not applicable without a sourced empty profile inventory`];
    }
    if (sourcedInventory?.length && (verdict === "not-run" || verdict === "fail")) {
      return [];
    }
    return [`${String(id)} does not show support for a profile or report Not applicable on evidence`];
  });
  const caseCheck = processingFinding(reading, rule, "scenario C7", cases);
  if (caseCheck.status === "fail") {
    breaks.push(caseCheck.reason);
  }
  return breaks.length
    ? { rule, status: "fail", reason: breaks.join("; ") }
    : { rule, status: "pass", reason: "the-processing-procedures-hold-to-the-profile-inventory-and-case-outcomes" };
}

/** Core 2660: the report identifies the exercised storage failure domains of each observed pass. */
function failureDomainFinding({ section9 }: Reading): Finding {
  const seen = section9.filter(observedPass);
  if (seen.length === 0) {
    return { rule: "HD-report-3", status: "incomplete", reason: "no-adapter-observed-pass-describes-its-deployment" };
  }
  const empty = seen.filter((entry) => {
    const domains = deploymentOf(entry).failureDomains;
    return !(Array.isArray(domains) && domains.length > 0);
  });
  return empty.length
    ? { rule: "HD-report-3", status: "fail", reason: `no-storage-failure-domain-named: ${empty.map((e) => e.base).join(", ")}` }
    : { rule: "HD-report-3", status: "pass", reason: "every-observed-pass-names-its-failure-domains" };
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
 * Core 2660: tests run mandatory subcases. Each review procedure the suite defines for the claimed roles, and each
 * Section 9 case a record lists, has an outcome row.
 */
function subcaseFinding(reading: Reading): Finding {
  if (reading.roles.size === 0) {
    return { rule: "HD-test-1", status: "incomplete", reason: "report-claims-no-core-role" };
  }
  const present = new Set(reading.entries.map(({ base }) => base));
  const listed = [...reading.records.values()].flatMap(({ state, caseIds }) =>
    state === "selected" && Array.isArray(caseIds) ? caseIds.map((id) => String(id).split("@")[0] ?? "") : []
  );
  const cases = listed.filter((id) => {
    const scenario = section9ScenarioId(id);
    return scenario !== undefined && inRoleScope(scenario, reading.roles) && !present.has(id);
  });
  const procedureIds = new Set(
    reading.procedures
      .filter(({ verdict }) => verdict === "not-run" || verdict === "not-applicable" || verdict === "fail")
      .map(({ id }) => id)
  );
  const missing = [...new Set([...proceduresInScope(reading.roles).filter((id) => !procedureIds.has(id)), ...cases])];
  return missing.length
    ? { rule: "HD-test-1", status: "fail", reason: `subcases-without-a-row: ${missing.join(", ")}` }
    : { rule: "HD-test-1", status: "pass", reason: "every-listed-subcase-and-defined-procedure-has-a-row" };
}

/** The report-verdict findings on an assessment version 3 document. */
export function assessmentFindings(document: Record<string, unknown>): readonly Finding[] {
  const reading = read(document);
  const { section9 } = reading;
  const disclosure = (entry: Entry) => entry.scenario?.startsWith("O") === true;
  return [
    claimFinding(reading, "HD-report-2", "scenarios P, C and D", section9.filter((e) => !disclosure(e))),
    claimFinding(reading, "IR-report-2", "independent-recipient scenarios O", section9.filter(disclosure)),
    failureDomainFinding(reading),
    capabilityFinding(reading),
    cessationFinding(reading),
    outsideRoleScope("O9a-1", "O9a", reading.roles) ??
      processingFinding(
        reading,
        "O9a-1",
        "scenario O9",
        section9.filter((e) => e.scenario?.startsWith("O9") === true)
      ),
    deploymentFinding(reading, "C2-2"),
    deploymentFinding(reading, "C2-3"),
    deploymentFinding(reading, "C8-4"),
    unobservedPathFinding(reading),
    subcaseFinding(reading),
  ];
}
