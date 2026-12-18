// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Checks packages/conformance-suite/retired.json, the exclude list for superseded legacy cases.
//
// A retired legacy case stays in the suite. The list names it, names the case or cases that replace it,
// and says which Core records it covered. For each entry this script collects the Core record ids that
// the old case covers and the ids its replacements cover, then reports any record the replacements
// do not cover. An entry whose status begins "not retired" is kept on purpose: it must still fail,
// and its status must name exactly the records that are uncovered.
//
// Usage: node --import tsx scripts/check-retired.ts [path/to/retired.json]
// Exits 1 if any entry fails.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { legacyLinkedRecords } from "../src/report/plan.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { ALL_CASES } from "../src/suite.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

export interface RetiredEntry {
  /** Full id of the old case: `legacy:<caseId>`. */
  readonly retired: string;
  /** Full ids of the replacement cases: `legacy:<caseId>` or `family:<caseId>`. */
  readonly replacedBy: readonly string[];
  /** One sentence: why the old case is superseded. */
  readonly reason: string;
  /** Core record ids the old case covered, as this script computes them. */
  readonly records: readonly string[];
  /** Present only on an entry kept out of the retirement: `not retired: record <id> uncovered`. */
  readonly status?: string;
}

export interface EntryVerdict {
  readonly retired: string;
  readonly replacedBy: readonly string[];
  readonly oldRecords: readonly string[];
  readonly coveredRecords: readonly string[];
  readonly uncovered: readonly string[];
  readonly problems: readonly string[];
  readonly verdict: "PASS" | "FAIL";
}

const NOT_RETIRED = /^not retired\b/;
const UNCOVERED_STATUS = /record (\S+) uncovered/g;

const CORE_IDS = new Set(CORE_RECORDS.map(({ id }) => id));
const LEGACY_LINKS = legacyLinkedRecords([...new Set(CORE_RECORDS.map(({ role }) => role))]);
const LEGACY_CASES = new Map(ALL_CASES.map((entry) => [entry.caseId, entry]));
const FAMILY_RECORDS = new Map<string, Set<string>>();
for (const testCase of registeredFamilyCaseList()) {
  const records = FAMILY_RECORDS.get(testCase.caseId) ?? new Set<string>();
  for (const record of testCase.requirements) records.add(record.id);
  FAMILY_RECORDS.set(testCase.caseId, records);
}

/** Splits `legacy:<id>` or `family:<id>`; a trailing `@<record>` on a plan id names one record and is dropped. */
function parseId(fullId: string): { readonly kind: "legacy" | "family"; readonly caseId: string } | undefined {
  const match = /^(legacy|family):(.+)$/.exec(fullId);
  if (!match) return undefined;
  const [, kind, rest] = match;
  const caseId = (rest ?? "").replace(/@[^@/]+$/, "");
  return { kind: kind as "legacy" | "family", caseId };
}

/** The Core record ids a case covers: its legacy record links plus its own requirement, or its family record list. */
function recordsOf(fullId: string): { readonly known: boolean; readonly records: ReadonlySet<string> } {
  const parsed = parseId(fullId);
  if (!parsed) return { known: false, records: new Set() };
  if (parsed.kind === "family") {
    const records = FAMILY_RECORDS.get(parsed.caseId);
    return { known: records !== undefined, records: records ?? new Set() };
  }
  const entry = LEGACY_CASES.get(parsed.caseId);
  if (!entry) return { known: false, records: new Set() };
  const records = new Set((LEGACY_LINKS.get(parsed.caseId) ?? []).map(({ id }) => id));
  const own = entry.requirementId ?? entry.clauseId;
  if (own !== undefined && CORE_IDS.has(own)) records.add(own);
  return { known: true, records };
}

const sorted = (values: Iterable<string>) => [...new Set(values)].sort((a, b) => a.localeCompare(b));

/** Judges one entry. Pure: takes the entry, returns the verdict and every problem it finds. */
export function checkEntry(entry: RetiredEntry): EntryVerdict {
  const problems: string[] = [];
  const old = recordsOf(entry.retired);
  if (!old.known) problems.push(`no legacy case ${entry.retired} exists in the suite`);
  const covered = new Set<string>();
  for (const replacement of entry.replacedBy) {
    const found = recordsOf(replacement);
    if (!found.known) problems.push(`no case ${replacement} exists in the suite`);
    for (const record of found.records) covered.add(record);
  }
  if (entry.replacedBy.length === 0) problems.push("replacedBy names no replacement");
  if (old.records.size === 0) problems.push("the old case covers no Core record");

  const uncovered = sorted([...old.records].filter((record) => !covered.has(record)));
  const oldRecords = sorted(old.records);
  if (!isSameList(oldRecords, sorted(entry.records))) {
    problems.push(`records field [${sorted(entry.records).join(", ")}] differs from the registry [${oldRecords.join(", ")}]`);
  }

  if (entry.status !== undefined && NOT_RETIRED.test(entry.status)) {
    // Kept on purpose: the status must name exactly the uncovered records, and the entry still fails.
    if (old.records.size === 0) {
      problems.push(`not retired: the registry links no Core record to ${entry.retired}, so coverage cannot be shown`);
      return verdictOf(entry, oldRecords, covered, uncovered, problems);
    }
    const declared = sorted([...entry.status.matchAll(UNCOVERED_STATUS)].map((match) => match[1] ?? ""));
    if (!isSameList(declared, uncovered)) {
      problems.push(`status names [${declared.join(", ")}] uncovered but the replacements leave [${uncovered.join(", ")}]`);
    }
    if (uncovered.length === 0) problems.push("status says not retired, but every record is covered");
    problems.push(...(uncovered.length > 0 ? [`not retired: ${uncovered.join(", ")} uncovered`] : []));
    return verdictOf(entry, oldRecords, covered, uncovered, problems);
  }

  for (const record of uncovered) problems.push(`record ${record} uncovered by the replacement`);
  return verdictOf(entry, oldRecords, covered, uncovered, problems);
}

function verdictOf(
  entry: RetiredEntry,
  oldRecords: readonly string[],
  covered: ReadonlySet<string>,
  uncovered: readonly string[],
  problems: readonly string[]
): EntryVerdict {
  return {
    retired: entry.retired,
    replacedBy: entry.replacedBy,
    oldRecords,
    coveredRecords: sorted(covered),
    uncovered,
    problems,
    verdict: problems.length === 0 ? "PASS" : "FAIL",
  };
}

function isSameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function checkRetired(entries: readonly RetiredEntry[]): readonly EntryVerdict[] {
  return entries.map(checkEntry);
}

function main(path: string): number {
  const entries = JSON.parse(readFileSync(path, "utf8")) as RetiredEntry[];
  const verdicts = checkRetired(entries);
  for (const result of verdicts) {
    const replacements = result.replacedBy.join(" + ");
    const detail = result.verdict === "PASS" ? "" : ` :: ${result.problems.join("; ")}`;
    console.log(`${result.verdict} ${result.retired} -> ${replacements} [records: ${result.oldRecords.join(", ")}]${detail}`);
  }
  const failed = verdicts.filter(({ verdict }) => verdict === "FAIL").length;
  console.log(`${verdicts.length - failed}/${verdicts.length} PASS`);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const here = dirname(fileURLToPath(import.meta.url));
  process.exitCode = main(process.argv[2] ?? join(here, "..", "retired.json"));
}
