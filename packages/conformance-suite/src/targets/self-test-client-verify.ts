// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Everything the client self-test's tables say, measured now. Nothing here is read from a committed table:
//
// - `deriveFaultRows` runs, for every counted defect, every case that decides a record the reference client passes, and
//   builds the fault table's row from what came back: the records it fails, the records it leaves unrun (a record with no
//   verdict counts as unrun), and the kind that follows. A row's kind is not stored and trusted; it is this result.
// - `measureEvidence` reads from the same runs which records a defect fails, then measures what each case that decides a
//   passing record took from the client (alone on the conforming client, and alone under the defect that fails it) and
//   which peer exchanges its verdict rests on.
//
// The cases wait on timers, so the runs go several at once (`TABLE_CONCURRENCY`); the results are the same as one at a
// time (the long run's rows were compared against a serial run when this was written).

import { type ClientEvidence, CLIENT_DISPOSITIONS } from "./self-test-client-results.ts";
import { coverageTsv, FAULT_DEFECTS, type FaultRow, faultRow, faultsTsv } from "./self-test-client-fault-table.ts";
import {
  casesOfRecords,
  type CleanRun,
  clientVerdicts,
  decidingExchanges,
  mapConcurrent,
  measureBaselineVerdicts,
  measureCaseReads,
  measureFaultFailures,
  measureFaultVerdicts,
  resultIdsOfRecords,
} from "./self-test-client-measure.ts";

/** How many runs go at once. Raise it on a quiet machine; the results do not depend on it. */
export const TABLE_CONCURRENCY = Number(process.env.PDPP_CLIENT_TABLE_CONCURRENCY ?? "8");

/** The cases that decide the records the reference client passes. */
function passingCases(clean: CleanRun): Set<string> {
  const casesOf = casesOfRecords(clean.assessment);
  return new Set(
    [...clientVerdicts(clean.assessment)].filter(([, verdict]) => verdict === "pass").flatMap(([id]) => casesOf.get(id) ?? [])
  );
}

/** The fault table, derived: every counted defect against every case that decides a record the reference client passes. */
export function deriveFaultRows(clean: CleanRun): Promise<FaultRow[]> {
  const verdicts = clientVerdicts(clean.assessment);
  const caseIds = passingCases(clean);
  return measureBaselineVerdicts(caseIds).then((baseline) =>
    mapConcurrent(FAULT_DEFECTS, TABLE_CONCURRENCY, async (defect) =>
      faultRow(defect, verdicts, await measureFaultVerdicts(defect, caseIds), baseline)
    )
  );
}

/** What differs between the committed fault and coverage tables and the tables the derived rows give. Empty when they agree. */
export function tableMismatches(
  derived: readonly FaultRow[],
  clean: ReadonlyMap<string, string>,
  committed: { readonly faults: string; readonly coverage: string }
): string[] {
  const mismatches: string[] = [];
  if (faultsTsv(derived) !== committed.faults) {
    const had = new Set(committed.faults.split("\n"));
    const lines = faultsTsv(derived).split("\n");
    mismatches.push(`the fault table differs from what the defects do now at: ${lines.filter((line) => !had.has(line)).map((line) => line.split("\t")[0]).join(", ") || "the order of its rows"}`);
  }
  if (coverageTsv(derived, clean) !== committed.coverage) {
    mismatches.push("the coverage table differs from what the on-duty defects fail now");
  }
  return mismatches;
}

/** Record to the on-duty defects that fail it, from derived rows. */
export function confirmedBy(rows: readonly FaultRow[]): Map<string, string[]> {
  const confirmed = new Map<string, string[]>();
  for (const row of rows) {
    if (row.kind === "on-duty") {
      for (const id of row.fails) {
        confirmed.set(id, [...(confirmed.get(id) ?? []), row.defect]);
      }
    }
  }
  return confirmed;
}

/** The defect that fails `governing`, run on `caseId` alone, or nothing: the governing check is that one case. */
async function failsGoverningRecord(
  rows: readonly FaultRow[],
  assessment: CleanRun["assessment"],
  governing: readonly string[],
  caseId: string
): Promise<string | undefined> {
  const casesOf = casesOfRecords(assessment);
  for (const row of rows) {
    if (row.kind !== "on-duty") {
      continue;
    }
    for (const id of governing.filter((candidate) => row.fails.includes(candidate))) {
      if (!casesOf.get(id)?.includes(caseId)) {
        continue;
      }
      // Run only that case: the record is then judged from it alone.
      const verdicts = await measureFaultFailures(row.defect, [id], new Map([[id, [caseId]]]));
      if (verdicts.get(id) === "fail") {
        return `${row.defect} fails ${id}`;
      }
    }
  }
  return undefined;
}

/**
 * Everything the results table rests on, measured now from derived `rows`: which records a seeded defect fails, what each
 * case that decides a passing record took from the client, and which peer exchanges its verdict rests on.
 */
export async function measureEvidence(clean: CleanRun, rows: readonly FaultRow[]): Promise<ClientEvidence> {
  const { assessment } = clean;
  const confirmed = confirmedBy(rows);
  const passing = [...clientVerdicts(assessment)].filter(([, verdict]) => verdict === "pass").map(([id]) => id);
  const casesOf = casesOfRecords(assessment);
  const resultIds = resultIdsOfRecords(assessment);
  const caseReads = await measureCaseReads(clean, passingCases(clean));
  // A record is judged from the peer in the conforming run only if none of its cases read the client; whether it still is
  // under the defect that fails it is measured for those records alone.
  const exchanges = new Map<string, readonly string[]>();
  const faultRuns = new Set<string>();
  for (const id of passing) {
    exchanges.set(id, decidingExchanges(clean, resultIds.get(id) ?? []));
    const clear = (casesOf.get(id) ?? []).every((caseId) => (caseReads.get(caseId) ?? []).length === 0);
    if (clear) {
      for (const defect of confirmed.get(id) ?? []) {
        for (const caseId of casesOf.get(id) ?? []) {
          faultRuns.add(`${defect}|${caseId}`);
        }
      }
    }
  }
  const faultReads = new Map<string, readonly string[]>();
  await mapConcurrent([...faultRuns], TABLE_CONCURRENCY, async (key) => {
    const [defect = "", caseId = ""] = key.split("|");
    faultReads.set(key, (await measureCaseReads(clean, [caseId], [defect])).get(caseId) ?? []);
  });
  const governingFailed = new Set<string>();
  for (const [id, disposition] of Object.entries(CLIENT_DISPOSITIONS)) {
    if (disposition.governedBy && disposition.failableBy) {
      if (await failsGoverningRecord(rows, assessment, disposition.governedBy, disposition.failableBy)) {
        governingFailed.add(id);
      }
    }
  }
  return { caseReads, confirmedBy: confirmed, exchanges, faultReads, governingFailed };
}
