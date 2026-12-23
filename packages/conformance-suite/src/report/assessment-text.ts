// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { assessmentView } from "./assessment-view.ts";
import { publicAssessmentReport } from "./publish.ts";
import type { AssessmentReport } from "./result.ts";
import { SAMPLED_PASS_NOTE, TESTING_LIMIT, TESTING_STANDARD, TESTING_STANDARD_URL } from "./tested-example.ts";

type View = ReturnType<typeof assessmentView>;
type Finding = View["roles"][number]["assertions"][number];
const outcomeWords = (outcome: string) => outcome.replaceAll("-", " ").toUpperCase();

function findingLabel(item: Finding): string {
  // A case result under a record that is settled otherwise is never printed as that record's verdict.
  if (item.recordOutcome !== undefined && item.recordOutcome !== item.outcome && !item.brokerModel) {
    return `CASE ${outcomeWords(item.outcome)} (record: ${outcomeWords(item.recordOutcome)})`;
  }
  if (item.outcome === "pass" && item.brokerModel === "broker-data-access-check") {
    return "PASS (conditional on broker change)";
  }
  if (item.brokerModel && (item.outcome === "pass" || item.outcome === "fail")) {
    return `${outcomeWords(item.outcome)} (broker model)`;
  }
  if (item.outcome === "pass" && item.remainingDuty) {
    return "PASS (service part)";
  }
  return outcomeWords(item.outcome);
}

export function collapseEvidence(lines: readonly string[]): string[] {
  const repetitions = new Map<string, number>();
  const evidence = (line: string) => /^ {2}(?:Measured evidence|Violation evidence|Evidence): /u.test(line);
  for (const line of lines) if (evidence(line)) repetitions.set(line, (repetitions.get(line) ?? 0) + 1);
  const printed = new Set<string>();
  return lines.flatMap((line) => {
    if (!evidence(line)) return [line];
    if (printed.has(line)) return [];
    printed.add(line);
    const count = repetitions.get(line) ?? 1;
    return [count > 1 ? `${line} (×${count})` : line];
  });
}

export function findingLines(item: Finding): string[] {
  const inline = [
    item.modelMode && `Suite broker model: ${item.modelMode}`,
    item.outcome === "pass" && item.remainingDuty,
    item.staleStatement,
  ].filter(Boolean);
  const lines = [
    [findingLabel(item), item.requirementId, `Core line ${item.coreLine}`, item.caseId, ...inline].join(" · "),
  ];
  lines.push(`  Core: ${item.coreText}`);
  if ("observedPass" in item && item.observedPass) {
    lines.push("  Measured part: PASS");
  }
  if ("observedEvidence" in item && item.observedEvidence) {
    for (const evidence of item.observedEvidence) {
      lines.push(`  Measured evidence: ${evidence.observation} (source: ${evidence.source})`);
    }
  }
  if ("attestation" in item && item.attestation) {
    lines.push(`  Statement part: ${item.attestation}`);
  }
  if (item.provenanceNote) {
    lines.push(`  Evidence: ${item.provenanceNote}`);
  }
  if (item.configurationDigest) {
    lines.push(`  Build/configuration digest: ${item.configurationDigest}`);
  }
  if (item.wireTraceSource) {
    lines.push(`  Evidence: ${item.wireTraceSource} wire trace (source: target and suite peer captures)`);
  }
  if ("detail" in item) {
    lines.push(`  Detail: ${item.detail}`);
  }
  if ("condition" in item) {
    lines.push(`  Core condition (line ${item.condition.coreLine}): ${item.condition.condition}`);
  }
  if ("reason" in item) {
    lines.push(
      `  Reason (${item.reason.owner} acts): ${item.reason.text}`,
      `  Reason code: ${item.reason.code}`,
      `  Next step: ${item.reason.nextStep}`
    );
  }
  if ("violation" in item) {
    lines.push(`  Observed violation of ${item.violation.recordId}: ${item.violation.detail}`);
    for (const evidence of item.violation.evidence) {
      lines.push(`  Violation evidence: ${evidence.observation} (source: ${evidence.source})`);
    }
  }
  if ("testedOn" in item && item.testedOn?.length) {
    lines.push(`  ${item.sampleNote}`, "  Tested on", ...item.testedOn.map((example) => `    • ${example}`));
  }
  if ("evidence" in item) {
    for (const evidence of item.evidence) {
      lines.push(`  Evidence: ${evidence.observation} (source: ${evidence.source})`);
    }
  }
  if (item.outcome === "fail" && !item.brokerModel) {
    lines.push("  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.");
  }
  return collapseEvidence(lines);
}

function gapLines(gap: View["roles"][number]["gaps"][number]): string[] {
  if (gap.uncovered) {
    return [
      `UNCOVERED · ${gap.requirementId} · Core line ${gap.coreLine} · no case`,
      `  Core: ${gap.coreText}`,
      `  No case in this suite release decides this record: ${gap.uncovered.text}`,
      "  Next step: A suite maintainer must add the missing case or observation; a target change alone cannot establish this duty.",
    ];
  }
  const label = outcomeWords(gap.verdict ?? "");
  if (gap.statementSlot) {
    return [
      `${gap.statementSlot.label} · ${gap.requirementId} · Core line ${gap.coreLine}`,
      `  Core: ${gap.coreText}`,
      ...gap.reasons.map((reason) => `  Why a statement is needed: ${reason.text}`),
    ];
  }
  return [
    `${label} · ${gap.requirementId} · Core line ${gap.coreLine} · ${gap.evidenceMode}`,
    `  Core: ${gap.coreText}`,
    ...gap.reasons.flatMap((reason) => [
      `  Reason (${reason.owner} acts): ${reason.text}`,
      `  Reason code: ${reason.code}`,
      `  Next step: ${reason.nextStep}`,
    ]),
    ...(gap.blockedBy.length > 0 ? [`  Blocked by: ${gap.blockedBy.join(", ")}`] : []),
  ];
}

function otherPartyLines(record: View["roles"][number]["otherParty"][number]): string[] {
  return [
    `OTHER PARTY · ${record.requirementId} · Core line ${record.coreLine}`,
    `  Core: ${record.coreText}`,
    `  Duty of: ${record.dataHolder}`,
    `  Core lines that place the duty on the party that holds the data: ${record.coreLines.join(", ")}`,
    `  Why: ${record.basis}`,
    `  Deployment declaration: ${record.declaration}`,
    record.cases.length === 0
      ? "  Counted apart: no case observed this duty, and it is never counted as a pass."
      : "  Counted apart: the case results below are not the service's verdict on this duty, and it is never counted as a pass.",
    ...record.cases.flatMap((item) => findingLines(item).map((line) => `  ${line}`)),
  ];
}

function declaredInapplicableLines(record: View["roles"][number]["declaredInapplicable"][number]): string[] {
  return [
    `NOT APPLICABLE · ${record.requirementId} · Core line ${record.coreLine} · declared by the target`,
    `  Core: ${record.coreText}`,
    `  Core condition (line ${record.condition.coreLine}): ${record.condition.condition}`,
    ...record.evidence.map(({ source, observation }) => `  Evidence: ${observation} (source: ${source})`),
  ];
}

function notTestedLines(record: View["roles"][number]["notTested"][number]): string[] {
  return [
    `NOT TESTED DIRECTLY · ${record.requirementId} · Core line ${record.coreLine}`,
    `  Core: ${record.coreText}`,
    `  Reason: ${record.reason}`,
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

/** Beside a not-run count: how many of those the product refused a setup step for, rather than the run lacking something. */
function answeredNote(count: number): string {
  return count > 0 ? ` (${count} of them where the product refused a setup step)` : "";
}

function roleLines(role: View["roles"][number]): string[] {
  const c = role.counts;
  return [
    "",
    `${role.role}: pass ${c.pass}, scoped pass ${c.scopedPass}, warning ${c.warning}, fail ${c.fail}, inconclusive ${c.inconclusive}, not run ${c.notRun}${answeredNote(c.notRunProductAnswered)}, error ${c.error}, not applicable ${c.notApplicable}, other party ${c.otherParty}, uncovered ${c.uncovered}, attested ${c.attested}`,
    ...role.assertions.flatMap(findingLines),
    ...role.declaredInapplicable.flatMap(declaredInapplicableLines),
    ...role.gaps.flatMap(gapLines),
    ...role.notTested.flatMap(notTestedLines),
    ...role.otherParty.flatMap(otherPartyLines),
  ];
}

function statementLines(statement: View["implementationStatement"]): string[] {
  if (!statement) {
    return [];
  }
  const { implementation, schemaVersion, revision, facts } = statement;
  return [
    "",
    `Implementation conformance statement v${schemaVersion} · ${implementation} · ${revision}`,
    ...facts.flatMap(({ name, evidence }) =>
      evidence.map(({ source, observation }) => `  ${name} · ${observation} (source: ${source})`)
    ),
  ];
}

function sharedDutyLines(duties: View["sharedDuties"]): string[] {
  if (duties.length === 0) {
    return [];
  }
  return [
    "",
    "Shared client duties",
    ...duties.flatMap((duty) => [
      `${duty.requirementId} · Core line ${duty.coreLine} · ${duty.outcome === "pass" ? "PASS (service part)" : outcomeWords(duty.outcome)}`,
      `  Assessed here: ${duty.assessedPart}`,
      `  Duty of ${duty.dataHolder}: ${duty.basis} (Core ${duty.coreLines.join(", ")})`,
      `  Deployment evidence: ${duty.declaration}`,
      ...duty.reasons.map((reason) => `  Missing (${reason.owner} acts): ${reason.text}`),
    ]),
  ];
}

function headerLines(view: View): string[] {
  return [
    `Assessment: ${view.subject.id} v${view.subject.version}`,
    ...(view.subject.revision === undefined ? [] : [`Subject revision: ${view.subject.revision}`]),
    `Limits: ${view.subject.limits.join(", ") || "none specified"}`,
    ...(view.statementMismatch ? [view.statementMismatch] : []),
    ...suiteLines(view.suite),
    `Core: ${view.spec.document} ${view.spec.version} (${view.spec.revision})`,
    `Verdict: ${view.verdict}`,
    `Records: ${view.scope.records} in the catalogue; ${view.scope.selected.pass} pass, ${view.scope.selected.warning} warning, ${view.scope.selected.fail} fail, ${view.scope.selected.inconclusive} inconclusive, ${view.scope.selected["not-run"]} not run${answeredNote(view.scope.selectedNotRunProductAnswered)}, ${view.scope.selected.error} error`,
    `Record passes: ${view.scope.pass} whole, ${view.scope.scopedPass} scoped (service part)`,
    `Record fails: ${view.scope.requiredFail}; warnings: ${view.scope.recommendedWarning} recommended (SHOULD; a missed recommendation does not decide the verdict)`,
    ...(view.scope.scopedPass > 0
      ? [
          "PASS (service part) means the case observed the service's part of a shared duty. The row names the app's remaining duty.",
        ]
      : []),
    `${SAMPLED_PASS_NOTE} The Tested on list names the examples for each sampled pass.`,
    `${TESTING_LIMIT} (${TESTING_STANDARD}, ${TESTING_STANDARD_URL})`,
    `Scope: not applicable ${view.scope.notApplicable.capability} by capability and ${view.scope.notApplicable.role} by role; uncovered ${view.scope.uncovered["no-case"]} with no case, ${view.scope.uncovered["no-duty"]} stating no duty, ${view.scope.uncovered.permission} permissions`,
    ...(view.scope.otherParty > 0
      ? [
          `Duties of another party in this deployment: ${view.scope.otherParty} (counted apart from pass, fail and not applicable; never a pass)`,
        ]
      : []),
    ...statementLines(view.implementationStatement),
    "",
    "Required assertions",
  ];
}

export function renderAssessmentText(report: AssessmentReport, options: { readonly public?: boolean } = {}): string {
  const view = assessmentView(options.public ? publicAssessmentReport(report) : report);
  const lines = headerLines(view);
  for (const role of view.roles) {
    lines.push(...roleLines(role));
  }
  lines.push(...sharedDutyLines(view.sharedDuties));
  for (const [label, assertions, gaps] of [
    ["SHOULD", view.should, view.shouldGaps],
    ["MAY", view.may, view.mayGaps],
  ] as const) {
    lines.push("", label);
    for (const assertion of assertions) {
      lines.push(`${assertion.role}:`, ...findingLines(assertion));
    }
    lines.push(...gaps.flatMap(gapLines));
  }
  lines.push("", `Optional (MAY) records with no case: ${view.optional.length}`);
  for (const record of view.optional) {
    lines.push(
      `OPTIONAL · ${record.role} · ${record.requirementId} · Core line ${record.coreLine}`,
      `  Core: ${record.coreText}`,
      "  A permission: a target cannot fail it, and it is never counted as a pass."
    );
  }
  if (view.productStatementAnswers.length > 0) {
    lines.push("", "Product statement answers (not signed or independently verified)");
    for (const answer of view.productStatementAnswers) {
      lines.push(`${answer.recordId} · ${answer.answer}`);
      if (answer.reason !== undefined) {
        lines.push("  The product supplied a reason; it is not published as an unsigned statement.");
      }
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
