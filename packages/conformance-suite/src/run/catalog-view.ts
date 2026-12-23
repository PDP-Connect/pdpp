// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the suite itself holds, read by the run command to check what an executor hands back: the record catalogue and the
// cases. Nothing an executor, a target or a product wrote is consulted here.

import { CORE_RECORDS } from "../requirements/records/index.ts";
import type { RecordRow } from "./result-folder.ts";

export const requirementRecordKey = (role: string, id: string) => `${role}\0${id}`;

/** How many records the suite's catalogue has. A run that decided fewer is a slice, and says so. */
export const CATALOGUE_SIZE = CORE_RECORDS.length;

const CATALOGUE = new Set(CORE_RECORDS.map((record) => requirementRecordKey(record.role, record.id)));

/** The first row that is not a record of the suite's catalogue, in words, or undefined. */
export function catalogueProblem(rows: readonly RecordRow[]): string | undefined {
  const stranger = rows.find((row) => !CATALOGUE.has(requirementRecordKey(row.role, row.id)));
  return stranger ? `the executor reported ${stranger.role} ${stranger.id}, which is not a record of this suite's catalogue` : undefined;
}

/** Every case id the suite has: its own cases and the registered families'. Loaded on first use (it is the whole suite). */
export async function suiteCaseIds(): Promise<ReadonlySet<string>> {
  const [{ ALL_CASES }, { registeredFamilyCaseList }] = await Promise.all([import("../suite.ts"), import("../tests/family-registry.ts")]);
  return new Set([...ALL_CASES.map((testCase) => testCase.caseId), ...registeredFamilyCaseList().map((testCase) => testCase.caseId)]);
}
