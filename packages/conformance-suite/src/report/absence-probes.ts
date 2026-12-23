// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Joins a target's absence probes to the records a report holds Not applicable by capability. A rule under an item is
// confirmed only when a probe row speaks for that item and the answer passed its checks in this run. The records, their
// counts and the exit code do not change: a probe adds evidence beside a declaration, it does not replace it.

import type { AbsenceProbeReport, AbsenceProbeRow, OwedAbsenceProbe } from "../harness/absence-probes.ts";
import { findingOf } from "../harness/absence-probes.ts";
import type { AssessmentReport, CapabilityBasis } from "./record-result.ts";

/** The records standing Not applicable by capability, with their item. */
function rulesByItem(report: AssessmentReport): ReadonlyMap<string, readonly string[]> {
  const byItem = new Map<string, string[]>();
  for (const row of report.records) {
    if (row.state !== "not-applicable" || !row.basis.code.startsWith("capability:")) {
      continue;
    }
    const { item } = row.basis as CapabilityBasis;
    byItem.set(item, [...(byItem.get(item) ?? []), row.record.id]);
  }
  return byItem;
}

export function absenceProbeReport(
  report: Pick<AssessmentReport, "records">,
  rows: readonly AbsenceProbeRow[]
): AbsenceProbeReport {
  const byItem = rulesByItem(report as AssessmentReport);
  const spoken = new Set(rows.flatMap(({ items }) => items));
  const findings = rows.map((row) => ({
    ...findingOf(row),
    rules: row.items.flatMap((item) => byItem.get(item) ?? []),
  }));
  const owed: OwedAbsenceProbe[] = [...byItem]
    .filter(([item]) => !spoken.has(item))
    .map(([item, rules]) => ({ item, rules }));
  return { findings, owed };
}

/** The report with the probes' findings beside its records. With no probe rows the report is returned unchanged. */
export function withAbsenceProbes(report: AssessmentReport, rows: readonly AbsenceProbeRow[] | undefined): AssessmentReport {
  return rows ? { ...report, absenceProbes: absenceProbeReport(report, rows) } : report;
}

/**
 * Records confirmed by probes in this report. A rule is confirmed when at least one probe speaks for its item and every
 * probe that does passed. One that failed, was unobserved or states the item not observable leaves it unconfirmed.
 */
export function confirmedByProbe(report: Pick<AssessmentReport, "absenceProbes">): ReadonlySet<string> {
  const states = new Map<string, string[]>();
  for (const { state, rules } of report.absenceProbes?.findings ?? []) {
    for (const rule of rules) {
      states.set(rule, [...(states.get(rule) ?? []), state]);
    }
  }
  return new Set([...states].filter(([, all]) => all.every((state) => state === "passed")).map(([rule]) => rule));
}
