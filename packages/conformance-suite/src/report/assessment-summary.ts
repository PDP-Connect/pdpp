// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AttestationLabel, SlotAttestation } from "./attestation.ts";
import { assessmentText } from "./assessment-view.ts";
import { recordHeadline } from "./record-headline.ts";
import { type AssessmentReport, statementMismatchText } from "./result.ts";

const LIMIT = 10;
const SUB_CAUSE_LIMIT = 3;
const gapVerdicts = new Set(["not-run", "inconclusive", "error"]);
const byText = (a: string, b: string) => {
  if (a < b) return -1;
  return a > b ? 1 : 0;
};

export function markdownInline(value: string): string {
  return assessmentText(value).replace(/[\\`*_[\]|!~#]/gu, (character) => `\\${character}`);
}

function actor(code: string): string {
  if (code.startsWith("blocked-by:")) return `Resolve ${code.slice("blocked-by:".length)} first`;
  if (code.startsWith("product-answered:") || code.startsWith("input:decision:")) return "Your server";
  if (code.startsWith("control:") || code.startsWith("fixture:") || code.startsWith("input:") || code === "adapter-error") return "Your adapter";
  if (code === "suite-error") return "The suite";
  return "Rerun";
}

function mixedCause(code: string): string {
  if (code.startsWith("input:")) return "Input or evidence gaps";
  if (code.startsWith("fixture:")) return "Fixture or observation gaps";
  if (code.startsWith("control:")) return "Control unavailable or unsuccessful";
  if (code.startsWith("product-answered:")) return "Product setup replies";
  if (code.startsWith("blocked-by:")) return "Blocked by another record";
  if (code === "suite-error") return "Suite errors";
  if (code === "adapter-error") return "Adapter errors";
  if (code === "rerun") return "Records to rerun";
  return "Distinct causes under this reason";
}

function causeCell(code: string, texts: ReadonlyMap<string, number>): string {
  const codeLabel = code ? ` (${markdownInline(code)})` : "";
  const ranked = [...texts].sort(([a, ac], [b, bc]) => bc - ac || byText(a, b));
  if (ranked.length === 1) return `${markdownInline(ranked[0]?.[0] ?? "")}${codeLabel}`;
  const subCauses = ranked.slice(0, SUB_CAUSE_LIMIT).map(([text, count]) => `${count}: ${markdownInline(text)}`);
  if (ranked.length > SUB_CAUSE_LIMIT) subCauses.push(`and ${ranked.length - SUB_CAUSE_LIMIT} more (see record detail)`);
  return [`${mixedCause(code)}${codeLabel}`, ...subCauses].join("<br>");
}

function contractLink(code: string, revision: string | null | undefined): string {
  let anchor = "";
  if (code.startsWith("control:")) anchor = "62-routes";
  else if (code.startsWith("fixture:")) anchor = "22-writing-a-kit-step-by-step";
  if (!anchor) return "";
  const pin = revision && /^[a-f0-9]{40}$/u.test(revision) ? revision : "main";
  return `[Adapter contract](https://github.com/PDP-Connect/pdpp/blob/${pin}/packages/conformance-suite/docs/adapter-contract.md#${anchor})`;
}

type Selected = Extract<AssessmentReport["records"][number], { state: "selected" }>;

function countedAttestation(
  row: Selected,
  slots: readonly SlotAttestation[],
  assertions: ReadonlyMap<string, AssessmentReport["required"][number]>,
): AttestationLabel | undefined {
  if (row.verdict !== "not-run" || row.violations?.length) return undefined;
  const whole = slots.find((slot) => slot.caseId === `statement-slot:${row.record.id}`);
  if (whole && !(row.caseIds?.length)) return whole.label;
  if (!(row.caseIds?.length) ||
      !row.reasons.every(({ code }) => code === "input:statement-list" || code === "input:statement-trust-root")) {
    return undefined;
  }
  const labels: AttestationLabel[] = [];
  for (const id of row.caseIds) {
    const assertion = assertions.get(id);
    if (!assertion || assertion.requirement.id !== row.record.id || assertion.requirement.role !== row.record.role) {
      return undefined;
    }
    if (assertion.outcome === "pass" || assertion.outcome === "not-applicable") continue;
    if (assertion.outcome !== "not-run" || "violation" in assertion) return undefined;
    const closed = slots.find((slot) => slot.caseId === id);
    if (!closed) return undefined;
    labels.push(closed.label);
  }
  return labels.length
    ? labels.every((label) => label === "Attested — reviewed") ? "Attested — reviewed" : "Attested, not reviewed"
    : undefined;
}

export function assessmentSummary(report: AssessmentReport, verdict: string): string[] {
  const attestedSlots = new Map<string, SlotAttestation[]>();
  for (const slot of report.slots ?? []) {
    const records = attestedSlots.get(slot.requirementId) ?? [];
    records.push(slot);
    attestedSlots.set(slot.requirementId, records);
  }
  const assertions = new Map([...(report.required ?? []), ...(report.should ?? []), ...(report.may ?? [])]
    .map((entry) => [entry.caseId, entry] as const));
  const roles = new Map<string, { pass: number; fail: number; attested: number; reviewed: number; "not-run": number; inconclusive: number; error: number }>();
  const causes = new Map<string, { count: number; texts: Map<string, number> }>();
  const failures: string[][] = [];
  for (const row of report.records) {
    if (row.state !== "selected") continue;
    const { role, id, coreLine, text } = row.record;
    const counts = roles.get(role) ?? { pass: 0, fail: 0, attested: 0, reviewed: 0, "not-run": 0, inconclusive: 0, error: 0 };
    const attestedLabel = countedAttestation(row, attestedSlots.get(id) ?? [], assertions);
    if (attestedLabel) {
      counts.attested += 1;
      if (attestedLabel === "Attested \u2014 reviewed") counts.reviewed += 1;
    }
    roles.set(role, counts);
    // An attested record is neither a pass nor Not measured.
    if (!attestedLabel) switch (row.verdict) {
      case "pass": case "fail": case "not-run": case "inconclusive": case "error":
        counts[row.verdict] += 1;
        break;
      default:
        break;
    }
    if (row.verdict === "fail") {
      const violation = row.violations?.[0];
      const deciding = violation?.evidence[0]?.observation ?? violation?.detail ?? row.reasons[0]?.text ?? "No deciding evidence line recorded.";
      failures.push([role, id, String(coreLine), text, deciding]);
    }
    if (!attestedLabel && gapVerdicts.has(row.verdict)) {
      const primary = row.reasons[0];
      // One cause per record: repeated cases must not multiply the count.
      const key = primary?.code ?? "";
      const detail = primary?.text ?? "No reason was recorded.";
      const entry = causes.get(key) ?? { count: 0, texts: new Map<string, number>() };
      entry.count += 1;
      entry.texts.set(detail, (entry.texts.get(detail) ?? 0) + 1);
      causes.set(key, entry);
    }
  }
  const subjectRevision = report.statementMismatch?.assessedRevision ?? report.implementationStatement?.revision;
  const ranked = [...causes].sort(([a, ac], [b, bc]) => bc.count - ac.count || byText(a, b));
  const table = (cells: readonly string[]) => `| ${cells.map(markdownInline).join(" | ")} |`;
  return [
    `# Assessment: ${markdownInline(report.subject.id)} v${markdownInline(report.subject.version)}`, "",
    `Verdict: ${markdownInline(verdict.replace(/[.!?]$/u, ""))}.`,
    ...(subjectRevision === undefined ? [] : [`Subject revision: ${markdownInline(subjectRevision)}`]),
    ...(report.statementMismatch === undefined ? [] : [markdownInline(statementMismatchText(report.statementMismatch))]),
    "",
    ...recordHeadline(report.records, markdownInline), "",
    "| Role | Pass | Fail | Attested (maker statement) | Not measured |", "| --- | ---: | ---: | --- | --- |",
    ...[...roles].sort(([a], [b]) => byText(a, b)).map(([role, counts]) => {
      const total = counts["not-run"] + counts.inconclusive + counts.error;
      return table([role, String(counts.pass), String(counts.fail),
        `${counts.attested} (${counts.reviewed} reviewed, ${counts.attested - counts.reviewed} not reviewed)`,
        `${total} (${counts["not-run"]} not run, ${counts.inconclusive} inconclusive, ${counts.error} error)`]);
    }),
    "", "## Failures", "",
    ...(failures.length ? [
      "| Role | Record | Core line | Requirement | Deciding evidence |", "| --- | --- | ---: | --- | --- |",
      ...failures.sort((a, b) => byText(a[0] ?? "", b[0] ?? "") || byText(a[1] ?? "", b[1] ?? "")).map(table),
    ] : ["No selected record failed."]),
    "", "## What keeps the rest unmeasured", "",
    ...(ranked.length ? [
      "| Records | Who acts | Reason | Where to look |", "| ---: | --- | --- | --- |",
      ...ranked.slice(0, LIMIT).map(([code, entry]) =>
        `| ${entry.count} | ${markdownInline(actor(code))} | ${causeCell(code, entry.texts)} | ${contractLink(code, report.suite?.revision) || "—"} |`),
      ...(ranked.length > LIMIT ? ["", `Showing the ${LIMIT} most common causes. See record detail for the remaining ${ranked.length - LIMIT}.`] : []),
    ] : ["No selected record was not run, inconclusive, or in error."]),
    "",
  ];
}
