// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The result folder of one run: `run.json` (what was run and how it ended), `records.json` (one row per record), and
// the launcher's and executor's own files. Credentials never enter it.

import { lstatSync, readdirSync, readFileSync } from "node:fs";

export const RUN_FORMAT = "pdpp-run/1";
export const RECORDS_FORMAT = "pdpp-run-records/1";

export type RunStatus = "running" | "complete" | "failed" | "refused" | "interrupted" | "killed";

export interface RecordRow {
  /** Case ids that decided the row. */
  readonly cases?: readonly string[];
  readonly id: string;
  /** A closed-maker slot supplements the row, without changing its executable verdict. */
  readonly evidenceMode?: "attested";
  readonly attestation?: import("../report/attestation.ts").AttestationLabel;
  /** Sorted reason codes. */
  readonly reasons: readonly string[];
  readonly role: string;
  readonly verdict: string;
}

export interface ControlOutcome {
  readonly id: string;
  readonly outcome: "pass" | "fail" | "error";
  readonly detail?: string;
}

export type FailurePhase = "platform" | "watchdog" | "peer-setup" | "prepare" | "product-start" |
  "executor" | "assessment" | "lifecycle-finalization" | "result-seal" | "join";
export type FailureKind = "unsupported-platform" | "runner-exception" | "run-deadline" |
  "suite-spawn" | "suite-signalled" | "suite-exit" | "assessment-unreadable" | "assessment-refused" |
  "clock-refused" | "invalid-records" | "failed-lifecycle-verb" | "unsealed-results" |
  "incompatible-parts" | "incomplete-parts";

export interface RunFailure {
  readonly phase: FailurePhase;
  readonly kind: FailureKind;
}

export function failureSummary(failure: RunFailure | undefined): string {
  return failure === undefined ? "" : `; cause ${failure.phase}/${failure.kind}`;
}

export interface RunManifest {
  failure?: RunFailure;
  [key: string]: unknown;
  readonly format: typeof RUN_FORMAT;
  status: RunStatus;
}

export const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

export function countVerdicts(rows: readonly RecordRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.verdict] = (counts[row.verdict] ?? 0) + 1;
  }
  return counts;
}

/** The text of `records.json`: rows sorted by role and id, with the count of each verdict. */
export function recordsDocument(rows: readonly RecordRow[], controls: readonly ControlOutcome[] = []): unknown {
  const sorted = [...rows].sort((a, b) => `${a.role}\0${a.id}`.localeCompare(`${b.role}\0${b.id}`));
  return { format: RECORDS_FORMAT, counts: countVerdicts(sorted), rows: sorted, ...(controls.length ? { controls } : {}) };
}

interface AssessmentRecord {
  caseIds?: readonly string[];
  reasons?: readonly { code?: string }[];
  record: { id: string; role: string };
  state?: string;
  verdict?: string;
}

/**
 * The rows of a suite assessment (`assessment.json`): the verdict, or the state when no case decided it. A record with
 * neither, or an assessment with no records, is an error: nothing here guesses a verdict.
 */
export function rowsFromAssessment(assessment: { records?: readonly AssessmentRecord[] }): RecordRow[] {
  const records = assessment.records;
  // Array.isArray narrows a readonly array to any[], so the checked list keeps its declared type here.
  if (!Array.isArray(records)) {
    throw new Error("the assessment has no `records` list");
  }
  return (records as readonly AssessmentRecord[]).map((entry, index) => {
    const verdict = entry.verdict ?? entry.state;
    if (!(entry.record?.id && entry.record.role && verdict)) {
      throw new Error(`assessment record ${index} has no id, role and verdict or state`);
    }
    return {
      role: entry.record.role,
      id: entry.record.id,
      verdict,
      reasons: [...new Set((entry.reasons ?? []).map((reason) => reason.code ?? ""))].sort(),
      cases: entry.caseIds ?? [],
    };
  });
}

/** The first problem with a list of rows, or undefined: a row without its parts, or one record twice. */
export function rowsProblem(rows: readonly RecordRow[]): string | undefined {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!(typeof row?.role === "string" && row.role && typeof row.id === "string" && row.id && typeof row.verdict === "string" && row.verdict)) {
      return "a row has no role, id and verdict";
    }
    if (!(Array.isArray(row.reasons) && row.reasons.every((reason) => typeof reason === "string"))) {
      return `record ${row.role} ${row.id} has reasons that are not a list of strings`;
    }
    if (row.cases !== undefined && !(Array.isArray(row.cases) && row.cases.every((item) => typeof item === "string"))) {
      return `record ${row.role} ${row.id} has cases that are not a list of strings`;
    }
    const key = `${row.role}\0${row.id}`;
    if (seen.has(key)) {
      return `record ${row.role} ${row.id} appears twice`;
    }
    seen.add(key);
  }
  return undefined;
}

export interface Coverage {
  /** Catalogue size and number of records with a conclusive pass/fail verdict. */
  readonly catalogueRecords: number;
  readonly decidedRecords: number;
  /** Not-run rows by the action the run could show the kit does not offer (`control:<name>` reason codes). */
  readonly actionsNotRun: Readonly<Record<string, number>>;
  /** True when the run decided no record at all. An empty run is never complete. */
  readonly empty: boolean;
  readonly notRun: number;
  readonly notRunForUnofferedAction: number;
  readonly notRunOther: number;
  /** True when every record in the run has a verdict from an executed case. */
  readonly everyRecordRan: boolean;
  /** True when the only records not run are those that need an action the kit does not offer. */
  readonly everyOfferedRecordRan: boolean;
  /** Ids named in `--select` that no record or case matched. */
  readonly selectedButUnmatched: readonly string[];
  readonly uncovered: number;
}

/** A `control:<name>` reason is about an unoffered action only when `<name>` is one the run proved is not offered. */
const isProvedUnoffered = (code: string, proved: ReadonlySet<string>) => {
  if (!code.startsWith("control:")) {
    return false;
  }
  const name = code.slice("control:".length);
  // A declared action is `slot.action`: a reason that names the slot (`control:seed` for `seed.ingest`) is explained by it.
  return [...proved].some((action) => name === action || name.startsWith(`${action}.`) || name.startsWith(`${action}:`) || action.startsWith(`${name}.`));
};

/**
 * Two facts a CI job can tell apart: everything ran, or everything the kit offers ran. The command states both and
 * does not say what either one lets a product claim. An action counts as not offered only when the run can show it:
 * a launcher verb it does not list or answered with exit 3, or an action the declaration lists as not offered.
 * An empty run, a selection that matched nothing, or a run that has no row for part of the catalogue is neither fact.
 */
export function coverage(
  rows: readonly RecordRow[],
  proved: ReadonlySet<string> = new Set(),
  selectedButUnmatched: readonly string[] = [],
  catalogueRecords = rows.length
): Coverage {
  const notRun = rows.filter((row) => row.verdict === "not-run");
  const unoffered = notRun.filter((row) => row.reasons.length > 0 && row.reasons.every((code) => isProvedUnoffered(code, proved)));
  const actionsNotRun: Record<string, number> = {};
  for (const row of unoffered) {
    for (const code of row.reasons) {
      actionsNotRun[code] = (actionsNotRun[code] ?? 0) + 1;
    }
  }
  const uncovered = rows.filter((row) => row.verdict === "uncovered").length;
  const empty = rows.length === 0;
  // Every record of the catalogue needs a row: an executor that decided one record of 278 has not run "every record".
  const sound = !empty && selectedButUnmatched.length === 0 && uncovered === 0 && rows.length >= catalogueRecords;
  return {
    catalogueRecords,
    decidedRecords: rows.filter((row) => row.verdict === "pass" || row.verdict === "fail").length,
    empty,
    notRun: notRun.length,
    notRunForUnofferedAction: unoffered.length,
    notRunOther: notRun.length - unoffered.length,
    selectedButUnmatched,
    uncovered,
    actionsNotRun,
    everyRecordRan: sound && notRun.length === 0,
    everyOfferedRecordRan: sound && notRun.length === unoffered.length,
  };
}

/** True for a folder that does not exist yet or exists and holds nothing. A file or a link to a folder is not empty. */
export function isEmptyDirectory(path: string): boolean {
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
  if (!info.isDirectory()) {
    return false;
  }
  return readdirSync(path).length === 0;
}
