// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import {
  assessmentRoles,
  inRoleScope,
  isAssessment,
  scenarioRoles,
  UNSUPPORTED_REPORT_SHAPE,
} from "../publisher/report-scope.ts";
import { isCoreRole, SPEC_SOURCE } from "../requirements/catalog.ts";
import { ALL_CASES } from "../suite.ts";
import { SUITE_SHA256 } from "../suite-identity.ts";
import { learnedParameterException } from "../tests/independent-recipient.ts";
import { TALLY_KEYS } from "./legacy-import.ts";
import { buildSection9ScenarioEvidence, section9ProcedureById, section9ScenarioId } from "./section9-scenarios.ts";

/** The outcome a migrated row must carry for the legacy outcome it was read from. */
const MIGRATED_AS: Readonly<Record<string, string>> = { pass: "pass", fail: "fail", advisory: "warning" };
export const REPORT_CLASSIFICATION_CHECK_IDS = ["9.4-1", "9.5-1"] as const;
const COMMIT = /^[0-9a-f]{40}$/u;
/** The neutral label an import gives a case this suite does not register. */
const UNREGISTERED_CASE = /^unregistered-case-\d{4}$/u;

const registeredCaseIds = (() => {
  let ids: ReadonlySet<string> | undefined;
  return () => {
    ids ??= new Set(ALL_CASES.map(({ caseId }) => caseId));
    return ids;
  };
})();

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function rows(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

function indexed(value: unknown) {
  const entries = rows(value);
  const map = new Map(entries.map((entry) => [entry.id, entry]));
  return map.size === entries.length ? map : undefined;
}

/** A migrated file is never complete: exit code 1 when a row failed, and 1 or 2 otherwise. */
function exitCodeIsMigrated(exitCode: unknown, migrated: readonly Record<string, unknown>[]): boolean {
  if (migrated.some((row) => row.outcome === "fail")) {
    return exitCode === 1;
  }
  return exitCode === 1 || exitCode === 2;
}

/** A row names a case this suite registers, or the neutral label of one it does not. */
function isRegisteredRow(row: Record<string, unknown>): boolean {
  const id = String(row.caseId);
  if (typeof row.caseId !== "string") {
    return false;
  }
  return registeredCaseIds().has(id) ? row.inSuite !== false : UNREGISTERED_CASE.test(id) && row.inSuite !== true;
}

/** A migrated legacy assessment: no Not applicable row, no pass it could not have, tallies that match its rows. */
function inspectMigrated(document: Record<string, unknown>, bytes: Uint8Array) {
  const migrated = rows(document.rows);
  const legacy = object(document.legacyTallies);
  const tally = (key: string) => migrated.filter((row) => row.legacyOutcome === key).length;
  const tallied = new Set<string>([...TALLY_KEYS, ...migrated.map((row) => String(row.legacyOutcome))]);
  const invalid = [
    ...(migrated.length === 0 ? ["no-rows"] : []),
    ...(new Set(migrated.map((row) => row.caseId)).size === migrated.length ? [] : ["duplicate-case"]),
    ...(migrated.some((row) => row.outcome === "not-applicable") ? ["not-applicable-without-evidence"] : []),
    ...(migrated.some((row) => (row.outcome === "error" || row.outcome === "warning") && !object(row.reason).code)
      ? ["missing-reason"]
      : []),
    ...(migrated.some((row) => row.outcome !== (MIGRATED_AS[String(row.legacyOutcome)] ?? "error"))
      ? ["outcome-polarity"]
      : []),
    // Every tally the legacy report supplies must match the rows.
    ...[...tallied].filter((key) => legacy[key] !== tally(key)).map((key) => `tally-${key}`),
    ...(exitCodeIsMigrated(document.exitCode, migrated) ? [] : ["exit-code"]),
    ...migrated.flatMap((row) => (isRegisteredRow(row) ? [] : ["unregistered-case"])),
  ];
  return {
    actor: "conformance-report-publisher",
    reportSha256: createHash("sha256").update(bytes).digest("hex"),
    checks: [
      {
        clauseId: "migrated-legacy-assessment",
        status: invalid.length ? "fail" : "pass",
        basis: "legacy-report-structure-only",
        scenariosChecked: migrated.length,
        invalid,
      },
    ],
  };
}

const OBSERVATION_KINDS = new Set(["protocol-visible", "adapter-observed"]);

/**
 * An assessment (version 3, `assessment.json`). Each Section 9 case outcome in a claimed role's scenario must carry its
 * observation kind. Cases and observed review procedures must agree with their registered kinds.
 * IR-report-1 checks the taxonomy of rows present. HD-test-1 checks listed subcase execution.
 */
function inspectAssessment(document: Record<string, unknown>, bytes: Uint8Array) {
  if (object(document.spec).sha256 !== SPEC_SOURCE.sha256) {
    throw new Error("Supply an assessment of this Core revision.");
  }
  const roles = assessmentRoles(rows(document.records));
  // The learned-parameter case runs through the held-data family, outside the legacy case list.
  const registered = new Map(
    [...ALL_CASES, learnedParameterException].map((entry) => [
      entry.caseId,
      entry.observation?.kind ?? "protocol-visible",
    ])
  );
  const outcomes = [...rows(document.required), ...rows(document.should), ...rows(document.may)].flatMap((row) => {
    const caseId = String(row.caseId);
    const [base = "", recordId, ...extra] = caseId.split("@");
    const scenario = section9ScenarioId(base);
    const requirement = object(row.requirement);
    const role = requirement.role;
    return scenario && inRoleScope(scenario, roles)
      ? [
          {
            caseId,
            scenario,
            kind: object(row.observation).kind,
            expected:
              extra.length === 0 &&
              (recordId === undefined || recordId === requirement.id) &&
              (role === undefined || (isCoreRole(role) && roles.has(role) && scenarioRoles(scenario).includes(role)))
                ? registered.get(base)
                : undefined,
          },
        ]
      : [];
  });
  for (const row of rows(document.section9Procedures)) {
    const caseId = String(row.id);
    const scenario = caseId.split(".")[0] ?? "";
    const procedure = section9ProcedureById(caseId);
    const observed = rows(row.evidenceByRole).filter(
      ({ role, outcome }) => isCoreRole(role) && roles.has(role) && (outcome === "reviewed" || outcome === "failed")
    );
    if (observed.length && inRoleScope(scenario, roles)) {
      const expected = observed.every(({ role }) => isCoreRole(role) && procedure?.roles.includes(role))
        ? procedure?.kind
        : undefined;
      outcomes.push({ caseId, scenario, kind: row.kind, expected });
    }
  }
  const checks = REPORT_CLASSIFICATION_CHECK_IDS.map((clauseId) => {
    const group = outcomes.filter(({ scenario }) => scenario.startsWith("O") === (clauseId === "9.5-1"));
    const invalid = [
      ...new Set(
        group.flatMap(({ caseId, kind, expected }) =>
          typeof kind === "string" && OBSERVATION_KINDS.has(kind) && kind === expected ? [] : [caseId]
        )
      ),
    ];
    let status = group.length ? "pass" : "no-case-outcome-in-scope";
    if (invalid.length) {
      status = "fail";
    }
    return {
      clauseId,
      status,
      basis: "taxonomy-structure-only",
      reason: invalid.length ? `misclassified-or-unclassified: ${invalid.join(", ")}` : status,
      scenariosChecked: new Set(group.map(({ scenario }) => scenario)).size,
      invalid,
    };
  });
  return {
    actor: "conformance-report-publisher",
    reportSha256: createHash("sha256").update(bytes).digest("hex"),
    checks,
  };
}

/** Inspect the classification required of a version 3 report publisher. */
export function inspectReportClassification(bytes: Uint8Array) {
  const document = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (isAssessment(document)) {
    return inspectAssessment(document, bytes);
  }
  return {
    actor: "conformance-report-publisher",
    reportSha256: createHash("sha256").update(bytes).digest("hex"),
    checks: REPORT_CLASSIFICATION_CHECK_IDS.map((clauseId) => ({
      clauseId,
      status: "incomplete",
      basis: "taxonomy-structure-only",
      reason: UNSUPPORTED_REPORT_SHAPE,
      scenariosChecked: 0,
      invalid: [],
    })),
  };
}

/** Check a migration's structure independently of the report publisher's classification. */
export function inspectMigratedReportStructure(bytes: Uint8Array) {
  const document = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  return inspectMigrated(document, bytes);
}

/** Diagnose the legacy shareable projection's taxonomy. It cannot decide publisher checks. */
export function inspectShareableReportStructure(bytes: Uint8Array) {
  const document = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  const { roles } = object(document.target);
  const suite = object(document.suite);
  if (suite.dirty !== false || typeof suite.revision !== "string" || !COMMIT.test(suite.revision)) {
    throw new Error("Supply a shareable report from a clean suite checkout with a known revision.");
  }
  if (
    document.disclosure !== "shareable" ||
    typeof suite.revision !== "string" ||
    suite.dirty !== false ||
    object(document.spec).sha256 !== SPEC_SOURCE.sha256 ||
    object(document.suite).sha256 !== SUITE_SHA256 ||
    !Array.isArray(roles) ||
    !roles.length ||
    !roles.every(isCoreRole) ||
    new Set(roles).size !== roles.length
  ) {
    throw new Error("Supply a shareable report from this Core and suite revision with a valid role scope.");
  }
  const expected = buildSection9ScenarioEvidence(
    [],
    new Set(roles),
    undefined,
    ALL_CASES.map((entry) => ({
      caseId: entry.caseId,
      kind: entry.observation?.kind ?? "protocol-visible",
    }))
  );
  const scenarios = indexed(document.section9Scenarios);
  const known = new Set(expected.map(({ id }) => id));
  const scopeMatches = scenarios && [...scenarios.keys()].every((key) => typeof key === "string" && known.has(key));
  const checks = ["ending-paths-and-durability", "independent-recipients"].map((groupId) => {
    const group = expected.filter(({ id }) => id.startsWith("O") === (groupId === "independent-recipients"));
    const invalid = group.flatMap((entry) => {
      const assertions = indexed(scenarios?.get(entry.id)?.assertions);
      if (!assertions || assertions.size !== entry.assertions.length) {
        return [entry.id];
      }
      return entry.assertions
        .filter(({ id, kind, evidenceByRole }) => {
          const found = assertions.get(id);
          const roleRows = rows(found?.evidenceByRole);
          return (
            found?.kind !== kind ||
            roleRows.length !== evidenceByRole.length ||
            !evidenceByRole.every(({ role }) => roleRows.some((row) => row.role === role))
          );
        })
        .map(({ id }) => id);
    });
    let status = group.length ? "pass" : "outside-role-scope";
    if (!scopeMatches || invalid.length) {
      status = "fail";
    }
    return { groupId, status, basis: "taxonomy-structure-only", scenariosChecked: group.length, invalid };
  });
  return {
    actor: "conformance-report-publisher",
    reportSha256: createHash("sha256").update(bytes).digest("hex"),
    checks,
  };
}
