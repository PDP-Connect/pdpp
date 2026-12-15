// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the default test run checks about the client self-test's tables, without the 25 minutes a full table run takes.
//
// - `liveCoverage` re-runs, for every on-duty defect, only the cases that decide the records it is said to fail, and
//   records which of those records are a failure now. The covered set the results table uses comes from here, never from
//   a coverage file. A row that says a defect fails a record cannot stand if the record passes under that defect.
// - `tableDigest` hashes the two tables with what they were computed from (the defect list, every case that decides a
//   client record, the verdict of each record on the conforming client, and the files that give a defect its behaviour).
//   Change any of those and the digest differs until the long run (test/long/) rewrites the tables.
//
// What neither shows: that a defect's *other* effects are unchanged (the records it leaves unrun, a record it newly
// fails). Only the long run, which runs every defect through the full assessment, sees those; it is a CI-lane job.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AssessmentReport } from "../report/result.ts";
import { CLIENT_DISPOSITIONS, type ClientEvidence } from "./self-test-client-results.ts";
import { type ClientVerdicts, coverageTsv, FAULT_DEFECTS, type FaultRow, faultsTsv } from "./self-test-client-fault-table.ts";
import { casesOfRecords, clientVerdicts, measureCaseBasis, measureFaultFailures, type CleanRun } from "./self-test-client-measure.ts";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const SOURCES = [
  "./self-test-client-faults.ts",
  "./self-test-client.ts",
  "./reference-client/app.ts",
] as const;

export interface TableDigest {
  readonly inputs: string;
  readonly faults: string;
  readonly coverage: string;
}

/** The digest of the tables and of what they were computed from. */
export function tableDigest(
  rows: readonly FaultRow[],
  clean: ClientVerdicts,
  assessment: AssessmentReport
): TableDigest {
  const cases = [...casesOfRecords(assessment)].map(([id, caseIds]) => `${id}:${caseIds.toSorted().join(",")}`).toSorted();
  const verdicts = [...clean].map(([id, verdict]) => `${id}=${verdict}`).toSorted();
  const sources = SOURCES.map((path) => `${path}\n${readFileSync(new URL(path, import.meta.url), "utf8")}`);
  return {
    inputs: sha256(JSON.stringify({ defects: FAULT_DEFECTS.toSorted(), cases, verdicts, sources })),
    faults: sha256(faultsTsv(rows)),
    coverage: sha256(coverageTsv(rows, clean)),
  };
}

export interface LiveCoverage {
  /** Record id to the on-duty defects confirmed now to fail it. */
  readonly confirmed: ReadonlyMap<string, readonly string[]>;
  /** Pairs a row claims and a live run does not show. */
  readonly stale: readonly string[];
}

/**
 * Asks, for every on-duty defect, the cases that decide the records it is said to fail, one defect at a time.
 * Records of a row that no longer fail are returned as `stale`.
 */
export async function liveCoverage(rows: readonly FaultRow[], assessment: AssessmentReport): Promise<LiveCoverage> {
  const casesOf = casesOfRecords(assessment);
  const confirmed = new Map<string, string[]>();
  const stale: string[] = [];
  for (const row of rows) {
    if (row.kind !== "on-duty") {
      continue;
    }
    const verdicts = await measureFaultFailures(row.defect, row.fails, casesOf);
    for (const id of row.fails) {
      if (verdicts.get(id) === "fail") {
        confirmed.set(id, [...(confirmed.get(id) ?? []), row.defect]);
      } else {
        stale.push(`${row.defect} no longer fails ${id} (${verdicts.get(id)})`);
      }
    }
  }
  return { confirmed, stale };
}

/** Whether a defect that fails `governing` still does so when only `caseId` runs: the governing check is that case. */
export async function failsGoverningRecord(
  rows: readonly FaultRow[],
  assessment: AssessmentReport,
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
 * Everything the results table rests on, measured now: which records a seeded defect fails (live), which cases read the
 * client's own account, and which permissions have a named case that a seeded defect fails.
 */
export async function measureEvidence(
  clean: CleanRun,
  rows: readonly FaultRow[]
): Promise<{ evidence: ClientEvidence; stale: readonly string[] }> {
  const { assessment } = clean;
  const live = await liveCoverage(rows, assessment);
  const casesOf = casesOfRecords(assessment);
  const passing = new Set(
    [...clientVerdicts(assessment)].filter(([, verdict]) => verdict === "pass").map(([id]) => id)
  );
  const caseIds = new Set([...passing].flatMap((id) => casesOf.get(id) ?? []));
  const governingFailed = new Set<string>();
  for (const [id, disposition] of Object.entries(CLIENT_DISPOSITIONS)) {
    if (disposition.governedBy && disposition.failableBy) {
      if (await failsGoverningRecord(rows, assessment, disposition.governedBy, disposition.failableBy)) {
        governingFailed.add(id);
      }
    }
  }
  return {
    evidence: {
      caseBasis: await measureCaseBasis(clean, caseIds),
      faultCovered: new Set(live.confirmed.keys()),
      governingFailed,
    },
    stale: live.stale,
  };
}
