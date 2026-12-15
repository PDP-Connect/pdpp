// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The measurements the client self-test's tables rest on, each one run now rather than read from a file:
//
// - `measureCleanRun`: one assessment of the conforming reference client, with what each case's evidence cites;
// - `measureCaseBasis`: for each case, whether it judged the client from what the suite's peer saw or served (`peer`) or
//   from what the client itself reports (`own`): its stored copy, its held-data model, the ids it says it read;
// - `measureFaultFailures`: for each seeded defect, the records it turns to a failure, asked of the cases that decide
//   those records alone (a group run), so a table row can be re-checked in about a second instead of ten.
//
// A group run judges a record from only the cases it runs. Every case that decides a record is run together, so the
// record's verdict is the one the full run gives.

import type { AssessmentReport } from "../report/result.ts";
import { ALL_CASES, runAssessedSuite, type SuiteObservations } from "../suite.ts";
import { SelfTestClientAdapter } from "./self-test-client.ts";
import { ReadbackLog } from "./self-test-client-readback.ts";

export type CaseBasis = "own" | "peer";

/** What a case judged the client from, and the client-reported members it read to do so. */
export interface CaseReads {
  readonly basis: CaseBasis;
  readonly reads: readonly string[];
}

/** The evidence sources a case's own results cite when the case itself says it read the client's deployment. */
const OWN_SOURCES = [/held-data fixture readback/iu, /disconnect controls/iu];

export interface CleanRun {
  readonly assessment: AssessmentReport;
  readonly observations: SuiteObservations;
}

function newTarget(defects: readonly string[], log?: ReadbackLog) {
  return () => new SelfTestClientAdapter(defects, defects[0], log);
}

export async function measureCleanRun(): Promise<CleanRun> {
  const createClientTarget = newTarget([]);
  const { assessment, observations } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget }, true);
  if (!assessment) {
    throw new Error("The client self-test did not produce an assessment.");
  }
  return { assessment, observations };
}

/** The records of the client role and the verdict each one has, with a SHOULD departure read as a failure. */
export function clientVerdicts(assessment: AssessmentReport): Map<string, string> {
  const verdicts = new Map<string, string>();
  for (const row of assessment.records) {
    if (row.record.role !== "client" || row.state !== "selected") {
      continue;
    }
    const departure = row.verdict === "warning" && row.reasons.some((reason) => reason.code === "should-departure");
    verdicts.set(row.record.id, departure ? "fail" : row.verdict);
  }
  return verdicts;
}

/** The cases that decide each client record, by record id, without the record suffix a legacy case carries. */
export function casesOfRecords(assessment: AssessmentReport): Map<string, readonly string[]> {
  const cases = new Map<string, readonly string[]>();
  for (const row of assessment.records) {
    if (row.record.role === "client" && row.state === "selected") {
      cases.set(row.record.id, [...new Set(row.caseIds.map((caseId) => caseId.split("@")[0] ?? caseId))]);
    }
  }
  return cases;
}

function citesOwnAccount(clean: CleanRun, caseId: string): boolean {
  const family = clean.observations.family.find((unit) => unit.caseId === caseId);
  return (
    family?.results.some((result) => {
      const { evidence = [] } = result as { evidence?: readonly { source?: string }[] };
      return evidence.some(({ source }) => OWN_SOURCES.some((pattern) => pattern.test(source ?? "")));
    }) ?? false
  );
}

async function groupRun(defects: readonly string[], caseIds: readonly string[], log?: ReadbackLog) {
  const createClientTarget = newTarget(defects, log);
  const group = { family: new Set(caseIds), legacy: new Set(caseIds) };
  const { assessment } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget, group }, true);
  if (!assessment) {
    throw new Error("The client self-test did not produce an assessment for a group run.");
  }
  return assessment;
}

/**
 * Whether each case judged the client from the peer or from the client's own account. A case is `own` when it read the
 * client's account (the readback log) in a run of that case alone, or when its own results cite the client's deployment.
 */
export async function measureCaseBasis(clean: CleanRun, caseIds: Iterable<string>): Promise<Map<string, CaseReads>> {
  const basis = new Map<string, CaseReads>();
  for (const caseId of new Set(caseIds)) {
    const log = new ReadbackLog();
    await groupRun([], [caseId], log);
    const reads = citesOwnAccount(clean, caseId) ? [...log.used, "cited-deployment-readback"] : log.used;
    basis.set(caseId, { basis: reads.length > 0 ? "own" : "peer", reads });
  }
  return basis;
}

/** What a record's verdict is under `defect`, asked of the cases that decide the records alone. */
export async function measureFaultFailures(
  defect: string,
  recordIds: readonly string[],
  casesOf: ReadonlyMap<string, readonly string[]>
): Promise<Map<string, string>> {
  const caseIds = new Set(recordIds.flatMap((id) => casesOf.get(id) ?? []));
  const assessment = await groupRun([defect], [...caseIds]);
  const verdicts = clientVerdicts(assessment);
  return new Map(recordIds.map((id) => [id, verdicts.get(id) ?? "absent"]));
}
