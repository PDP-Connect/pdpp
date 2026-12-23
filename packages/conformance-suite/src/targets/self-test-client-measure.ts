// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The measurements the client self-test's tables rest on, each one run now rather than read from a file:
//
// - `measureCleanRun`: one assessment of the conforming reference client, with what each case's evidence cites;
// - `measureCaseReads`: for each case, every value it took from the client itself (its `ok` and `status`, the ids it says
//   it read, its stored copy, its held-data model ...), and `decidingExchanges`: the peer exchanges its verdict rests on;
// - `measureFaultFailures`: for each seeded defect, the records it turns to a failure, asked of the cases that decide
//   those records alone (a group run), so a table row can be re-checked in about a second instead of ten.
//
// A group run judges a record from only the cases it runs. Every case that decides a record is run together, so the
// record's verdict is the one the full run gives.

import type { AssessmentReport } from "../report/result.ts";
import { ALL_CASES, runAssessedSuite, type SuiteObservations } from "../suite.ts";
import { SelfTestClientAdapter } from "./self-test-client.ts";
import { ReadbackLog } from "./self-test-client-readback.ts";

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

/** The result ids that decide each client record, as the assessment names them (a family result keeps its `@record` suffix). */
export function resultIdsOfRecords(assessment: AssessmentReport): Map<string, readonly string[]> {
  const ids = new Map<string, readonly string[]>();
  for (const row of assessment.records) {
    if (row.record.role === "client" && row.state === "selected") {
      ids.set(row.record.id, [...new Set(row.caseIds)]);
    }
  }
  return ids;
}

function citesOwnDeployment(observations: SuiteObservations, caseId: string): boolean {
  const family = observations.family.find((unit) => unit.caseId === caseId);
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
  const { assessment, observations } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget, group }, true);
  if (!assessment) {
    throw new Error("The client self-test did not produce an assessment for a group run.");
  }
  return { assessment, observations };
}

/** The verdicts of a group run with no defect, the baseline a defect's group run is compared with. */
export async function measureBaselineVerdicts(caseIds: Iterable<string>): Promise<Map<string, string>> {
  return clientVerdicts((await groupRun([], [...new Set(caseIds)])).assessment);
}

/**
 * What each case read from the client's own account when it ran alone against the client with `defects` seeded: every
 * value it took from the client (self-test-client-readback.ts), and, on the conforming client, a citation of the
 * client's deployment in its own results. An empty list means the case decided from the peer alone in that run.
 */
export async function measureCaseReads(
  clean: CleanRun,
  caseIds: Iterable<string>,
  defects: readonly string[] = []
): Promise<Map<string, readonly string[]>> {
  const ids = [...new Set(caseIds)];
  const measured = await mapConcurrent(ids, 8, async (caseId) => {
    const log = new ReadbackLog();
    // The citation is read from the run that is measured, under a defect too: a case can cite the deployment only there.
    const run = await groupRun(defects, [caseId], log);
    return [caseId, citesOwnDeployment(run.observations, caseId) ? [...log.used, "cited-deployment-readback"] : log.used] as const;
  });
  return new Map(measured);
}

interface RecordedExchange {
  readonly appended?: boolean;
  readonly request?: { readonly method?: string; readonly url?: string };
  readonly response?: { readonly status?: number };
}

const exchangeName = ({ request, response }: RecordedExchange): string | undefined =>
  request?.method && request.url && response?.status !== undefined
    ? `${request.method} ${request.url.replace(/^<target-origin>/u, "").split("?", 1)[0]} -> ${response.status}`
    : undefined;

/**
 * The exchanges the suite's peer recorded that a record's verdict rests on, named as method, path and status, read from
 * the conforming run's results: the exchanges a family result marks as the ones its observations cite, and the
 * unmarked request and response pairs of a legacy result. Empty when a case that decides the record names none.
 */
export function decidingExchanges(clean: CleanRun, resultCaseIds: readonly string[]): readonly string[] {
  const counts = new Map<string, number>();
  for (const resultCaseId of resultCaseIds) {
    const base = resultCaseId.split("@")[0] ?? resultCaseId;
    const rows: RecordedExchange[] = [];
    const family = clean.observations.family.find((unit) => unit.caseId === base);
    for (const result of family?.results ?? []) {
      if ((result as { caseId?: string }).caseId === resultCaseId) {
        rows.push(...((result as { exchanges?: readonly RecordedExchange[] }).exchanges ?? []));
      }
    }
    const legacy = clean.observations.legacy.find((result) => result.caseId === base);
    rows.push(...(((legacy as { evidence?: readonly RecordedExchange[] } | undefined)?.evidence ?? []).filter((row) => row.request)));
    const named = rows.filter((row) => !row.appended).map(exchangeName);
    if (named.every((name) => name === undefined)) {
      return [];
    }
    for (const name of named) {
      if (name) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
  }
  return [...counts].map(([name, count]) => (count > 1 ? `${name} (x${count})` : name)).toSorted();
}

/** `fn` over every item, `limit` at a time, results in the order of `items`. The cases wait on timers, so a few at once is cheap. */
export async function mapConcurrent<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next;
      next += 1;
      results[at] = await fn(items[at] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** The verdict of every client record when only `caseIds` run, under `defect`. Records of cases left out are absent. */
export async function measureFaultVerdicts(defect: string, caseIds: Iterable<string>): Promise<Map<string, string>> {
  return clientVerdicts((await groupRun([defect], [...new Set(caseIds)])).assessment);
}

/** What a record's verdict is under `defect`, asked of the cases that decide the records alone. */
export async function measureFaultFailures(
  defect: string,
  recordIds: readonly string[],
  casesOf: ReadonlyMap<string, readonly string[]>
): Promise<Map<string, string>> {
  const caseIds = new Set(recordIds.flatMap((id) => casesOf.get(id) ?? []));
  const { assessment } = await groupRun([defect], [...caseIds]);
  const verdicts = clientVerdicts(assessment);
  return new Map(recordIds.map((id) => [id, verdicts.get(id) ?? "absent"]));
}
