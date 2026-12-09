// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Renders a ConformanceReport as GitHub-flavored markdown for a human reader.
//
// The rendering rules exist to make a partial run impossible to mistake for a
// clean one. Coverage sits next to pass counts in the header, never below the
// fold. All five outcomes get distinct markers and a legend explaining that
// three of them are absence of evidence, not a pass. Failures are split by
// normative level because a failed MUST and a failed SHOULD are different
// claims. Not-verified requirements are listed by ID so a gap in the run is
// visible rather than implied by omission. This module holds no opinion on
// conformance status: it states what a `ConformanceReport` already recorded.

import type { Outcome, RequirementResult, RoleCoverage } from "./result.ts";
import { exitCodeFor } from "./result.ts";
import type { ReportView } from "./shareable.ts";
import {
  describeTestedExample,
  SAMPLED_PASS_NOTE,
  TESTING_LIMIT,
  TESTING_STANDARD,
  TESTING_STANDARD_URL,
} from "./tested-example.ts";

const OUTCOME_MARKER: Record<Outcome, string> = {
  advisory: "ADVISORY",
  pass: "PASS",
  fail: "FAIL",
  "not-applicable": "NOT APPLICABLE",
  "not-verified": "NOT VERIFIED",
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

function renderHeader(report: ReportView): string {
  const totalApplicable = report.coverage.reduce((sum, c) => sum + c.applicable, 0);
  const totalTested = report.coverage.reduce((sum, c) => sum + c.tested, 0);
  const totalPassed = report.coverage.reduce((sum, c) => sum + c.passed, 0);
  const totalFailed = report.coverage.reduce((sum, c) => sum + c.failed, 0);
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
    `Technical result: ${["every applicable MUST passed executable cases", "failed MUST finding", "incomplete evidence or target identity"][exitCodeFor(report)]}`,
    "",
    "## Coverage",
    "",
    `Coverage (tested/applicable): ${totalTested}/${totalApplicable} (${formatPercent(totalTested, totalApplicable)})`,
    `Passed/tested: ${totalPassed}/${totalTested}`,
    `Failed: ${totalFailed}`,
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
    "| `ADVISORY` | The target met every MUST the case checks, but did not follow a SHOULD-level recommendation. Not a conformance failure; see Advisories below. |",
    "| `FAIL` | The target demonstrated a violation. |",
    "| `NOT APPLICABLE` | The Core condition that triggers the duty is absent, shown by evidence such as a role manifest or verified metadata. A capability declaration alone never produces it. |",
    "| `NOT VERIFIED` | The duty could not be judged: an input is missing, a registered case did not run, the item has no case, or the clause has an open evidence slot. The detail names the input and who must supply it. |",
    "",
    `${TESTING_LIMIT} [${TESTING_STANDARD}](${TESTING_STANDARD_URL})`,
  ];
  return lines.join("\n");
}

function renderCoverageTable(coverage: readonly RoleCoverage[]): string {
  const lines = [
    "## Coverage by role",
    "",
    "| Role | Total | Applicable | Tested | Passed | Failed | Not applicable | Not verified |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const c of coverage) {
    lines.push(
      `| ${c.role} | ${c.total} | ${c.applicable} | ${c.tested} | ${c.passed} | ${c.failed} | ${c.notApplicable} | ${c.notVerified} |`
    );
  }
  return lines.join("\n");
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

function renderFailures(report: ReportView): string {
  const failed = report.requirements.filter((r) => r.outcome === "fail");
  const mustFailures = failed.filter((r) => r.requirement.level === "must");
  const shouldFailures = failed.filter((r) => r.requirement.level === "should");

  const lines = ["## Failures", ""];
  if (report.summary.failedMustClauses.length > 0) {
    lines.push(`Failed MUST clauses: ${report.summary.failedMustClauses.map((id) => `\`${id}\``).join(", ")}`, "");
  }

  if (failed.length === 0) {
    lines.push("No failed Section 9 requirements in this run.", "");
    return lines.join("\n");
  }

  lines.push("### Failed MUSTs", "");
  if (mustFailures.length === 0) {
    lines.push("None.", "");
  } else {
    for (const r of mustFailures) {
      lines.push(renderFailureEntry(r));
    }
  }

  lines.push("### Failed SHOULDs", "");
  if (shouldFailures.length === 0) {
    lines.push("None.", "");
  } else {
    for (const r of shouldFailures) {
      lines.push(renderFailureEntry(r));
    }
  }

  return lines.join("\n");
}

function renderAdvisoryEntry(result: RequirementResult): string {
  const lines = [`### ${result.requirement.id} (${result.requirement.specAnchor})`, ""];
  const advisoryCases = result.cases.filter((c) => c.outcome === "advisory");
  for (const c of advisoryCases) {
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

function renderAdvisories(requirements: readonly RequirementResult[]): string {
  const advisoryRequirements = requirements.filter((r) => r.cases.some((c) => c.outcome === "advisory"));

  const lines = [
    "## Advisories",
    "",
    "These cases record SHOULD-level observations. Other cases for the same " +
      "requirement may fail; those appear under Failures.",
    "",
  ];

  if (advisoryRequirements.length === 0) {
    lines.push("No advisory observations in this run.", "");
    return lines.join("\n");
  }

  for (const r of advisoryRequirements) {
    lines.push(renderAdvisoryEntry(r));
  }

  return lines.join("\n");
}

function renderNotVerified(requirements: readonly RequirementResult[]): string {
  const notVerified = requirements.filter((r) => r.outcome === "not-verified");
  const lines = [
    "## Not verified",
    "",
    "These requirements have missing case or clause evidence, or a missing input.",
    "",
  ];
  if (notVerified.length === 0) {
    lines.push("No requirements were marked not verified.");
    return lines.join("\n");
  }
  lines.push("| Requirement | Role | Level | Spec anchor |", "| --- | --- | --- | --- |");
  for (const r of notVerified) {
    lines.push(
      `| ${r.requirement.id} | ${r.requirement.role} | ${r.requirement.level} | ${r.requirement.specAnchor} |`
    );
  }
  return lines.join("\n");
}

function renderAllResults(requirements: readonly RequirementResult[]): string {
  const lines = [
    "## All requirements",
    "",
    "Case evidence summarizes the registered cases. The requirement outcome also includes this role’s mapped MUST clauses.",
    "",
    "| Requirement | Role | Level | Case evidence | Outcome | Spec anchor |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const r of requirements) {
    const outcome = OUTCOME_MARKER[r.outcome] + (r.reason ? ` — ${markdownText(r.reason)}` : "");
    lines.push(
      `| ${r.requirement.id} | ${r.requirement.role} | ${r.requirement.level} | ${OUTCOME_MARKER[r.caseOutcome]} | ${outcome} | ${r.requirement.specAnchor} |`
    );
  }
  return lines.join("\n");
}

/** List the clause inventory and the cases omitted from each numbered item's run. */
function renderClauseInventory(report: ReportView): string {
  const { requirements } = report;
  const inventoryFile = "conformance-normative-matrix.md";
  const lines = [
    "## Clause coverage",
    "",
    "Each item lists its mapped normative clauses, the evidence gaps for MUSTs with no cases, " +
      "and any registered cases missing from the run. See `requirements.json` for each clause’s result by role.",
    "",
    `Full inventory at this revision: \`docs/reference/${inventoryFile}\`.`,
    "",
  ];
  for (const r of requirements) {
    lines.push(`### ${r.requirement.id} (${OUTCOME_MARKER[r.outcome]})`, "");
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
      lines.push(`- \`${result.caseId}\` (${OUTCOME_MARKER[result.outcome]}) ${markdownText(result.assertion)}`);
      if (result.detail) {
        lines.push(`  - ${markdownText(result.detail)}`);
      }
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
        `| ${id} ${markdownText(title)} | ${markdownText(assertion.id)} | ${assertion.kind} | ${assertion.verdict} | ${findings} | ${markdownText(detail)} |`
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

export function renderMarkdown(report: ReportView): string {
  const sections = [
    renderHeader(report),
    renderDisclaimer(),
    renderLegend(),
    renderCoverageTable(report.coverage),
    renderFailures(report),
    renderCapabilityConsistency(report),
    renderAdvisories(report.requirements),
    renderNotVerified(report.requirements),
    renderAllResults(report.requirements),
    renderClauseInventory(report),
    renderSampledPasses(report),
    renderReviewEvidence(report),
    renderSection9Scenarios(report),
  ];
  return `${sections.filter(Boolean).join("\n\n")}\n`;
}
