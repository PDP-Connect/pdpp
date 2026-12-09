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
  if (item.recordOutcome !== undefined && item.recordOutcome !== item.outcome && !item.accountModel) {
    return `CASE ${outcomeWords(item.outcome)} (record: ${outcomeWords(item.recordOutcome)})`;
  }
  if (item.outcome === "pass" && item.accountModel === "account-data-access-check") {
    return "PASS (conditional on Account change)";
  }
  if (item.accountModel && (item.outcome === "pass" || item.outcome === "fail")) {
    return `${item.outcome.toUpperCase()} (Account model)`;
  }
  if (item.outcome === "pass" && item.remainingDuty) {
    return "PASS (service part)";
  }
  return item.outcome.toUpperCase();
}

export function findingLines(item: Finding): string[] {
  const inline = [
    item.modelMode && `Suite Account model: ${item.modelMode}`,
    item.outcome === "pass" && item.remainingDuty,
    item.staleStatement,
  ].filter(Boolean);
  const lines = [
    [findingLabel(item), item.requirementId, `Core line ${item.coreLine}`, item.caseId, ...inline].join(" · "),
  ];
  lines.push(`  Core: ${item.coreText}`);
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
  if ("missingInput" in item) {
    lines.push(
      `  Missing input: ${item.missingInput}`,
      `  Next step: ${fixtureActions.get(item.missingInput) ?? "Supply the named evidence and rerun this case with --case; see README.md → Run a target."}`
    );
  }
  if ("testedOn" in item && item.testedOn?.length) {
    lines.push(`  ${item.sampleNote}`, "  Tested on", ...item.testedOn.map((example) => `    • ${example}`));
  }
  if ("evidence" in item) {
    for (const evidence of item.evidence) {
      lines.push(`  Evidence: ${evidence.observation} (source: ${evidence.source})`);
    }
  }
  if (item.outcome === "fail" && !item.accountModel) {
    lines.push("  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.");
  }
  return lines;
}

// Guidance is suite-authored; never concatenate target statements into it.
const fixtureActions = new Map([
  [
    "Family adapter: authorization",
    "Supply an authorization family adapter that stages real disposable owner decisions; see README.md → Run a target.",
  ],
  [
    "Family adapter: resources",
    "Supply a resource family adapter with independently seeded disposable records; see README.md → Record operator adapters.",
  ],
  [
    "Family adapter: tokens",
    "Supply a token family adapter that issues disposable grants and observes the token endpoint; see README.md → Run a target.",
  ],
]);

const gapActions = new Map([
  ["stale-declaration", "Review the implementation statement for the assessed revision."],
  [
    "account-model",
    "Deploy the Account change that checks data-access support, then assess the deployed authorization path.",
  ],
]);

function gapLines(gap: View["roles"][number]["gaps"][number]): string[] {
  if (gap.statementSlot) {
    return [
      `${gap.statementSlot.label} · ${gap.requirementId} · Core line ${gap.coreLine}`,
      `  Core: ${gap.coreText}`,
      `  Why a statement is needed: ${gap.statementSlot.reason}`,
      ...(gap.requiredStatement === undefined ? [] : [`  Statement to sign: ${gap.requiredStatement}`]),
    ];
  }
  const who = gap.cause === "suite" ? "the suite" : "the target";
  const defaultAction =
    gap.cause === "suite"
      ? "A suite maintainer must add the missing case or observation; a target change alone cannot establish this duty."
      : "Supply the named input using README.md or REVIEW.md, then rerun the assessment.";
  return [
    `NOT VERIFIED · ${gap.requirementId} · Core line ${gap.coreLine} · ${gap.basis}`,
    `  Core: ${gap.coreText}`,
    ...gap.missingInputs.map((input) => `  Missing input (${who} must supply): ${input}`),
    ...(gap.requiredStatement === undefined ? [] : [`  Statement to sign: ${gap.requiredStatement}`]),
    `  Next step: ${gapActions.get(gap.basis) ?? defaultAction}`,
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

function roleLines(role: View["roles"][number]): string[] {
  const c = role.counts;
  return [
    "",
    `${role.role}: pass ${c.pass}, scoped pass ${c.scopedPass}, fail ${c.fail}, not applicable ${c.notApplicable}, not verified ${c.notVerified}, not tested ${c.notTested}, other party ${c.otherParty}, attested ${c.attested}`,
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
      `${duty.requirementId} · Core line ${duty.coreLine} · ${duty.outcome === "pass" ? "PASS (service part)" : duty.outcome}`,
      `  Assessed here: ${duty.assessedPart}`,
      `  Duty of ${duty.dataHolder}: ${duty.basis} (Core ${duty.coreLines.join(", ")})`,
      `  Deployment evidence: ${duty.declaration}`,
      ...duty.missingInputs.map((input) => `  Missing: ${input}`),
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
    `Record passes: ${view.scope.pass} whole, ${view.scope.scopedPass} scoped (service part)`,
    `Record fails: ${view.scope.requiredFail} required, ${view.scope.recommendedFail} recommended (SHOULD; a missed recommendation does not decide the verdict)`,
    ...(view.scope.scopedPass > 0
      ? [
          "PASS (service part) means the case observed the service's part of a shared duty. The row names the app's remaining duty.",
        ]
      : []),
    `${SAMPLED_PASS_NOTE} The Tested on list names the examples for each sampled pass.`,
    `${TESTING_LIMIT} (${TESTING_STANDARD}, ${TESTING_STANDARD_URL})`,
    `Scope: ${view.scope.inScope} in scope, ${view.scope.outOfScope} belong to unclaimed roles and are listed apart`,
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
