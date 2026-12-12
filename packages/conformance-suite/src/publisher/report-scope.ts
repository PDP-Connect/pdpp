// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
import { type ClaimedRoleScope, type RoleBasis, roleBasis } from "../report/record-result.ts";
import { SECTION_9_SCENARIOS } from "../report/section9-scenarios.ts";
import { digest } from "../report/shareable.ts";
import { reason } from "../report/verdict.ts";
import type { ApplicabilityDecision } from "../requirements/applicability.ts";
import type { Role } from "../requirements/catalog.ts";
import { CORE_ROLES, isCoreRole } from "../requirements/catalog.ts";
import { CORE_RECORDS, requirementRecord } from "../requirements/records/index.ts";
import type { Finding } from "./finding.ts";
import { object, rows, text } from "./finding.ts";

/** The roles each scenario names (Core 2656: "Each case below is a conformance requirement on the roles it names"). */
export function scenarioRoles(id: string): readonly Role[] {
  return SECTION_9_SCENARIOS.find((scenario) => scenario.id === id)?.roles ?? [];
}

export const inRoleScope = (scenario: string, roles: ReadonlySet<Role>): boolean =>
  scenarioRoles(scenario).some((role) => roles.has(role));

export const UNSUPPORTED_REPORT_SHAPE = "unsupported report shape";

export const isAssessment = (document: Record<string, unknown>): boolean =>
  document.assessmentVersion === "3" && Array.isArray(document.records);

/**
 * The roles a version 3 assessment claims. It lists every catalogue record; a role the subject does not claim shows as
 * Not applicable `role:<role>` on its records, so the claimed roles are the Core roles it never marks that way.
 */
const catalogRoles = new Map(CORE_RECORDS.map(({ id, role }) => [id, role]));

export function excludedAssessmentRoles(records: readonly Record<string, unknown>[]): ReadonlyMap<Role, string> {
  const excluded = new Map<Role, string>();
  const claimed = new Set<Role>();
  for (const { record, state, basis } of records) {
    const id = String(object(record).id);
    const role = catalogRoles.get(id);
    if (!isCoreRole(role)) {
      continue;
    }
    const exclusion = object(basis);
    if (state === "not-applicable" && exclusion.code === `role:${role}` && exclusion.role === role) {
      excluded.set(role, id);
    } else {
      claimed.add(role);
    }
  }
  return new Map([...excluded].filter(([role]) => !claimed.has(role)));
}

export function assessmentRoles(records: readonly Record<string, unknown>[]): ReadonlySet<Role> {
  const excluded = excludedAssessmentRoles(records);
  return new Set(CORE_ROLES.filter((role) => !excluded.has(role)));
}

/**
 * A scenario rule whose scenario names none of the claimed roles does not apply: the record's own Core condition
 * (the scenario's setup, which names the party it tests) cannot hold for a target without that party.
 */
export function outsideRoleScope(
  rule: string,
  scenario: string,
  excluded: ReadonlyMap<Role, string>
): Finding | undefined {
  const roles = scenarioRoles(scenario);
  if (roles.length === 0 || !roles.every((role) => excluded.has(role))) {
    return undefined;
  }
  const { trigger } = requirementRecord(rule);
  if (trigger.kind === "unconditional") {
    throw new Error(`${rule} has no Core condition to report Not applicable against.`);
  }
  return {
    rule,
    status: "not-applicable",
    reason: `scenario ${scenario} roles are excluded by assessment records: ${roles.map((role) => `${role} (${excluded.get(role)})`).join(", ")}`,
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
  };
}

const ROLE_SCOPED_PUBLISHER_RULES = {
  "C2-2": "C2",
  "C2-3": "C2",
  "C2-7": "C2",
  "C7-1": "C7",
  "C7-2": "C7",
  "C7-5": "C7",
  "C8-4": "C8",
  "C8-5": "C8",
} as const;

export type PublisherRoleExclusion =
  | Extract<ApplicabilityDecision, { outcome: "not-run" }>
  | (Extract<ApplicabilityDecision, { outcome: "not-applicable" }> & { readonly roleBasis: RoleBasis });

const missingRoleEvidence = reason.input(
  "publisher-independent-role-evidence-missing",
  "Supply the tested configuration's claimed role set for the assessed subject and revision."
);

function matchesSubject(scope: ClaimedRoleScope, subject: Record<string, unknown>): boolean {
  const { id, version } = subject;
  const { targetId, targetVersion } = scope;
  return (
    text(targetId) &&
    text(targetVersion) &&
    ((id === targetId && version === targetVersion) || (id === digest(targetId) && version === digest(targetVersion)))
  );
}

/** Decide scope for a run, including maintainer-owned procedures that have no automated verdict. */
export function assessmentRoleExclusions(
  document: Record<string, unknown>,
  claimedScope?: ClaimedRoleScope
): Readonly<Record<string, PublisherRoleExclusion>> {
  if (!isAssessment(document)) return {};
  const excluded = excludedAssessmentRoles(rows(document.records));
  const claimed =
    claimedScope &&
    Array.isArray(claimedScope.roles) &&
    claimedScope.roles.every(isCoreRole) &&
    matchesSubject(claimedScope, object(document.subject))
      ? new Set(claimedScope.roles)
      : undefined;
  const exclusions: Record<string, PublisherRoleExclusion> = {};
  for (const [rule, scenario] of Object.entries(ROLE_SCOPED_PUBLISHER_RULES)) {
    const roles = scenarioRoles(scenario);
    const [firstRole] = roles;
    if (!firstRole) continue;
    if (!claimed || roles.some((role) => claimed.has(role))) {
      if (roles.every((role) => excluded.has(role))) {
        exclusions[rule] = { outcome: "not-run", reason: missingRoleEvidence };
      }
      continue;
    }
    const { trigger } = requirementRecord(rule);
    const condition =
      trigger.kind === "unconditional"
        ? { coreLine: 2656, condition: "Each case below is a conformance requirement on the roles it names" }
        : { coreLine: trigger.coreLine, condition: trigger.condition };
    exclusions[rule] = {
      outcome: "not-applicable",
      condition,
      roleBasis: roleBasis(firstRole),
      evidence: [
        {
          source: "Tested configuration's claimed role set",
          observation: `The tested configuration does not claim ${roles.join(", ")}.`,
        },
      ],
    };
  }
  return exclusions;
}

const strings = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(text);

/** What an adapter-observed pass in C2 or C8 must record, Core 2678 and 2683, keyed by the record it decides. */
export const DEPLOYMENT_CONTENT: Readonly<
  Record<
    "C2-2" | "C2-3" | "C8-4",
    readonly [scenario: string, missing: (deployment: Record<string, unknown>) => string | undefined]
  >
> = {
  "C2-2": [
    "C2",
    (deployment) =>
      strings(deployment.operationSurfaces) && text(deployment.cessationPoint)
        ? undefined
        : "names-no-use-surface-or-cessation-point",
  ],
  "C2-3": [
    "C2",
    (deployment) => {
      const clock = object(deployment.testClock);
      const times = [clock.receivedAt, clock.cancelledAt, clock.completedAt];
      const [received, cancelled, completed] = times.map((time) => (text(time) ? Date.parse(time) : NaN));
      return text(clock.clock) &&
        [received, cancelled, completed].every(Number.isFinite) &&
        Number(cancelled) <= Number(completed)
        ? undefined
        : "records-no-receipt-cancellation-and-completion-times-on-a-declared-clock";
    },
  ],
  "C8-4": [
    "C8",
    (deployment) => {
      const backups = object(deployment.backups);
      return [backups.stores, backups.keys, backups.recoveryPaths].every(strings)
        ? undefined
        : "enumerates-no-backup-stores-keys-and-recovery-paths";
    },
  ],
};

/** An adapter-observed deployment names its adapter and its tested operation and storage surfaces (Core 2658). */
export function incompleteDeployment(deployment: Record<string, unknown>): boolean {
  const surfaces = [deployment.operationSurfaces, deployment.storageSurfaces];
  const { unverified } = deployment;
  return (
    !text(deployment.adapterId) ||
    !surfaces.every(strings) ||
    (unverified !== undefined && !(Array.isArray(unverified) && unverified.length === 0))
  );
}

/** Core 2694 distinguishes outbound, presentation and storage coverage for client disclosures. */
export function incompleteDisclosureDeployment(deployment: Record<string, unknown>): boolean {
  return ![deployment.outboundSurfaces, deployment.presentationSurfaces, deployment.storageSurfaces].every(strings);
}

/** The suite's review procedures a report on these roles runs, as `<scenario>.<suffix>`. */
export function proceduresInScope(roles: ReadonlySet<Role>): readonly string[] {
  return SECTION_9_SCENARIOS.flatMap((scenario) =>
    inRoleScope(scenario.id, roles)
      ? scenario.procedures
          .filter(([, , , scope = scenario.roles]) => scope.some((role) => roles.has(role)))
          .map(([suffix]) => `${scenario.id}.${suffix}`)
      : []
  );
}
