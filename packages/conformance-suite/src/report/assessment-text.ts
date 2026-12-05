// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { assessmentView } from "./assessment-view.ts";
import type { AssessmentReport } from "./result.ts";

type View = ReturnType<typeof assessmentView>;
type Finding = View["roles"][number]["assertions"][number];
export function findingLines(item: Finding): string[] {
  const lines = [`${item.outcome.toUpperCase()} · ${item.requirementId} · Core line ${item.coreLine} · ${item.caseId}`];
  lines.push(`  Core: ${item.coreText}`);
  if ("detail" in item) {
    lines.push(`  Detail: ${item.detail}`);
  }
  if ("condition" in item) {
    lines.push(`  Core condition (line ${item.condition.coreLine}): ${item.condition.condition}`);
  }
  if ("missingInput" in item) {
    lines.push(`  Missing input: ${item.missingInput}`);
  }
  if ("evidence" in item) {
    for (const evidence of item.evidence) {
      lines.push(`  Evidence: ${evidence.observation} (source: ${evidence.source})`);
    }
  }
  return lines;
}

function gapLines(gap: View["roles"][number]["gaps"][number]): string[] {
  const who = gap.cause === "suite" ? "the suite" : "the target";
  return [
    `NOT VERIFIED · ${gap.requirementId} · Core line ${gap.coreLine} · ${gap.basis}`,
    `  Core: ${gap.coreText}`,
    ...gap.missingInputs.map((input) => `  Missing input (${who} must supply): ${input}`),
    ...(gap.blockedBy.length > 0 ? [`  Blocked by: ${gap.blockedBy.join(", ")}`] : []),
  ];
}

function suiteLines(suite: ReturnType<typeof assessmentView>["suite"]): string[] {
  if (!suite) {
    return [];
  }
  const revision = suite.revision ?? "unknown (not a Git checkout)";
  return [
    `Suite: ${suite.name} ${suite.version}, revision ${revision}${suite.dirty ? " (uncommitted changes)" : ""}${suite.dirty === null ? " (cleanliness unknown)" : ""}`,
  ];
}

export function renderAssessmentText(report: AssessmentReport): string {
  const view = assessmentView(report);
  const lines = [
    `Assessment: ${view.subject.id} v${view.subject.version}`,
    `Limits: ${view.subject.limits.join(", ") || "none specified"}`,
    ...suiteLines(view.suite),
    `Core: ${view.spec.document} ${view.spec.version} (${view.spec.revision})`,
    `Verdict: ${view.verdict}`,
    `Scope: ${view.scope.inScope} in scope, ${view.scope.outOfScope} belong to unclaimed roles and are listed apart`,
    "",
    "Required assertions",
  ];
  for (const role of view.roles) {
    const c = role.counts;
    lines.push(
      "",
      `${role.role}: pass ${c.pass}, fail ${c.fail}, not applicable ${c.notApplicable}, not verified ${c.notVerified}, attested ${c.attested}`
    );
    for (const assertion of role.assertions) {
      lines.push(...findingLines(assertion));
    }
    for (const gap of role.gaps) {
      lines.push(...gapLines(gap));
    }
  }
  for (const [label, assertions] of [
    ["SHOULD", view.should],
    ["MAY", view.may],
  ] as const) {
    lines.push("", label);
    for (const assertion of assertions) {
      lines.push(`${assertion.role}:`, ...findingLines(assertion));
    }
  }
  lines.push("", view.screened ? "Signed statements" : "Signed statements (Not screened, not counted)");
  for (const statement of view.signedStatements) {
    lines.push(
      `${statement.label}${statement.reviewer ? ` (${statement.reviewer})` : ""}: ${statement.signer} · ${statement.requirementIds.join(", ")} · ${statement.statement}`
    );
  }
  if (view.refused.length > 0) {
    lines.push("", "Refused statements");
    for (const entry of view.refused) {
      for (const refusal of entry.refusals) {
        lines.push(
          `Refused: ${entry.signer} · ${refusal.requirementId ?? entry.requirementIds.join(", ")} · ${refusal.reason} · ${refusal.detail}`
        );
      }
    }
  }
  return `${lines.join("\n")}\n`;
}
