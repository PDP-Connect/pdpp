// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The result folder of one run: `run.json` (what was run and how it ended), `records.json` (one row per record), and
// the launcher's and executor's own files. Credentials never enter it.

import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const RUN_FORMAT = "pdpp-run/1";
export const RECORDS_FORMAT = "pdpp-run-records/1";

export type RunStatus = "running" | "complete" | "failed" | "refused" | "interrupted" | "killed";

export interface RecordRow {
  /** Case ids that decided the row. */
  readonly cases?: readonly string[];
  readonly id: string;
  /** Sorted reason codes. */
  readonly reasons: readonly string[];
  readonly role: string;
  readonly verdict: string;
}

export interface RunManifest {
  [key: string]: unknown;
  readonly format: typeof RUN_FORMAT;
  status: RunStatus;
}

export function atomicWrite(path: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode });
  renameSync(tmp, path);
}

export const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

export function writeManifest(outDir: string, manifest: RunManifest): void {
  atomicWrite(join(outDir, "run.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

export function countVerdicts(rows: readonly RecordRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.verdict] = (counts[row.verdict] ?? 0) + 1;
  }
  return counts;
}

export function writeRecords(outDir: string, rows: readonly RecordRow[]): void {
  const sorted = [...rows].sort((a, b) => `${a.role}\0${a.id}`.localeCompare(`${b.role}\0${b.id}`));
  atomicWrite(
    join(outDir, "records.json"),
    `${JSON.stringify({ format: RECORDS_FORMAT, counts: countVerdicts(sorted), rows: sorted }, null, 2)}\n`
  );
}

interface AssessmentRecord {
  caseIds?: string[];
  reasons?: { code?: string }[];
  record: { id: string; role: string };
  state?: string;
  verdict?: string;
}

/** The rows of a suite assessment (`assessment.json`): the verdict, or the state when no case decided it. */
export function rowsFromAssessment(assessment: { records: AssessmentRecord[] }): RecordRow[] {
  return assessment.records.map((entry) => ({
    role: entry.record.role,
    id: entry.record.id,
    verdict: entry.verdict ?? entry.state ?? "unknown",
    reasons: [...new Set((entry.reasons ?? []).map((reason) => reason.code ?? ""))].sort(),
    cases: entry.caseIds ?? [],
  }));
}

export interface Coverage {
  /** Not-run rows by the action the kit did not offer (`control:<name>` reason codes). */
  readonly actionsNotRun: Readonly<Record<string, number>>;
  readonly notRun: number;
  readonly notRunForUnofferedAction: number;
  readonly notRunOther: number;
  /** True when every record in the run has a verdict from an executed case. */
  readonly everyRecordRan: boolean;
  /** True when the only records not run are those that need an action the kit does not offer. */
  readonly everyOfferedRecordRan: boolean;
  readonly uncovered: number;
}

/**
 * Two facts a CI job can tell apart: everything ran, or everything the kit offers ran. The command states both and
 * does not say what either one lets a product claim.
 */
export function coverage(rows: readonly RecordRow[]): Coverage {
  const notRun = rows.filter((row) => row.verdict === "not-run");
  const unoffered = notRun.filter((row) => row.reasons.length > 0 && row.reasons.every((code) => code.startsWith("control:")));
  const actionsNotRun: Record<string, number> = {};
  for (const row of unoffered) {
    for (const code of row.reasons) {
      actionsNotRun[code] = (actionsNotRun[code] ?? 0) + 1;
    }
  }
  const uncovered = rows.filter((row) => row.verdict === "uncovered").length;
  return {
    notRun: notRun.length,
    notRunForUnofferedAction: unoffered.length,
    notRunOther: notRun.length - unoffered.length,
    uncovered,
    actionsNotRun,
    everyRecordRan: notRun.length === 0 && uncovered === 0,
    everyOfferedRecordRan: notRun.length === unoffered.length && uncovered === 0,
  };
}

export function isEmptyDirectory(path: string): boolean {
  try {
    return readdirSync(path).length === 0;
  } catch {
    return true;
  }
}
