// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AdmissionRole } from "../../src/report/admissions.ts";
import { type CaseKind, unitKey } from "../../src/report/rerun-pack.ts";
import { type RecordedRerunIdentity, rerunIdentityMismatches } from "../../src/report/rerun-plan.ts";

export type RuleFixtureKey = {
  readonly record: string;
  readonly caseKind: CaseKind;
  readonly caseId: string;
  readonly role: AdmissionRole;
  readonly profile: string;
};

type FixtureInput = RuleFixtureKey & { readonly identity: RecordedRerunIdentity };
export type ReportFixtureRow = FixtureInput & { readonly outcome: "fail" | "not-run" | "pass" };
export type AdmissionFixtureRow = FixtureInput & { readonly disposition: "admitted" | "incomplete" };

type ReportObservation =
  | { readonly state: "missing" }
  | { readonly state: "observed"; readonly outcome: ReportFixtureRow["outcome"] }
  | { readonly state: "ambiguous"; readonly sawFailure: boolean };

type AdmissionObservation =
  | { readonly state: "missing" }
  | { readonly state: "observed"; readonly disposition: AdmissionFixtureRow["disposition"] }
  | { readonly state: "ambiguous" };

const id = (row: RuleFixtureKey) => JSON.stringify([row.record, unitKey(row.caseKind, row.caseId), row.role, row.profile]);

function groupFixtureRows<T extends FixtureInput>(
  identity: RecordedRerunIdentity,
  inventory: ReadonlySet<string>,
  rows: readonly T[],
): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = id(row);
    if (!inventory.has(key) || rerunIdentityMismatches(identity, row.identity).length !== 0) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/** A source-alignment fixture, not programme intake, a rerun merge, or a conformance verdict. */
export function alignOpenRuleFixture(
  identity: RecordedRerunIdentity,
  expected: readonly RuleFixtureKey[],
  reports: readonly ReportFixtureRow[],
  admissions: readonly AdmissionFixtureRow[],
): { readonly key: RuleFixtureKey; readonly report: ReportObservation; readonly admissions: AdmissionObservation }[] {
  const inventory = new Set(expected.map(id));
  if (inventory.size !== expected.length) throw new Error("duplicate fixture inventory key");
  const reportGroups = groupFixtureRows(identity, inventory, reports);
  const admissionGroups = groupFixtureRows(identity, inventory, admissions);

  return expected.map((key) => {
    const reportRows = reportGroups.get(id(key)) ?? [];
    const admissionRows = admissionGroups.get(id(key)) ?? [];
    const [reported] = reportRows;
    const [admitted] = admissionRows;
    const report: ReportObservation = reportRows.length > 1
      ? { state: "ambiguous", sawFailure: reportRows.some((entry) => entry.outcome === "fail") }
      : reported ? { state: "observed", outcome: reported.outcome } : { state: "missing" };
    const admissions: AdmissionObservation = admissionRows.length > 1 ? { state: "ambiguous" }
      : admitted ? { state: "observed", disposition: admitted.disposition } : { state: "missing" };
    return { key, report, admissions };
  });
}
