// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CaseVerdict } from "../harness/runner.ts";
import type { LifecycleScenario } from "./lifecycle-case.ts";

/**
 * A lifecycle case that observes one Core record says so: its verdict is also that record's own verdict, which is what a
 * record bound through `LEGACY_RECORD_CASES` reads (the aggregate verdict never stands in for it). The case is not run
 * again and no second judgement is made; the one verdict the scenario returns is attached to the record it observes.
 */
export function forRecord(recordId: string, scenario: LifecycleScenario): LifecycleScenario {
  return async (...args): Promise<CaseVerdict> => {
    const verdict = await scenario(...args);
    const { byRecord: _own, ...single } = verdict;
    return { ...verdict, byRecord: { ...verdict.byRecord, [recordId]: single as CaseVerdict } };
  };
}

/**
 * `forRecord` for a case the matrix links to several records: the scenario's verdict is each record's own verdict,
 * unless the scenario returned one for that record itself (a Core condition the records do not share).
 */
export function forRecords(recordIds: readonly string[], scenario: LifecycleScenario): LifecycleScenario {
  return async (...args): Promise<CaseVerdict> => {
    const verdict = await scenario(...args);
    const { byRecord: own, ...single } = verdict;
    return {
      ...verdict,
      byRecord: { ...Object.fromEntries(recordIds.map((id) => [id, single as CaseVerdict])), ...own },
    };
  };
}

/**
 * A case that is cited for exactly one record of a scenario that judges several: the record's own verdict (the scenario's
 * `byRecord` entry, else its single verdict) is the case's verdict and its only per-record entry. The scenario runs in full,
 * so each such case is complete on its own, and a test never cites a record that another Core condition governs.
 */
export function onlyRecord(recordId: string, scenario: LifecycleScenario): LifecycleScenario {
  return async (...args): Promise<CaseVerdict> => {
    const verdict = await scenario(...args);
    const { byRecord: own, ...single } = verdict;
    const decided = (own?.[recordId] ?? single) as CaseVerdict;
    const { byRecord: _nested, ...flat } = decided;
    return { ...flat, byRecord: { [recordId]: flat as CaseVerdict } } as CaseVerdict;
  };
}
