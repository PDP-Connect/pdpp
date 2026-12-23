// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { publicAssessmentReport } from "../report/publish.ts";
import { assessmentExitCode, countRecords, settleJoinedPrerequisites, triggerMeasuredAbsent, type AssessedAssertion, type AssessmentReport, type RecordResult } from "../report/result.ts";
import type { SuiteRevision } from "../suite-revision.ts";
import { checkAssessment } from "./assessment-check.ts";
import { requirementRecordKey } from "./catalog-view.ts";

interface Part {
  readonly revision: SuiteRevision;
  readonly partial: boolean;
}

const assessmentPath = (folder: string) => join(folder, "executor", "assessment.json");

/** An assessment from a previous offline join lives at the top level instead. */
function assessmentFile(folder: string): string | undefined {
  for (const path of [assessmentPath(folder), join(folder, "assessment.json")]) {
    try {
      lstatSync(path);
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return undefined;
}

function plainJson(path: string): unknown {
  const fd = openSync(path, constants.O_RDONLY + constants.O_NOFOLLOW + constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("the assessment is not a plain, single-name file");
    return JSON.parse(readFileSync(fd, "utf8")) as unknown;
  } finally {
    closeSync(fd);
  }
}

function distinct<T>(items: readonly T[]): T[] {
  return [...new Map(items.map((item) => [JSON.stringify(item), item])).values()];
}

const word = (row: RecordResult) => (row.state === "selected" ? row.verdict : row.state);

/** Scope/coverage placeholders must not outvote a measured or attested row from another part. */
export function contributesJoinedRow(row: RecordResult, assertions: readonly AssessedAssertion[]): boolean {
  if (row.state === "uncovered") return false;
  if (row.state === "not-applicable") return row.basis.code.startsWith("capability:");
  if (row.verdict !== "not-run" || row.declaredAnswer !== undefined) return true;
  // A part that only measured an absent path says that the deciding observation is made elsewhere. Another part made it.
  if ((row.absentPaths?.length ?? 0) > 0 && row.reasons.every(({ code }) => code === "fixture:deciding-observation")) return false;
  // This report may have selected only non-deciding sibling cases. Preserve a real failure or missing-result error;
  // only the placeholder from a complete set of non-adverse, alongside-only assertions must not overrule another part.
  const besideOnly = row.caseIds.length > 0 && row.caseIds.every((caseId) => {
    const matches = assertions.filter((assertion) => assertion.caseId === caseId &&
      assertion.requirement.id === row.record.id && assertion.requirement.role === row.record.role);
    return matches.length > 0 && matches.every(({ failsOnly, outcome }) => failsOnly === true && outcome !== "fail" && outcome !== "error");
  });
  return row.caseIds.length > 0 && !besideOnly;
}

type JoinedCandidate = { readonly row: RecordResult; readonly closed: boolean; readonly contributes: boolean };

/**
 * One run lets the case a clause names decide that the record's own trigger is absent, whatever its sibling cases did,
 * unless one failed. The parts of a split run hold those cases apart, so the same rule reads the results of all of them.
 */
export function measuredAbsentRow(rows: readonly JoinedCandidate[], results: readonly AssessedAssertion[]): RecordResult | undefined {
  const absent = rows.find(({ row, contributes }) => contributes && row.state === "not-applicable")?.row;
  return absent && triggerMeasuredAbsent(absent.record, results) ? absent : undefined;
}

/** Keep the decisive row intact and the separately witnessed absent paths beside it. */
export function selectJoinedRecord(rows: readonly JoinedCandidate[], rank: (verdict: string) => number): RecordResult | undefined {
  const contributing = rows.filter(({ contributes }) => contributes);
  const available = contributing.length ? contributing : rows;
  const winner = [...available]
    .sort((a, b) => rank(word(a.row)) - rank(word(b.row)) || Number(b.closed) - Number(a.closed))[0]?.row;
  if (!winner || winner.state !== "selected" || (winner.verdict !== "pass" && winner.verdict !== "fail")) return winner;
  const separatelyMeasured = rows.flatMap(({ row, contributes }) =>
    !contributes && row.state === "selected" && row.verdict === "not-run" &&
    row.reasons.length > 0 && row.reasons.every(({ code }) => code === "fixture:deciding-observation")
      ? row.absentPaths ?? []
      : []
  );
  if (!separatelyMeasured.length) return winner;
  return {
    ...winner,
    caseIds: distinct([...winner.caseIds, ...separatelyMeasured.map(({ caseId }) => caseId)]),
    absentPaths: distinct([...(winner.absentPaths ?? []), ...separatelyMeasured]),
  };
}

export async function joinAssessments(
  folders: readonly string[],
  parts: readonly Part[],
  rank: (verdict: string) => number
): Promise<{ assessment?: AssessmentReport; note?: string }> {
  const reports: AssessmentReport[] = [];
  for (const [n, folder] of folders.entries()) {
    const part = parts[n];
    try {
      const file = assessmentFile(folder);
      if (!file || !part) return { note: `instance ${n}: missing assessment or run manifest` };
      if (!lstatSync(folder).isDirectory() || (file === assessmentPath(folder) && !lstatSync(join(folder, "executor")).isDirectory())) {
        return { note: `instance ${n}: result and executor directories must not be links` };
      }
      const raw = plainJson(file);
      // The launcher exit may also include controls, lifecycle or --accept-unoffered. The outer join preserves those
      // failures separately. Here check the assessment against the part's own recorded suite and the local catalogue.
      const report = raw as AssessmentReport;
      const checked = await checkAssessment(raw, { revision: part.revision, partial: part.partial, exit: report?.exitCode });
      if ("problems" in checked) return { note: `instance ${n}: assessment refused: ${checked.problems[0]}` };
      reports.push(report);
    } catch {
      return { note: `instance ${n}: assessment could not be read or checked` };
    }
  }
  const base = reports[0];
  if (!base) return { note: "no assessment parts" };
  const identity = (a: AssessmentReport) => [a.suite, a.spec.sha256, a.subject, a.subjectPinDigest, a.implementationStatement];
  if (reports.some((report) => !isDeepStrictEqual(identity(report), identity(base)))) {
    return { note: "the assessments disagree on suite, Core, subject, or implementation statement" };
  }

  const byRecord = new Map<string, { row: RecordResult; closed: boolean; contributes: boolean }[]>();
  for (const report of reports) {
    const closed = new Set(report.slots?.map((slot) => slot.requirementId));
    const assertions = [...report.required, ...report.should, ...report.may];
    for (const row of report.records) {
      const key = requirementRecordKey(row.record.role, row.record.id);
      const list = byRecord.get(key) ?? [];
      list.push({ row, closed: closed.has(row.record.id), contributes: contributesJoinedRow(row, assertions) });
      byRecord.set(key, list);
    }
  }
  const required = distinct(reports.flatMap((report) => report.required));
  const should = distinct(reports.flatMap((report) => report.should));
  const may = distinct(reports.flatMap((report) => report.may));
  const resultsOf = Map.groupBy([...required, ...should, ...may], ({ requirement }) => requirementRecordKey(requirement.role, requirement.id));
  const selected = [...byRecord].flatMap(([key, rows]) => {
    const chosen = measuredAbsentRow(rows, resultsOf.get(key) ?? []) ?? selectJoinedRecord(rows, rank);
    return chosen ? [chosen] : [];
  });
  const records = settleJoinedPrerequisites(selected, [...required, ...should, ...may]);
  const undecided = new Set(records.filter((row) => row.state === "selected" && ["not-run", "inconclusive", "error"].includes(row.verdict)).map((row) => row.record.id));
  const statementMismatch = reports.find((report) => report.statementMismatch)?.statementMismatch;
  const assessment: AssessmentReport = {
    assessmentVersion: "3",
    subject: base.subject,
    spec: base.spec,
    ...(base.suite && { suite: base.suite }),
    ...(base.subjectPinDigest !== undefined && { subjectPinDigest: base.subjectPinDigest }),
    ...(base.implementationStatement && { implementationStatement: base.implementationStatement }),
    ...(statementMismatch && { statementMismatch }),
    required,
    should,
    may,
    signedStatements: distinct(reports.flatMap((report) => report.signedStatements)),
    slots: distinct(reports.flatMap((report) => report.slots ?? [])).filter((slot) => undecided.has(slot.requirementId)),
    refused: distinct(reports.flatMap((report) => report.refused ?? [])),
    records,
    counts: countRecords(records),
    exitCode: assessmentExitCode(base.subject, records, statementMismatch),
  };
  const revision = parts[0]?.revision;
  if (!revision) return { note: "no suite revision in the parts" };
  const published = publicAssessmentReport(assessment);
  const checked = await checkAssessment(published, { revision, partial: parts.every((part) => part.partial), exit: published.exitCode });
  return "problems" in checked ? { note: `joined assessment refused: ${checked.problems[0]}` } : { assessment: published };
}
