// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Migrate a pinned expected file across a change of the result model (docs/design/result-model.md, section 9).
//
//   node --import tsx scripts/migrate-expectations.ts <old-expected> <old-assessment.json> <new-run-dir> [--allow <file>]
//
// The new pinned result is computed from the new run directory by `check-expectations.ts --update`. Every key is then
// compared old to new against the permitted-transition table. The old `records` section does not exist, so the old
// assessment.json supplies each record's old outcome. The script prints a count per transition and fails on any
// transition outside the table that the allowlist does not name. Only when every transition is permitted does it
// write the new expected file over the old one. Deleted after step B2.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

interface AllowEntry {
  readonly from: string;
  readonly key: string;
  /** The state-table row or `fold:<caseId>` that justifies the transition. */
  readonly row: string;
  readonly to: string;
}

type Section = Record<string, string | null>;
type Expected = Partial<Record<string, Section>>;

interface OldRecord {
  readonly outcome: string;
  readonly record: { readonly id: string; readonly level: string };
}

interface OldAssessment {
  readonly outOfScope?: readonly { readonly id: string; readonly role: string }[];
  readonly records: readonly OldRecord[];
}

const [oldExpectedPath, oldAssessmentPath, newRunDir, ...rest] = process.argv.slice(2);
const allowAt = rest.indexOf("--allow");
const allowPath = allowAt >= 0 ? rest[allowAt + 1] : undefined;
if (!(oldExpectedPath && oldAssessmentPath && newRunDir) || (allowAt >= 0 && !allowPath)) {
  throw new Error("usage: migrate-expectations.ts <old-expected> <old-assessment.json> <new-run-dir> [--allow <file>]");
}

const here = fileURLToPath(new URL(".", import.meta.url));
const oldExpected: Expected = JSON.parse(readFileSync(oldExpectedPath, "utf8"));
const oldAssessment: OldAssessment = JSON.parse(readFileSync(oldAssessmentPath, "utf8"));
const allow: readonly AllowEntry[] = allowPath ? JSON.parse(readFileSync(allowPath, "utf8")) : [];
for (const entry of allow) {
  if (!(entry.key && entry.from && entry.to && entry.row)) {
    throw new Error(`An allowlist entry needs key, from, to and row: ${JSON.stringify(entry)}`);
  }
}

/** `<verdict>|<code>`, `n/a|<basis>` or `uncovered|<why>` as the verdict word the table talks about. */
const newWord = (value: string): string => value.split("|")[0] ?? value;

const SHOULD_LEVELS = new Set(["should", "should-not"]);
const UNDECIDED = new Set(["not-run", "inconclusive", "error", "uncovered"]);

/**
 * Whether `oldValue` may become `newValue`. `level` is the record's level where the key is a record, and `old` the
 * old row's outcome when the old row was other-party or an unclaimed role (a not-verified row may become Not
 * applicable only then).
 */
function permitted(oldValue: string, newValue: string, level?: string): boolean {
  const next = newWord(newValue);
  if (oldValue === newValue || oldValue === next) {
    return true;
  }
  switch (oldValue) {
    case "pass":
    case "PASS":
      return false;
    case "fail":
    case "FAIL":
      return next === "warning" && level !== undefined && SHOULD_LEVELS.has(level);
    case "advisory":
      return next === "warning";
    case "not-verified":
    case "UNVERIFIED":
      return UNDECIDED.has(next);
    case "other-party":
      return next === "n/a";
    case "not-tested":
      return next === "uncovered";
    case "optional":
      return next === "uncovered";
    case "not-applicable":
    case "NOT APPLICABLE":
    case "out-of-scope":
      return next === "n/a" || next === "not-applicable";
    default:
      return false;
  }
}

const ABSENT = "(absent)";

interface Tally {
  readonly refused: string[];
  readonly transitions: Map<string, number>;
}

const allowed = (key: string, from: string, to: string) =>
  allow.some((entry) => entry.key === key && entry.from === from && entry.to === to);

const bump = (tally: Tally, label: string) => tally.transitions.set(label, (tally.transitions.get(label) ?? 0) + 1);

/** Whether one section's value may change: the identity gains its version, and an outcome moves only as the table allows. */
function sectionChangeOk(section: string, id: string, from: string, to: string): boolean {
  if (section === "identity") {
    // The suite's own hash moves with every change to it; the assessment version is new in v3.
    return (
      (id === "assessmentVersion" && from === ABSENT && to === "3") ||
      (id === "suiteSha256" && from !== ABSENT && to !== ABSENT)
    );
  }
  return from !== ABSENT && to !== ABSENT && permitted(from, to);
}

function compareSections(newExpected: Expected, tally: Tally) {
  const sections = new Set([...Object.keys(oldExpected), ...Object.keys(newExpected)]);
  sections.delete("records");
  for (const section of sections) {
    const want = oldExpected[section] ?? {};
    const got = newExpected[section] ?? {};
    for (const id of new Set([...Object.keys(want), ...Object.keys(got)])) {
      const from = want[id] ?? ABSENT;
      const to = got[id] ?? ABSENT;
      const key = `${section} ${id}`;
      if (from === to) {
        continue;
      }
      bump(tally, `${section}: ${from} -> ${to}`);
      if (!(allowed(key, from, to) || sectionChangeOk(section, id, from, to))) {
        tally.refused.push(`${key}: ${from} -> ${to}`);
      }
    }
  }
}

/** The old assessment feeds the check of the new records section, so a record's verdict cannot flip silently. */
function compareRecords(newRecords: Section, tally: Tally) {
  const seen = new Set<string>();
  for (const row of oldAssessment.records) {
    const { id } = row.record;
    const to = newRecords[id] ?? ABSENT;
    seen.add(id);
    bump(tally, `records: ${row.outcome} -> ${newWord(to)}`);
    if (to === ABSENT || !(allowed(`records ${id}`, row.outcome, to) || permitted(row.outcome, to, row.record.level))) {
      tally.refused.push(`records ${id}: ${row.outcome} -> ${to}`);
    }
  }
  for (const row of oldAssessment.outOfScope ?? []) {
    const to = newRecords[row.id] ?? ABSENT;
    seen.add(row.id);
    bump(tally, `records: out-of-scope -> ${newWord(to)}`);
    if (to !== `n/a|role:${row.role}` && !allowed(`records ${row.id}`, "out-of-scope", to)) {
      tally.refused.push(`records ${row.id}: out-of-scope -> ${to}`);
    }
  }
  for (const [id, value] of Object.entries(newRecords)) {
    if (!seen.has(id)) {
      tally.refused.push(`records ${id}: ${ABSENT} -> ${value}`);
    }
  }
}

function migrate(newExpected: Expected) {
  const tally: Tally = { refused: [], transitions: new Map() };
  compareSections(newExpected, tally);
  compareRecords(newExpected.records ?? {}, tally);
  for (const [label, count] of [...tally.transitions].sort(([a], [b]) => a.localeCompare(b, "en"))) {
    console.log(`${String(count).padStart(5)}  ${label}`);
  }
  if (tally.refused.length) {
    console.error(`${tally.refused.length} transitions are outside the permitted table and not on the allowlist:`);
    for (const line of tally.refused.slice(0, 50)) {
      console.error(`  ${line}`);
    }
    process.exit(1);
  }
  writeFileSync(oldExpectedPath as string, `${JSON.stringify(newExpected, null, 2)}\n`);
  console.log(`Wrote ${oldExpectedPath}.`);
}

// The new pinned result comes from the same code that checks it.
const scratch = mkdtempSync(join(homedir(), ".tmp", "migrate-expectations-"));
const newPath = join(scratch, "expected.json");
try {
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", join(here, "check-expectations.ts"), newRunDir, newPath, "--update"],
    { encoding: "utf8" }
  );
  if (run.status !== 0) {
    throw new Error(`check-expectations --update failed:\n${run.stderr}`);
  }
  const newExpected: Expected = JSON.parse(readFileSync(newPath, "utf8"));
  migrate(newExpected);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
