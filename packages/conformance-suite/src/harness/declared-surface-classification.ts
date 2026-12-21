// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { RequirementRecord } from "../requirements/catalog.ts";

type Role = RequirementRecord["role"];
export type SurfaceClassification =
  | { readonly kind: "test-affordance" }
  | { readonly kind: "mandatory"; readonly coreLine: number; readonly role: Role; readonly recordId: string; readonly dependents: readonly string[] }
  | { readonly kind: "conditional"; readonly coreLine: number; readonly role: Role; readonly records: readonly string[] };

const affordance = { kind: "test-affordance" } as const;
const required = (coreLine: number, role: Role, recordId: string, dependents: readonly string[]): SurfaceClassification =>
  ({ kind: "mandatory", coreLine, role, recordId, dependents });
const conditional = (coreLine: number, role: Role, records: readonly string[]): SurfaceClassification =>
  ({ kind: "conditional", coreLine, role, records });
const representative = ["7.5-1a", "7.5-1b", "7.5-1c", "7.5-1d", "7.5-1e", "7.5-1f"];
const fetchDeclaration = ["5.R942-1", "5.R942-2", "5.R942-3a", "5.R942-3b", "5.R944-1", "5.R944-2"];
const providerActions = ["8.2-1", "8.2-2", "8.2-3", "8.2-4", "8.2-5", "8.2-6", "8.2-7", "8.2-8", "8.2-9", "8.2-10", "8.2-11"];

/**
 * Closed v3 action inventory plus legacy reason names. An absent adapter hook is not proof of an
 * absent product feature. Only an explicit declaration of a classified product surface can decide
 * any record. The affordance classification is conservative where a test binding can be absent
 * even though a product meets Core through another path.
 */
export const SURFACE_CLASSIFICATION: Readonly<Record<string, SurfaceClassification>> = {
  "controls.identityClient": affordance,
  "representativeSessions": conditional(1453, "authorization-server", representative),
  "declarations.fetch": conditional(942, "authorization-server", fetchDeclaration),
  "declarations.admit": affordance,
  "submitDeclarationDocument": affordance,
  "controls.publishNextDeclaration": affordance,
  "openProviderAction": conditional(1975, "resource-server", providerActions),
  "controls.setEligibility": affordance,
  "narrowing": affordance,
  "tokens.controls.disableLifecycleToken": required(1716, "authorization-server", "7.21-15", ["7.21-16"]),
  "openExtensionDeployment": affordance,
  "introspect": affordance,
  "resources.introspection": affordance,
  "identities": affordance,
  "selectionFixture": affordance,
  "seed": affordance,
  "issueGrant": affordance,
  "issueRefreshableGrant": affordance,
  "otherClient": affordance,
  "owner-review": affordance,
  "kit.pages": affordance,
  "no-lifetime-control": affordance,
  "lifecycleDeployment.open": affordance,
  "lifecycleDeployment.open.systemClock": affordance,
  "deployment.up": affordance,
  "identities.owner": affordance,
  "identities.secondOwner": affordance,
  "identities.grantor": conditional(1453, "authorization-server", representative),
  "identities.appUser": affordance,
  "identities.operator": affordance,
  "clients.client": affordance,
  "clients.client2": affordance,
  "clients.trust": affordance,
  "declare.submit": affordance,
  "declare.withdraw": affordance,
  "declare.eligibility": affordance,
  "seed.ingest": affordance,
  "seed.delete": affordance,
  "seed.upload": affordance,
  "owner-review.show": affordance,
  "owner-review.approve": affordance,
  "owner-review.deny": affordance,
  "owner-review.narrow": affordance,
  "owner-review.set-expiry": affordance,
  "owner-review.set-language": affordance,
  "owner-review.elect-identifier": affordance,
  "owner-review.approve-as-grantor": conditional(1453, "authorization-server", representative),
  "lifecycle.end": affordance,
  "lifecycle.narrow": affordance,
  "lifecycle.erase": affordance,
  "lifecycle.withdraw-stream": affordance,
  "lifecycle.disable-token": required(1716, "authorization-server", "7.21-15", ["7.21-16"]),
  "lifecycle.security-end": affordance,
  "lifecycle.client-end": affordance,
  "lifecycle.decommission": affordance,
  "lifecycle.show-ending": affordance,
  "lifecycle.history": affordance,
  "lifecycle.pending-actions": affordance,
  "lifecycle.recover": affordance,
  "clock.advance": affordance,
  "clock.set-back": affordance,
  "app-driver.authorize": affordance,
  "app-driver.sync": affordance,
  "app-driver.read": affordance,
  "app-driver.show": affordance,
  "app-driver.held": affordance,
  "app-driver.disconnect": affordance,
  "app-driver.lifecycle-query": affordance,
  "app-driver.lifecycle-report": affordance,
  "app-driver.revoke": affordance,
  "app-driver.recover": affordance,
  "collect.run": affordance,
  "procedures.attest": affordance,
  "procedures.verify": affordance,
  "procedures.acquire": affordance,
  "procedures.cease": affordance,
};

export function isTestAffordance(name: string): boolean {
  return Object.hasOwn(SURFACE_CLASSIFICATION, name) && SURFACE_CLASSIFICATION[name]?.kind === "test-affordance";
}

/** Read only named absence entries with an operator reason. Never convert a missing binding into an absence claim. */
export function declaredAbsentSurfaces(declaration: Readonly<Record<string, unknown>> | undefined): readonly string[] {
  if (!Array.isArray(declaration?.notOffered)) return [];
  return [...new Set(declaration.notOffered.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null || !("action" in item) || !("reason" in item)) return [];
    return typeof item.action === "string" && Object.hasOwn(SURFACE_CLASSIFICATION, item.action) &&
      typeof item.reason === "string" && item.reason.trim() !== "" ? [item.action] : [];
  }))];
}

export function classifiedAbsence(record: RequirementRecord, actions: readonly string[]) {
  for (const action of actions) {
    if (!Object.hasOwn(SURFACE_CLASSIFICATION, action)) continue;
    const row = SURFACE_CLASSIFICATION[action];
    if (!row || row.kind === "test-affordance" || row.role !== record.role) continue;
    if (row.kind === "mandatory") {
      if (row.recordId === record.id && row.coreLine === record.coreLine && record.level === "must") {
        return { kind: "absent-mandatory" as const, action, coreLine: row.coreLine };
      }
      if (row.dependents.includes(record.id)) {
        return { kind: "absent-prerequisite" as const, action, coreLine: row.coreLine, recordId: row.recordId };
      }
    } else if (row.records.includes(record.id) && record.trigger.kind === "core-condition") {
      return {
        kind: "not-applicable" as const,
        condition: { coreLine: record.trigger.coreLine, condition: record.trigger.condition },
        evidence: [{
          source: "declaration.json / notOffered",
          observation: `The deployment declares ${action} not offered (Core line ${row.coreLine}).`,
        }] as const,
      };
    }
  }
  return undefined;
}
