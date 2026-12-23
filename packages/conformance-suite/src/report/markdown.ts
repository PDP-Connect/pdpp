// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Renders a ConformanceReport as GitHub-flavored markdown for a human reader.
//
// The rendering rules exist to make a partial run impossible to mistake for a
// clean one. Coverage sits next to pass counts in the header, never below the
// fold. Every verdict gets a distinct marker and a legend explaining that
// Inconclusive, Not run and Error are absence of evidence, not a pass, and that a
// Warning is a SHOULD departure that never blocks a claim. Requirements that decided
// nothing are listed by ID with the code that says who acts, so a gap in the run is
// visible rather than implied by omission. This module holds no opinion on
// conformance status: it states what a `ConformanceReport` already recorded.

import { recordHeadline } from "./record-headline.ts";
import type { CaseResult, RequirementResult, RoleCoverage } from "./result.ts";
import { exitCodeFor, testedCount } from "./result.ts";
import type { RollUp } from "./roll-up.ts";
import { isUndecidedRollUp } from "./roll-up.ts";
import type { ReportView } from "./shareable.ts";
import {
  describeTestedExample,
  SAMPLED_PASS_NOTE,
  TESTING_LIMIT,
  TESTING_STANDARD,
  TESTING_STANDARD_URL,
} from "./tested-example.ts";
import type { WorklistItem, WorklistOwner } from "./worklist.ts";
import { worklistForReport } from "./worklist.ts";

const OUTCOME_MARKER: Record<RollUp, string> = {
  pass: "PASS",
  warning: "WARNING",
  fail: "FAIL",
  inconclusive: "INCONCLUSIVE",
  "not-run": "NOT RUN",
  error: "ERROR",
  "not-applicable": "NOT APPLICABLE",
  uncovered: "UNCOVERED",
};

const DISCLAIMER =
  "This report records technical evidence for the named target and scope. " +
  "Status decisions follow the process in GOVERNANCE.md Section 5.";

const MARKDOWN = /[\\`*_[\]|!~]/gu;
// biome-ignore lint/suspicious/noControlCharactersInRegex: strip terminal and bidi controls from untrusted report text.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu;

function markdownText(value: string): string {
  return value
    .replace(CONTROL, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(MARKDOWN, "\\$&");
}

function formatPercent(numerator: number, denominator: number): string {
  if (denominator === 0) {
    return "n/a";
  }
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function renderHeader(report: ReportView, failedRecords: readonly string[] | undefined): string {
  const totalApplicable = report.coverage.reduce((sum, c) => sum + c.applicable, 0);
  const totalTested = report.coverage.reduce((sum, c) => sum + testedCount(c), 0);
  const totalPassed = report.coverage.reduce((sum, c) => sum + c.verdicts.pass + c.verdicts.warning, 0);
  const totalFailed = report.coverage.reduce((sum, c) => sum + c.verdicts.fail, 0);
  const roles = report.target.roles.join(", ");
  const identity = report.target.reviewIdentity;

  const lines = [
    `# Conformance report: ${markdownText(report.target.id)}`,
    "",
    `Suite: ${markdownText(report.suite.name)} v${markdownText(report.suite.version)} (SHA-256 ${report.suite.sha256})`,
    `Spec: ${markdownText(report.spec.document)} ${markdownText(report.spec.version)}, Section ${markdownText(report.spec.section)} (${markdownText(report.spec.path)})`,
    `Spec SHA-256: ${report.spec.sha256}`,
    `Clause inventory: spec revision v${report.specVersion} (the adopted draft)`,
    "disclosure" in report
      ? `Target ID, version and endpoint digests: ${report.target.id}, ${report.target.version}, ${report.target.baseUrl} (roles: ${roles})`
      : `Target: ${markdownText(report.target.id)} v${markdownText(report.target.version)} at ${markdownText(report.target.baseUrl)} (roles: ${roles})`,
    ...(identity
      ? [
          "Deployment and fixture pins are declared by the operator and not observed from the target.",
          `Operator-supplied deployment SHA-256: ${identity.deploymentSha256}`,
          `Operator-supplied adapter and fixture SHA-256: ${identity.adapterFixtureSha256}`,
        ]
      : ["Target deployment and adapter fixture identity: unpinned"]),
    `Run: started ${report.run.startedAt}, finished ${report.run.finishedAt}` +
      (report.run.timestampsFixed ? " (timestamps fixed)" : ""),
    "",
    failedRecords === undefined
      ? `Technical result: ${["every applicable MUST passed executable cases", "failed MUST finding", "incomplete evidence or target identity"][exitCodeFor(report)]}`
      : failedRecords.length > 0
        ? "Technical result: failed Core record finding"
        : "Technical result: no failed Core records; check the selected records for incomplete evidence.",
    "",
    ...(report.records ? [...recordHeadline(report.records, markdownText), ""] : []),
    failedRecords === undefined ? "## Coverage" : "## Legacy case coverage (diagnostic only)",
    "",
    `Coverage (tested/applicable): ${totalTested}/${totalApplicable} (${formatPercent(totalTested, totalApplicable)})`,
    `Passed/tested: ${totalPassed}/${totalTested}`,
    failedRecords === undefined ? `Failed: ${totalFailed}` : `Core records failed: ${failedRecords.length}`,
    "",
    "A pass count alone does not describe this run. Read coverage first: a " +
      "suite that tested a third of applicable requirements and passed all " +
      "of them is not equivalent to a complete run.",
    "",
    `Clause coverage at v${report.specVersion}: ` +
      `${report.clauseCoverage.mustWithCase}/${report.clauseCoverage.mustTotal} MUST-level clauses ` +
      `have at least one case (${formatPercent(report.clauseCoverage.mustWithCase, report.clauseCoverage.mustTotal)}), ` +
      `and ${report.clauseCoverage.mustClausesPassed} roll up to pass, ` +
      `out of ${report.clauseCoverage.total} clauses in force at this revision. ` +
      "The report names sampled passes and the cases that support them.",
    "",
    "Requirement coverage " +
      "counts Section 9 items, which are one-line summaries; clause coverage " +
      "counts the normative sentences behind them. The second is always the " +
      "harder number, and changing the spec revision changes its denominator.",
    "",
    `${report.clauseCoverage.mustWithSourceCheck} MUST-level clauses have a check in the separate Source declaration runner. ` +
      "This Core run did not execute those checks.",
  ];
  return lines.join("\n");
}

function renderDisclaimer(): string {
  return ["## Disclaimer", "", DISCLAIMER].join("\n");
}

function renderLegend(): string {
  const lines = [
    "## Legend",
    "",
    "| Marker | Meaning |",
    "| --- | --- |",
    `| \`PASS\` | ${SAMPLED_PASS_NOTE} A sampled pass names its examples under Tested on. |`,
    "| `WARNING` | The target met every MUST the case checks, but did not follow a SHOULD-level recommendation. Not a conformance failure and never blocks a claim; see Warnings below. |",
    "| `FAIL` | The target demonstrated a violation. |",
    "| `INCONCLUSIVE` | The case ran and could not decide. Run it again. |",
    "| `NOT RUN` | The case needs a control, an input or a fixture the run lacks, or another requirement's duty it depends on was violated. The reason code names which. |",
    "| `ERROR` | The case, the adapter or the suite broke before a verdict. The reason code says whose. |",
    "| `NOT APPLICABLE` | The Core condition that triggers the duty is absent, shown by evidence such as a role manifest or verified metadata. A capability declaration alone never produces it. |",
    "| `UNCOVERED` | No case in this suite release decides this item. It is a fact about the suite release, not a verdict on the target, and it is never a pass. |",
    "",
    `${TESTING_LIMIT} [${TESTING_STANDARD}](${TESTING_STANDARD_URL})`,
  ];
  return lines.join("\n");
}

function renderCoverageTable(coverage: readonly RoleCoverage[]): string {
  const lines = [
    "## Coverage by role",
    "",
    "| Role | Total | Applicable | Pass | Warning | Fail | Inconclusive | Not run | Error | Uncovered | Not applicable |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const { role, total, applicable, verdicts: v, uncovered, notApplicable } of coverage) {
    lines.push(
      `| ${role} | ${total} | ${applicable} | ${v.pass} | ${v.warning} | ${v.fail} | ${v.inconclusive} | ${v["not-run"]} | ${v.error} | ${uncovered} | ${notApplicable} |`
    );
  }
  return lines.join("\n");
}

/** The share of records the run decided, by verdict, as `assessment.json` states them. */
function renderRecords(report: ReportView): string {
  const { records } = report;
  if (!records) {
    return "";
  }
  const selected = records.flatMap((row) => (row.state === "selected" ? [row.verdict] : []));
  const count = (verdict: string) => selected.filter((value) => value === verdict).length;
  const states = (wanted: string) => records.filter((row) => row.state === wanted).length;
  const answered = records.filter(
    (row) => row.state === "selected" && row.verdict === "not-run" && row.reasons.some(({ code }) => code.startsWith("product-answered:"))
  ).length;
  return [
    "## Records",
    "",
    "The same result per Core record as `assessment.json`.",
    "",
    "| Selected | Pass | Warning | Fail | Inconclusive | Not run | Not run, product refused a setup step | Error | Not applicable | Uncovered |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    `| ${selected.length} | ${count("pass")} | ${count("warning")} | ${count("fail")} | ${count("inconclusive")} | ${count("not-run")} | ${answered} | ${count("error")} | ${states("not-applicable")} | ${states("uncovered")} |`,
  ].join("\n");
}

function renderFailureEntry(result: RequirementResult): string {
  const lines = [`### ${result.requirement.id} (${result.requirement.specAnchor})`, ""];
  const failedCases = result.cases.filter((c) => c.outcome === "fail");
  if (failedCases.length === 0) {
    lines.push("A mapped MUST clause for this role failed. See Failed MUST clauses above.");
  }
  for (const c of failedCases) {
    lines.push(`- Case \`${markdownText(c.caseId)}\``);
    lines.push(`  - Assertion: ${markdownText(c.assertion)}`);
    if (c.detail) {
      lines.push(`  - Detail: ${markdownText(c.detail)}`);
    }
    if (c.httpStatuses?.length) {
      lines.push(`  - Observed HTTP statuses: ${c.httpStatuses.join(", ")}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

function renderFailures(report: ReportView, failedRecords: readonly string[] | undefined): string {
  if (failedRecords !== undefined) {
    const summary = failedRecords.length
      ? `Failed Core records: ${failedRecords.map((id) => `\`${markdownText(id)}\``).join(", ")}`
      : "No selected Core record failed in this run. This is not a complete-pass claim.";
    // The statuses a failed case observed stay visible. They explain the failed records; they never add one.
    const observed = report.requirements.flatMap((r) =>
      r.cases.filter((c) => c.outcome === "fail" && c.httpStatuses?.length)
    );
    const lines = ["## Failures", "", summary, ""];
    if (observed.length > 0) {
      lines.push("### Statuses observed by failed cases (diagnostic only; not Core record verdicts)", "");
      for (const c of observed) {
        lines.push(`- Case \`${markdownText(c.caseId)}\``, `  - Observed HTTP statuses: ${c.httpStatuses?.join(", ")}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }
  const failed = report.requirements.filter((r) => r.outcome === "fail");

  const lines = ["## Failures", ""];
  if (report.summary.failedMustClauses.length > 0) {
    lines.push(`Failed MUST clauses: ${report.summary.failedMustClauses.map((id) => `\`${id}\``).join(", ")}`, "");
  }

  if (failed.length === 0) {
    lines.push("No failed Section 9 requirements in this run.", "");
    return lines.join("\n");
  }

  lines.push("### Failed MUSTs", "");
  for (const r of failed) {
    lines.push(renderFailureEntry(r));
  }
  return lines.join("\n");
}

function renderWarningEntry(result: RequirementResult): string {
  const lines = [`### ${result.requirement.id} (${result.requirement.specAnchor})`, ""];
  const warningCases = result.cases.filter((c) => c.outcome === "warning");
  for (const c of warningCases) {
    lines.push(`- Case \`${markdownText(c.caseId)}\``);
    lines.push(`  - Assertion: ${markdownText(c.assertion)}`);
    if (c.detail) {
      lines.push(`  - Detail: ${markdownText(c.detail)}`);
    }
    if (c.httpStatuses?.length) {
      lines.push(`  - Observed HTTP statuses: ${c.httpStatuses.join(", ")}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

function renderWarnings(requirements: readonly RequirementResult[], assessed: boolean): string {
  const warned = requirements.filter((r) => r.outcome === "warning" || r.cases.some((c) => c.outcome === "warning"));

  const lines = [
    assessed ? "## Legacy case warnings (diagnostic only)" : "## Warnings",
    "",
    "These cases record SHOULD-level departures. A Warning never blocks a claim. Other cases for the same " +
      "requirement may fail; those appear under Failures.",
    "",
  ];

  if (warned.length === 0) {
    lines.push("No warnings in this run.", "");
    return lines.join("\n");
  }

  for (const r of warned) {
    lines.push(renderWarningEntry(r));
  }

  return lines.join("\n");
}

/** The requirements no case could decide: still undecided, or with no case in this suite release. */
function renderUndecided(requirements: readonly RequirementResult[], assessed: boolean): string {
  const undecided = requirements.filter((r) => isUndecidedRollUp(r.outcome));
  const lines = [
    assessed ? "## Legacy case gaps (diagnostic only)" : "## Not decided",
    "",
    "These requirements are Inconclusive, Not run, Error or Uncovered. Each reason code says who acts.",
    "",
  ];
  if (undecided.length === 0) {
    lines.push("Every requirement was decided.");
    return lines.join("\n");
  }
  lines.push(
    "| Requirement | Role | Level | Verdict | Reason | Spec anchor |",
    "| --- | --- | --- | --- | --- | --- |"
  );
  for (const r of undecided) {
    const codes = r.reasons.map(({ code }) => `\`${markdownText(code)}\``).join(", ") || "—";
    lines.push(
      `| ${r.requirement.id} | ${r.requirement.role} | ${r.requirement.level} | ${OUTCOME_MARKER[r.outcome]} | ${codes} | ${r.requirement.specAnchor} |`
    );
  }
  return lines.join("\n");
}

function renderAllResults(requirements: readonly RequirementResult[], assessed: boolean): string {
  const lines = [
    assessed ? "## Legacy Section 9 diagnostics (not Core record verdicts)" : "## All requirements",
    "",
    assessed
      ? "These historical case and clause rollups are diagnostic only. The Full record ledger is the source for verdicts."
      : "Case evidence summarizes the registered cases. The requirement outcome also includes this role’s mapped MUST clauses.",
    "",
    "| Requirement | Role | Level | Case evidence | Outcome | Spec anchor |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const r of requirements) {
    const [first] = r.reasons;
    const outcome = OUTCOME_MARKER[r.outcome] + (first ? ` — \`${markdownText(first.code)}\`` : "");
    lines.push(
      `| ${r.requirement.id} | ${r.requirement.role} | ${r.requirement.level} | ${OUTCOME_MARKER[r.caseOutcome]} | ${outcome} | ${r.requirement.specAnchor} |`
    );
  }
  return lines.join("\n");
}

/** One case of a clause outside Section 9: its outcome, then the reason it gives and any detail. */
function clauseCaseLines(result: CaseResult): readonly string[] {
  return [
    `- \`${result.caseId}\` (${OUTCOME_MARKER[result.outcome]}) ${markdownText(result.assertion)}`,
    ...(result.reason ? [`  - ${markdownText(result.reason.text)} (\`${markdownText(result.reason.code)}\`)`] : []),
    ...(result.detail ? [`  - ${markdownText(result.detail)}`] : []),
  ];
}

/** List the clause inventory and the cases omitted from each numbered item's run. */
function renderClauseInventory(report: ReportView, assessed: boolean): string {
  const { requirements } = report;
  const inventoryFile = "conformance-normative-matrix.md";
  const lines = [
    assessed ? "## Legacy clause inventory (diagnostic only)" : "## Clause coverage",
    "",
    "Each item lists its mapped normative clauses, the evidence gaps for MUSTs with no cases, " +
      "and any registered cases missing from the run. See `requirements.json` for each clause’s result by role.",
    "",
    `Full inventory at this revision: \`docs/reference/${inventoryFile}\`.`,
    "",
  ];
  for (const r of requirements) {
    lines.push(assessed ? `### ${r.requirement.id}` : `### ${r.requirement.id} (${OUTCOME_MARKER[r.outcome]})`, "");
    if (r.missingCaseIds.length > 0) {
      lines.push(`Missing cases: ${r.missingCaseIds.map((id) => `\`${markdownText(id)}\``).join(", ")}`, "");
    }
    if (r.clauseIds.length === 0) {
      lines.push("No clause in sections 4-8 or 10 maps to this item.", "");
      continue;
    }
    lines.push(`Clauses: ${r.clauseIds.map((id) => `\`${id}\``).join(", ")}`, "");
    if (r.uncoveredMustClauses.length === 0) {
      lines.push("Every MUST-level clause under this item has at least one case.", "");
      continue;
    }
    lines.push("Uncovered MUST clauses:", "");
    for (const clause of r.uncoveredMustClauses) {
      lines.push(`- \`${clause.clauseId}\`: ${clause.gapNote}`);
    }
    lines.push("");
  }
  if (report.clauseCases.length > 0) {
    lines.push("### Cases for clauses outside Section 9", "");
    for (const result of report.clauseCases) {
      lines.push(...clauseCaseLines(result));
    }
    lines.push("");
  }
  if (report.unmappedMustClauses.length > 0) {
    lines.push(
      "### Uncovered MUST clauses under no Section 9 item",
      "",
      `${report.unmappedMustClauses.length} MUST-level clauses have no case AND ` +
        "summarize to no Section 9 item, so no heading above lists them. They are " +
        "counted in the clause numbers at the top of this report, so without this " +
        "list the denominator would move for reasons the reader cannot look up. " +
        "These clauses are gaps in Section 9's conformance list.",
      ""
    );
    for (const clause of report.unmappedMustClauses) {
      lines.push(`- \`${clause.clauseId}\`: ${clause.gapNote}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function renderReviewEvidence(report: ReportView): string {
  const lines = [
    "## Review evidence",
    "",
    "These packets record human findings for the specified role and deployment. The governance review uses these findings.",
    "",
    "| Clause or procedure | Role | Finding | Claim | Artifact SHA-256 | Reviewed by | Date |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  if (report.reviewEvidence.length === 0) {
    lines.push("| — | — | — | No review evidence attached. | — | — | — |");
  }
  for (const packet of report.reviewEvidence) {
    if ("artifactSha256" in packet) {
      const hashes = packet.artifactSha256.map((hash) => markdownText(hash)).join(", ");
      lines.push(
        `| ${markdownText(packet.clauseId ?? packet.procedureId ?? "")} | ${markdownText(packet.role)} | ${packet.outcome.toUpperCase()} | — | ${hashes} | — | — |`
      );
    } else {
      const files = packet.evidenceFiles.map(
        (file) => `${markdownText(file.path)} ${markdownText(file.sha256)} (${markdownText(file.description)})`
      );
      lines.push(
        `| ${markdownText(packet.clauseId ?? packet.procedureId ?? "")} | ${markdownText(packet.role)} | ${packet.outcome.toUpperCase()} | ${markdownText(packet.claim)} | ${files.join(", ")} | ${markdownText(packet.reviewedBy)} | ${markdownText(packet.reviewedOn)} |`
      );
    }
  }
  lines.push(
    "",
    "### MUST clause evidence by role",
    "",
    "| Role | Passed cases | Passed review | Inapplicable | Pending evidence | Failed |",
    "| --- | --- | --- | --- | --- | --- |"
  );
  for (const counts of report.evidenceReadiness) {
    lines.push(
      `| ${counts.role} | ${counts.tested} | ${counts.reviewed} | ${counts.notApplicable} | ${counts.pending} | ${counts.failed} |`
    );
  }
  lines.push(
    "",
    "### Governance review readiness",
    "",
    `Overall: **${report.governanceReview.status}**. Status decisions follow GOVERNANCE.md Section 5.`,
    "",
    "| Role | Readiness | Missing registered cases | Reviewed numbered MUSTs | Pending numbered MUSTs | Pending scenario assertions | Failed scenario assertions |",
    "| --- | --- | --- | --- | --- | --- | --- |"
  );
  for (const row of report.governanceReview.byRole) {
    lines.push(
      `| ${row.role} | ${row.status} | ${row.missingRegisteredCases ?? "inventory unknown"} | ${row.reviewedNumberedMusts?.join(", ") || "—"} | ${row.pendingNumberedMusts.join(", ") || "—"} | ${row.pendingAssertions} | ${row.failedAssertions} |`
    );
  }
  return lines.join("\n");
}

/**
 * Render a ConformanceReport as GitHub-flavored markdown.
 *
 * Pure function: no file I/O, no console output. Section order is deliberate —
 * coverage and the disclaimer appear before anything that could read as good
 * news, so a reader cannot reach a pass count without first seeing how much of
 * the catalogue it covers.
 */
function renderSection9Scenarios(report: ReportView): string {
  const lines = [
    "## Held-data and independent-recipient scenarios",
    "",
    "| Core case | Assertion | Observation | Executable verdict | Evidence by role | Evidence or procedure |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const { id, title, assertions } of report.section9Scenarios) {
    for (const assertion of assertions) {
      const deployment = assertion.observation?.deployment;
      const evidence = deployment
        ? [
            `Adapter ${deployment.adapterId}`,
            `operations ${deployment.operationSurfaces.join(", ")}`,
            `storage ${deployment.storageSurfaces.join(", ")}`,
            `failure domains ${deployment.failureDomains.join(", ")}`,
            ...(deployment.unverified?.map((gap) => `unverified ${gap}`) ?? []),
          ]
        : [];
      const findings = assertion.evidenceByRole.map(({ role, outcome }) => `${role}: ${outcome}`).join(", ");
      const detail = [
        assertion.detail,
        ...assertion.reasons.map(({ code, text }) => `${text} (${code})`),
        assertion.observation?.provenanceNote,
        assertion.observation?.configurationDigest &&
          `Build/configuration digest: ${assertion.observation.configurationDigest}`,
        assertion.applicableWhen && `Applies when: ${assertion.applicableWhen}`,
        assertion.sourcedAbsence &&
          `Empty processing inventory (source ${"source" in assertion.sourcedAbsence ? assertion.sourcedAbsence.source : `sha256:${assertion.sourcedAbsence.sourceSha256}`})`,
        ...evidence,
      ]
        .filter(Boolean)
        .join(". ");
      lines.push(
        `| ${id} ${markdownText(title)} | ${markdownText(assertion.id)} | ${assertion.kind} | ${OUTCOME_MARKER[assertion.verdict]} | ${findings} | ${markdownText(detail)} |`
      );
    }
  }
  return lines.join("\n");
}

function renderSampledPasses(report: ReportView): string {
  const passes = report.sampledPasses ?? [];
  if (passes.length === 0) {
    return "";
  }
  return [
    "## Sampled passes",
    "",
    ...passes.flatMap(({ clauseId, role, sampleNote, testedOn }) => [
      `### ${clauseId} (${role}) · PASS`,
      "",
      sampleNote,
      "",
      "Tested on",
      "",
      ...testedOn.map((example) => `- ${markdownText(describeTestedExample(example))}`),
      "",
    ]),
  ].join("\n");
}

function renderCapabilityConsistency(report: ReportView): string {
  const check = report.capabilityConsistency;
  if (!check) {
    return "";
  }
  return [
    "## Capability answers",
    "",
    `**${check.outcome.toUpperCase()}** · This check compares your answers with observations. It does not certify a feature or count towards Core coverage.`,
    "",
    ...check.findings.map((finding) => {
      const explanation = "reason" in finding ? finding.reason.text : finding.observation;
      return `- ${finding.item}: ${finding.outcome.toUpperCase()} · ${markdownText(explanation)}`;
    }),
  ].join("\n");
}

const WORKLIST_ACTION: Readonly<Record<WorklistItem["action"], string>> = {
  "fix-fail": "Fix failed requirement",
  capability: "Check capability answer",
  "supply-control": "Provide the setup control",
  "supply-input": "Provide the input",
  "supply-fixture": "Set up the fixture",
  "judge-screen": "Review the screen",
  "statement-list": "Provide the statement material",
  rerun: "Run these checks again",
  "product-answer": "Resolve the product's answer",
  "fix-adapter": "Fix the adapter",
  "fix-suite": "Report a suite problem",
  "resolve-blocker": "Resolve the blocking requirement",
  "inspect-record": "Check what this record still needs",
  warning: "Review this warning",
};

/** For a failed record, the cases whose private request and answer a pack keeps. Absent outside an evidence pack. */
export interface MarkdownOptions {
  readonly privateExchanges?: ReadonlyMap<string, readonly string[]>;
}

function worklistRecordLine(row: WorklistItem["records"][number]): string {
  const id = markdownText(row.id);
  const label = row.requirement ? `[${id}](${row.requirement.href})` : id;
  const text = row.requirement ? ` ${markdownText(row.requirement.text)}` : "";
  const codes = row.reasonCodes.length ? ` (${row.reasonCodes.map(markdownText).join(", ")})` : "";
  return `  - ${label}: ${OUTCOME_MARKER[row.verdict]}${codes}.${text}`;
}

/** What a Fail item says about the cases behind it. */
function failureLines(item: WorklistItem, options: MarkdownOptions): string[] {
  const lines: string[] = [];
  if (!item.observed?.length) {
    lines.push("  - No request or response metadata is available in the public report for this finding.");
  }
  for (const { caseId, httpStatuses } of item.observed ?? []) {
    const observed = httpStatuses.length
      ? `observed HTTP status ${httpStatuses.join(", ")}`
      : "no published HTTP status";
    lines.push(`  - Case ${markdownText(caseId)}: ${observed}. Request and response content is not included.`);
  }
  for (const row of item.records) {
    for (const key of options.privateExchanges?.get(row.id) ?? []) {
      lines.push(`  - Private request and answer: private/exchanges.json, key \`${key}\`. Keep it with you.`);
    }
  }
  return lines;
}

function worklistItem(item: WorklistItem, options: MarkdownOptions = {}): string {
  const qualifier = item.action === "rerun" ? "" : `: ${markdownText(item.key)}`;
  const lines = [
    `- **${WORKLIST_ACTION[item.action]}${qualifier}.**`,
    `  - Owner: ${item.owner}. Records touched: ${item.touches}. Records decided by this item alone: ${item.decides}.`,
  ];
  for (const finding of item.capabilityFindings ?? []) {
    lines.push(
      `  - Worksheet check: ${OUTCOME_MARKER[finding.outcome]}${finding.reasonCode ? ` (${markdownText(finding.reasonCode)})` : ""}.`
    );
  }
  lines.push(...item.records.map(worklistRecordLine));
  if (item.action === "fix-fail") {
    lines.push(...failureLines(item, options));
  }
  return lines.join("\n");
}

const OWNER_ORDER: readonly WorklistOwner[] = ["product", "adapter", "suite", "programme"];
const OWNER_HEADING: Readonly<Record<WorklistOwner, string>> = {
  product: "Product",
  adapter: "Adapter",
  suite: "Suite",
  programme: "Programme",
};

function renderWorklist(report: ReportView, options: MarkdownOptions): string {
  const list = worklistForReport(report);
  if (!list) {
    return "";
  }
  const ownerSections = OWNER_ORDER.flatMap((owner) => {
    const items = list.actions.filter((item) => item.owner === owner);
    return items.length
      ? ["", `### ${OWNER_HEADING[owner]}`, "", ...items.map((item) => worklistItem(item, options))]
      : [];
  });
  return [
    "## Worklist",
    "",
    "Items are grouped by owner, in this order: product, adapter, suite, programme. In each group, the item that would decide the most records by itself comes first. Records touched counts the records an item lists. Records decided by this item alone counts those whose only remaining blocker is that item. A record can appear under more than one item. The full record ledger keeps all results and reasons, and a record can still need more work after its first blocker is cleared.",
    ...(list.actions.length ? ownerSections : ["", "No blocking actions in the assessed records."]),
    ...(list.warnings.length
      ? ["", "### Warnings (non-blocking)", "", ...list.warnings.map((item) => worklistItem(item, options))]
      : []),
  ].join("\n");
}

function renderRecordLedger(report: ReportView): string {
  if (!report.records) {
    return "";
  }
  const lines = [
    "### Full record ledger",
    "",
    "| Core record | Verdict or state | Reason or basis | Evidence mode |",
    "| --- | --- | --- | --- |",
  ];
  for (const row of report.records) {
    const id = markdownText(row.id);
    if (row.state === "selected") {
      const reasons = row.reasons.map(({ code }) => markdownText(code)).join(", ") || "—";
      lines.push(`| ${id} | ${OUTCOME_MARKER[row.verdict]} | ${reasons} | ${markdownText(row.evidenceMode)} |`);
    } else if (row.state === "not-applicable") {
      lines.push(`| ${id} | NOT APPLICABLE | ${markdownText(row.basis.code)} | — |`);
    } else {
      lines.push(`| ${id} | UNCOVERED | ${markdownText(row.why)} | — |`);
    }
  }
  return lines.join("\n");
}

export function renderMarkdown(report: ReportView, options: MarkdownOptions = {}): string {
  // An assessed run has exactly one source for a Core record's verdict. The old
  // case and Section 9 rollups still help diagnose evidence, but cannot add a Fail.
  const failedRecords = report.records?.flatMap((row) =>
    row.state === "selected" && row.verdict === "fail" ? [row.id] : []
  );
  const assessed = failedRecords !== undefined;
  const sections = [
    renderWorklist(report, options),
    renderHeader(report, failedRecords),
    renderDisclaimer(),
    renderLegend(),
    renderCoverageTable(report.coverage),
    renderRecords(report),
    renderRecordLedger(report),
    renderFailures(report, failedRecords),
    renderCapabilityConsistency(report),
    renderWarnings(report.requirements, assessed),
    renderUndecided(report.requirements, assessed),
    renderAllResults(report.requirements, assessed),
    renderClauseInventory(report, assessed),
    renderSampledPasses(report),
    renderReviewEvidence(report),
    renderSection9Scenarios(report),
  ];
  return `${sections.filter(Boolean).join("\n\n")}\n`;
}
