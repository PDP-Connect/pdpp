// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What both published report forms share when a report-publisher check reads them: which Core roles the report
// claims, which Section 9 scenarios those roles bring in, and what an adapter-observed deployment must record. The
// shareable or full report (`report.json`) and the assessment (`assessment.json`, version 3) state these facts in
// different places; the checks read each fact from where the form puts it and judge it here, once.

import { SECTION_9_SCENARIOS } from "../report/section9-scenarios.ts";
import type { Role } from "../requirements/catalog.ts";
import { CORE_ROLES, isCoreRole } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { Finding } from "./finding.ts";
import { object, text } from "./finding.ts";

/** The roles each scenario names (Core 2656: "Each case below is a conformance requirement on the roles it names"). */
export function scenarioRoles(id: string): readonly Role[] {
  return SECTION_9_SCENARIOS.find((scenario) => scenario.id === id)?.roles ?? [];
}

export const inRoleScope = (scenario: string, roles: ReadonlySet<Role>): boolean =>
  scenarioRoles(scenario).some((role) => roles.has(role));

/** The roles a `report.json` names in `target.roles`. */
export function reportRoles(document: Record<string, unknown>): ReadonlySet<Role> {
  const { roles } = object(document.target);
  return new Set(Array.isArray(roles) ? roles.filter(isCoreRole) : []);
}

/**
 * The roles a version 3 assessment claims. It lists every catalogue record; a role the subject does not claim shows as
 * Not applicable `role:<role>` on its records, so the claimed roles are the Core roles it never marks that way.
 */
export function assessmentRoles(records: readonly Record<string, unknown>[]): ReadonlySet<Role> {
  const unclaimed = new Set(
    records.flatMap(({ state, basis }) => {
      const { code, role } = object(basis);
      return state === "not-applicable" && code === `role:${String(role)}` ? [role] : [];
    })
  );
  return new Set(CORE_ROLES.filter((role) => !unclaimed.has(role)));
}

/**
 * A scenario rule whose scenario names none of the claimed roles does not apply: the record's own Core condition
 * (the scenario's setup, which names the party it tests) cannot hold for a target without that party.
 */
export function outsideRoleScope(rule: string, scenario: string, roles: ReadonlySet<Role>): Finding | undefined {
  if (inRoleScope(scenario, roles)) {
    return undefined;
  }
  const { trigger } = requirementRecord(rule);
  if (trigger.kind === "unconditional") {
    throw new Error(`${rule} has no Core condition to report Not applicable against.`);
  }
  const claimed = [...roles].join(", ") || "no Core role";
  return {
    rule,
    status: "not-applicable",
    reason: `scenario ${scenario} names ${scenarioRoles(scenario).join(", ")}; the report claims ${claimed}`,
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
  };
}

const strings = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(text);

/** What an adapter-observed pass in C2 or C8 must record, Core 2678 and 2683, keyed by the record it decides. */
export const DEPLOYMENT_CONTENT: Readonly<
  Record<"C2-2" | "C2-3" | "C8-4", readonly [scenario: string, missing: (deployment: Record<string, unknown>) => string | undefined]>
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
      return text(clock.clock) && times.every((time) => text(time) && Number.isFinite(Date.parse(time)))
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
  const unverified = Array.isArray(deployment.unverified) && deployment.unverified.length > 0;
  return !text(deployment.adapterId) || surfaces.some((list) => !(Array.isArray(list) && list.length)) || unverified;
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

