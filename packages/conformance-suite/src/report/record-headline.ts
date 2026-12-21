// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isTestAffordance } from "../harness/declared-surface-classification.ts";
import type { RecordSummary } from "./record-result.ts";
import { keyOf } from "./verdict.ts";

type HeadlineRecord =
  | Pick<Extract<RecordSummary, { state: "selected" }>, "state" | "verdict" | "reasons">
  | { readonly state: "not-applicable"; readonly basis?: { readonly code: string } }
  | { readonly state: "uncovered" };

function affordanceNames(row: Extract<HeadlineRecord, { state: "selected" }>): Set<string> {
  const names = new Set<string>();
  for (const { code } of row.reasons) {
    if (!code.startsWith("control:") && !code.startsWith("input:") && !code.startsWith("fixture:")) continue;
    const name = keyOf(code);
    if (name !== undefined && isTestAffordance(name)) names.add(name);
  }
  return names;
}

/** Count ledger outcomes without reclassifying them. An out-of-scope role is not a product N/A. */
export function recordHeadline(rows: readonly HeadlineRecord[], inline: (value: string) => string): string[] {
  const counts = { pass: 0, fail: 0, notApplicable: 0, notRun: 0, blocked: 0, affordance: 0, other: 0 };
  const affected = new Map<string, number>();
  for (const row of rows) {
    if (row.state === "not-applicable") {
      if (!row.basis?.code.startsWith("role:")) counts.notApplicable++;
      continue;
    }
    if (row.state !== "selected") continue;
    if (row.verdict === "pass" || row.verdict === "fail") {
      counts[row.verdict]++;
      continue;
    }
    if (row.verdict !== "not-run") continue;
    counts.notRun++;
    if (row.reasons.some(({ code }) => code.startsWith("blocked-by:"))) {
      counts.blocked++;
      continue;
    }
    const names = affordanceNames(row);
    if (names.size === 0) {
      counts.other++;
      continue;
    }
    counts.affordance++;
    for (const name of names) affected.set(name, (affected.get(name) ?? 0) + 1);
  }
  const ranked = [...affected].sort(([left, lc], [right, rc]) => rc - lc || (left < right ? -1 : left > right ? 1 : 0));
  return [
    `Core records: ${counts.pass} pass, ${counts.fail} fail, ${counts.notApplicable} not applicable.`,
    "",
    `Not run: ${counts.notRun} total (${counts.blocked} blocked by a fail, ${counts.affordance} need test affordances, ${counts.other} other).`,
    ...(ranked.length === 0 ? [] : [
      "",
      "Test affordances to bind in the kit (a record may need more than one):",
      "| Records affected | Kit binding to add |",
      "| ---: | --- |",
      ...ranked.map(([name, count]) => `| ${count} | Bind \`${inline(name)}\` |`),
    ]),
  ];
}
