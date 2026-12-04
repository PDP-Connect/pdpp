// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import type { AssessmentReport } from "./result.ts";
import { assessmentView } from "./assessment-view.ts";

type View = ReturnType<typeof assessmentView>;
type Finding = View["roles"][number]["assertions"][number];
export function findingLines(item: Finding): string[] {
  const lines = [`${item.outcome.toUpperCase()} · ${item.requirementId} · Core line ${item.coreLine} · ${item.caseId}`];
  lines.push(`  Core: ${item.coreText}`);
  if ("detail" in item) lines.push(`  Detail: ${item.detail}`);
  if ("condition" in item)
    lines.push(`  Core condition (line ${item.condition.coreLine}): ${item.condition.condition}`);
  if ("missingInput" in item) lines.push(`  Missing input: ${item.missingInput}`);
  if ("evidence" in item)
    for (const evidence of item.evidence)
      lines.push(`  Evidence: ${evidence.observation} (source: ${evidence.source})`);
  return lines;
}

export function renderAssessmentText(report: AssessmentReport): string {
  const view = assessmentView(report);
  const lines = [
    `Assessment: ${view.subject.id} v${view.subject.version}`,
    `Limits: ${view.subject.limits.join(", ") || "none specified"}`,
    `Core: ${view.spec.document} ${view.spec.version} (${view.spec.revision})`,
    `Verdict: ${view.verdict}`,
    "",
    "Required assertions",
  ];
  for (const role of view.roles) {
    const c = role.counts;
    lines.push(
      "",
      `${role.role}: pass ${c.pass}, fail ${c.fail}, not applicable ${c.notApplicable}, not verified ${c.notVerified}, attested ${c.attested}`
    );
    for (const assertion of role.assertions) lines.push(...findingLines(assertion));
  }
  for (const [label, assertions] of [
    ["SHOULD", view.should],
    ["MAY", view.may],
  ] as const) {
    lines.push("", label);
    for (const assertion of assertions) lines.push(`${assertion.role}:`, ...findingLines(assertion));
  }
  lines.push("", "Signed statements");
  for (const statement of view.signedStatements)
    lines.push(
      `${statement.label}${statement.reviewer ? ` (${statement.reviewer})` : ""}: ${statement.signer} · ${statement.requirementIds.join(", ")} · ${statement.statement}`
    );
  return `${lines.join("\n")}\n`;
}
