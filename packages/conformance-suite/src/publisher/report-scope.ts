// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Section 9 report checks take scope from the same run roles that determine the assessment plan.

import { SECTION_9_SCENARIOS } from "../report/section9-scenarios.ts";
import type { Role } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { Finding } from "./finding.ts";
import { object, text } from "./finding.ts";

/** The roles each scenario names (Core 2656: "Each case below is a conformance requirement on the roles it names"). */
export function scenarioRoles(id: string): readonly Role[] {
  return SECTION_9_SCENARIOS.find((scenario) => scenario.id === id)?.roles ?? [];
}

export const inRoleScope = (scenario: string, roles: ReadonlySet<Role>): boolean =>
  scenarioRoles(scenario).some((role) => roles.has(role));

export interface ReportScope {
  readonly roles: ReadonlySet<Role> | undefined;
  readonly documentExcludes: (role: Role) => boolean;
}

/** Core 2656 limits each scenario to the roles it names. A document can contradict the run's role set. */
export function roleScopeFinding(
  rule: string,
  scenario: string,
  { roles, documentExcludes }: ReportScope
): Finding | undefined {
  const required = scenarioRoles(scenario);
  if (roles === undefined) {
    return { rule, status: "incomplete", reason: "Supply the claimed roles of the configuration under test." };
  }
  const inScope = required.filter((role) => roles.has(role));
  if (inScope.length > 0) {
    if (inScope.every(documentExcludes)) {
      return { rule, status: "fail", reason: `The report excludes the run's role for scenario ${scenario}.` };
    }
    return undefined;
  }
  const { trigger } = requirementRecord(rule);
  if (trigger.kind === "unconditional") {
    throw new Error(`${rule} has no Core condition to report Not applicable against.`);
  }
  const claimed = [...roles].join(", ") || "no Core role";
  const observation = `Scenario ${scenario} names ${required.join(", ")}. The run claims ${claimed}.`;
  return {
    rule,
    status: "not-applicable",
    reason: observation,
    evidence: [{ source: "Claimed roles of the tested configuration", observation }],
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
  };
}

export const strings = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(text);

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
      const [received, cancelled, completed] = times.map((time) => (text(time) ? Date.parse(time) : Number.NaN));
      // A cancellation lands after the receipt it cancels, and the stop completes no earlier than the cancellation.
      const ordered =
        [received, cancelled, completed].every(Number.isFinite) &&
        (received as number) <= (cancelled as number) &&
        (cancelled as number) <= (completed as number);
      return text(clock.clock) && ordered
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

