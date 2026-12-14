// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Renders docs/reference/conformance-normative-matrix.md from matrix.ts.
//
// The markdown is a GENERATED VIEW, never an independent source. It is checked
// in so a reader can see the inventory without running anything, and a self-test
// (test/matrix-markdown.test.ts) fails when the checked-in file drifts from the
// data — otherwise the published table would slowly stop describing the matrix
// the suite actually uses.
//
// Run: pnpm --filter @pdpp/conformance-suite matrix:md

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profilePublisherCheckId } from "../src/profile-publisher.ts";
import { caseRole, readSpecText } from "../src/report/requirements.ts";
import { TESTING_LIMIT, TESTING_STANDARD, TESTING_STANDARD_URL } from "../src/report/tested-example.ts";
import { CORE_ROLES, REQUIREMENTS, SPEC_SOURCE } from "../src/requirements/catalog.ts";
import {
  EVIDENCE_DECISIONS,
  EVIDENCE_PROCEDURES,
  evidenceGapNote,
  evidenceProcedureFor,
  validateEvidenceProcedures,
} from "../src/requirements/evidence-plans.ts";
import type { ClauseEntry, ClauseRole } from "../src/requirements/matrix.ts";
import {
  CLAUSE_MATRIX,
  clauseSection,
  clausesForRequirement,
  clausesWithoutRequirement,
} from "../src/requirements/matrix.ts";
import { makeSpecLocator } from "../src/requirements/spec-scan.ts";
import { sourceDeclarationCheckId } from "../src/source/declaration-evidence.ts";

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = join(PACKAGE_ROOT, "..", "..");

/** Path to the generated normative inventory. */
export function matrixMarkdownPath(): string {
  return join(REPO_ROOT, "docs", "reference", "conformance-normative-matrix.md");
}

export const MATRIX_MARKDOWN_PATH = matrixMarkdownPath();

/** Escapes the one character that would break out of a markdown table cell. */
function cell(text: string): string {
  return text.replace(/\|/gu, "\\|");
}

const locateInSpec = makeSpecLocator(readSpecText());

/** The spec-core.md line a clause starts on; throws when the matrix and the spec have drifted. */
function specLineOf(clause: ClauseEntry): number {
  const line = locateInSpec(clause.text, clauseSection(clause.clauseId), clause.specAnchor);
  if (line === undefined) {
    throw new Error(`Clause ${clause.clauseId} text is not found in spec-core.md.`);
  }
  return line;
}

function clauseRow(clause: ClauseEntry): string {
  const sourceCheck = clause.role.includes("source-declaration")
    ? sourceDeclarationCheckId(clause.clauseId)
    : undefined;
  const profileCheck = clause.role.includes("profile-publisher") ? profilePublisherCheckId(clause.clauseId) : undefined;
  const cases =
    [
      ...(clause.statementSlotIds ?? []).map((id) => `Signed statement slot (not a pass): \`${id}\``),
      ...clause.caseIds.map((id) => `\`${id}\``),
      ...(clause.publisherCheckIds ?? []).map((id) => `Publisher artifact: \`--check-classification\` → \`${id}\``),
      ...(sourceCheck ? [`Source: \`${sourceCheck}\``] : []),
      ...(profileCheck ? [`Profile publisher: \`${profileCheck}\``] : []),
    ].join("<br>") || "—";
  const gap = evidenceGapNote(clause);
  const procedure = evidenceProcedureFor(clause);
  const evidence = procedure && unresolvedRoles(clause).length > 0 ? `[${procedure.id}](#${procedure.id})` : "—";
  const limits = [
    ...Object.entries(clause.partial ?? {}).map(([role, { scope, reason }]) => cell(`${role} · ${scope}. ${reason}`)),
    ...(gap ? [cell(gap)] : []),
  ].join("<br>");
  return `| \`${clause.clauseId}\` | ${specLineOf(clause)} | ${clause.level.toUpperCase()} | ${clause.observable} | ${cases} | ${limits || "—"} | ${evidence} |`;
}

function clauseTable(clauses: readonly ClauseEntry[]): readonly string[] {
  return [
    "| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...clauses.map(clauseRow),
  ];
}

function unresolvedRoles(clause: ClauseEntry): readonly ClauseRole[] {
  return clause.role.filter(
    (role) =>
      clause.partial?.[role] ||
      clause.observable === "review-only" ||
      !clause.caseIds.some((id) => caseRole(id) === role)
  );
}

function renderEvidenceProcedures(clauses: readonly ClauseEntry[]): readonly string[] {
  const byProcedure = new Map<string, ClauseEntry[]>();
  for (const clause of clauses) {
    const procedure = evidenceProcedureFor(clause);
    if (procedure && unresolvedRoles(clause).length > 0) {
      const assigned = byProcedure.get(procedure.id) ?? [];
      assigned.push(clause);
      byProcedure.set(procedure.id, assigned);
    }
  }
  const lines = [
    "## Evidence procedures",
    "",
    "Run the procedure for each listed clause and claimed role against a disposable deployment with",
    "synthetic data. Bind the capture to the deployed revision, locked Core digest and any named companion",
    "profile revision. The linked clause is the expected behavior. Record the result per clause and actor.",
    "Source declarations, profile and registry publications, conformance reports and collection runtimes have",
    "their own evidence scopes. Core deployment verdicts are scoped to the AS, RS and client roles.",
    "An executable coverage procedure identifies a missing assertion or fixture. A review finding has its",
    "own evidence record and leaves the automated result unchanged.",
    "",
    `- **Pass.** ${EVIDENCE_DECISIONS.pass}`,
    `- **Fail.** ${EVIDENCE_DECISIONS.fail}`,
    `- **Incomplete.** ${EVIDENCE_DECISIONS.incomplete}`,
    `- **Not applicable.** ${EVIDENCE_DECISIONS.notApplicable}`,
    "",
    `${TESTING_LIMIT} [${TESTING_STANDARD}](${TESTING_STANDARD_URL})`,
    "",
  ];
  for (const procedure of EVIDENCE_PROCEDURES) {
    const assigned = byProcedure.get(procedure.id);
    if (!assigned) {
      continue;
    }
    const clauseLinks = assigned.map((entry) => {
      const condition = entry.applicability === "always" ? "" : ` (${entry.applicability})`;
      return `[\`${entry.clauseId}\` (line ${specLineOf(entry)})](../../${SPEC_SOURCE.path}${entry.specAnchor}) — ${unresolvedRoles(entry).join(", ")}${condition}`;
    });
    lines.push(
      `### ${procedure.id}`,
      "",
      `**Method.** ${procedure.method}. **Profile scope.** ${procedure.profileScope ?? "Core 0.1"}.`,
      "",
      `**Setup.** ${procedure.setup}`,
      "",
      `**Controls.** ${procedure.controls}`,
      "",
      `**Observe.** ${procedure.observe}`,
      "",
      ...(procedure.review ? [`**Review.** ${procedure.review}`, ""] : []),
      `**Applicability evidence.** ${procedure.applicabilityEvidence}`,
      "",
      ...clauseLinks.map((link) => `- ${link}`),
      ""
    );
  }
  return lines;
}

function countsByKey<T extends string>(
  clauses: readonly ClauseEntry[],
  keyOf: (clause: ClauseEntry) => readonly T[] | T
): ReadonlyMap<T, number> {
  const counts = new Map<T, number>();
  for (const clause of clauses) {
    const value = keyOf(clause);
    for (const key of Array.isArray(value) ? value : [value as T]) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function renderTotals(clauses: readonly ClauseEntry[]): readonly string[] {
  const musts = clauses.filter((c) => c.level === "must");
  const coveredMusts = musts.filter((c) => c.caseIds.length > 0);
  const uncoveredMusts = musts.filter((c) => c.caseIds.length === 0);
  const sourceChecks = uncoveredMusts.filter(
    (clause) => clause.role.includes("source-declaration") && sourceDeclarationCheckId(clause.clauseId)
  );
  const publisherChecks = uncoveredMusts.filter(({ clauseId }) => ["9.4-1", "9.5-1"].includes(clauseId));
  const profileChecks = uncoveredMusts.filter(
    (clause) => clause.role.includes("profile-publisher") && profilePublisherCheckId(clause.clauseId)
  );
  const externalChecks = new Set([...sourceChecks, ...publisherChecks, ...profileChecks]);
  const withoutCheck = uncoveredMusts.filter((clause) => !externalChecks.has(clause));
  const procedures = countsByKey(withoutCheck, (clause) => evidenceProcedureFor(clause)?.method ?? "missing");
  const byLevel = countsByKey(clauses, (c) => c.level);
  const byRole = countsByKey(clauses, (c) => c.role);
  const byObservable = countsByKey(clauses, (c) => c.observable);

  return [
    "## Totals",
    "",
    `Clauses enumerated: **${clauses.length}**.`,
    "",
    "| MUST clauses | Count |",
    "| --- | --- |",
    `| Total | **${musts.length}** |`,
    `| With an AS, RS or client case | **${coveredMusts.length}** |`,
    `| With a separate Source declaration check | **${sourceChecks.length}** |`,
    `| With a separate report publisher check | **${publisherChecks.length}** |`,
    `| With a separate profile publisher check | **${profileChecks.length}** |`,
    ...[...procedures].map(([method, count]) => `| Without a case · ${method} | **${count}** |`),
    "",
    `These counts partition the MUST inventory. Of the clauses with deployment cases, **${coveredMusts.filter((clause) => clause.partial).length}** have explicit limits on what those cases establish. Source and publisher checks produce separate receipts. Each implementation result also depends on its role, scope, observed behavior and applicable review.`,
    "",
    "### What each role can demonstrate",
    "",
    "These are plan counts before a target runs. Each row includes conditional clauses. Sample scope can pass on the recorded examples. Distinct coverage and maker statements require further evidence. Each case supplies evidence for its own role.",
    "",
    "| Core role | MUST clauses | Fully mapped to cases | Partly mapped to cases | No case for this role |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...CORE_ROLES.map((role) => {
      const required = musts.filter((clause) => clause.role.includes(role));
      const mapped = required.filter((clause) => clause.caseIds.some((id) => caseRole(id) === role));
      const partial = mapped.filter((clause) => clause.partial?.[role]).length;
      return `| ${role} | ${required.length} | ${mapped.length - partial} | ${partial} | ${required.length - mapped.length} |`;
    }),
    "",
    "| Level | Clauses |",
    "| --- | --- |",
    ...[...byLevel].map(([level, count]) => `| ${level.toUpperCase()} | ${count} |`),
    "",
    "| Role | Clauses |",
    "| --- | --- |",
    ...[...byRole].map(([role, count]) => `| ${role} | ${count} |`),
    "",
    "A clause binding two roles is counted under each, so the role column sums",
    "above the clause total.",
    "",
    "| Observable | Clauses |",
    "| --- | --- |",
    ...[...byObservable].map(([observable, count]) => `| ${observable} | ${count} |`),
  ];
}

function renderRequirementSections(): readonly string[] {
  const lines = [
    "## Clauses by Section 9 item",
    "",
    "One table per numbered item, in catalogue order. An item's clauses are the",
    "normative text it summarizes — read them, not the item's one-line statement,",
    "to know what a result about that item does and does not establish.",
    "",
  ];
  for (const requirement of REQUIREMENTS) {
    const clauses = clausesForRequirement(requirement.id);
    lines.push(
      `### ${requirement.id} (${requirement.role}, ${requirement.level.toUpperCase()})`,
      "",
      requirement.statement,
      ""
    );
    if (clauses.length === 0) {
      lines.push("No clause in sections 4-8 or 10 maps to this item.", "");
      continue;
    }
    lines.push(...clauseTable(clauses), "");
  }
  return lines;
}

function renderUnmapped(): readonly string[] {
  const orphans = clausesWithoutRequirement();
  const lines = [
    "## Clauses no Section 9 item covers",
    "",
    "These are normative clauses with nowhere to roll up. Most bind the author of",
    "a SourceDeclaration, and Section 9 numbers conformance items for three roles",
    "— authorization server, resource server, client — with no list for that",
    "author. They are recorded here rather than dropped, because a clause that no",
    "conformance item names is invisible to every coverage number the suite",
    "reports.",
    "",
  ];
  if (orphans.length === 0) {
    lines.push("None.", "");
    return lines;
  }
  lines.push(...clauseTable(orphans), "");
  return lines;
}

/** The preamble states the scope of this generated inventory. */
function renderRevisionNote(): readonly string[] {
  return [
    "This file is the **v0.1** inventory: the adopted normative draft at",
    "`spec-core.md`.",
    "",
    "Every normative clause in Core sections 2, 3, 4, 5, 6, 7, 8, 10 and 12 and",
    "Appendix A, mapped to the",
  ];
}

export function renderMatrixMarkdown(): string {
  const clauses = CLAUSE_MATRIX;
  validateEvidenceProcedures(clauses);
  const sections = [
    [
      "# PDPP Core normative matrix (v0.1)",
      "",
      "GENERATED FILE — do not edit by hand. Source:",
      "`packages/conformance-suite/src/requirements/matrix.ts` and its evidence procedure inventory. Regenerate with",
      "`pnpm --filter @pdpp/conformance-suite matrix:md`;",
      "`test/matrix-markdown.test.ts` fails when this file and the data disagree.",
      "",
      ...renderRevisionNote(),
      "Section 9 conformance items that summarize it and to the suite cases that",
      "exercise it. Section 9 is the index here, not the authority: its 123 numbered",
      "items are one-line precis of the clauses below.",
      "",
      "`Observable` identifies the evidence surface. `black-box-http` uses wire outcomes,",
      "`client-capture` uses the fixture's record of actual client behavior, and",
      "`adapter-observed` needs an independently captured deployment surface, such as a",
      "rendered review, a storage readback or an event trace. `artifact-static` checks a",
      "generated artifact, and `declaration-static` checks a source declaration.",
      "`review-only` requires judgment on the clause as a whole. A mixed-evidence procedure",
      "also names the runtime observations and the specific question the review must settle.",
      "",
      "## Obligations from referenced standards",
      "",
      "This matrix enumerates clauses of **spec-core.md only**. Every row carries a",
      "`clauseId` of the form `<section>.<subsection>-<n>`, and a `specAnchor` that a self-test",
      "verifies against the corresponding heading in `spec-core.md`. A row that is not in Core cannot be",
      "added without inventing an identifier Core does not define — which would make",
      "the matrix a worse record of what Core says, not a better one.",
      "",
      "Core also incorporates external standards. A case that exercises a referenced",
      "standard cites the source of its assertion. The Core inventory measures the",
      "locked PDPP text. A separate profile or standard requires its own named plan.",
    ].join("\n"),
    renderTotals(clauses).join("\n"),
    renderRequirementSections().join("\n"),
    renderUnmapped().join("\n"),
    renderEvidenceProcedures(clauses).join("\n"),
  ];
  return `${sections.join("\n\n").trimEnd()}\n`;
}

function main(): void {
  const target = MATRIX_MARKDOWN_PATH;
  writeFileSync(target, renderMatrixMarkdown(), "utf8");
  process.stdout.write(`Wrote ${target}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
