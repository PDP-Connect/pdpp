// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Migrate a pinned expected file across a change of the result model (docs/design/result-model.md, section 9).
//
//   node --import tsx scripts/migrate-expectations.ts <old-expected> <old-run-dir> <new-run-dir> [--allow <file>]
//
// The new pinned result is computed from the new run directory by `check-expectations.ts --update`. Every key of every
// section is then compared with the old pinned value by one rule per section. A rule names the only representation
// changes it permits (a word that is now spelled another way, or one old word that is now several typed ones). Anything
// else, such as a verdict that moved, is refused. The `records` section and `governanceByRole` must not change at all.
// The old run directory is read for what the old pinned words cannot say: each case's old cause and blocker, and the
// old assessment, which must equal the new one record for record. Only when every key passes does the script write the
// new expected file over the old one. Deleted after step B2.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Reason } from "../src/report/verdict.ts";
import { keyOf, kindOf, ownerOf } from "../src/report/verdict.ts";
import { requirementById } from "../src/requirements/catalog.ts";

interface AllowEntry {
  readonly from: string;
  readonly key: string;
  /** The state-table row or `fold:<caseId>` that justifies the transition. */
  readonly row: string;
  readonly to: string;
}

type Section = Record<string, string | null>;
type Expected = Partial<Record<string, Section>>;

interface RunCase {
  readonly blockedBy?: string;
  readonly caseId: string;
  readonly cause?: string;
  readonly outcome: string;
  readonly reason?: Reason;
}

interface RunDir {
  readonly assessment: { readonly records: readonly unknown[] };
  readonly cases: readonly RunCase[];
  readonly report: { readonly records?: readonly unknown[] };
  readonly requirements: { readonly records?: readonly unknown[] };
}

const [oldExpectedPath, oldRunDir, newRunDir, ...rest] = process.argv.slice(2);
const allowAt = rest.indexOf("--allow");
const allowPath = allowAt >= 0 ? rest[allowAt + 1] : undefined;
if (!(oldExpectedPath && oldRunDir && newRunDir) || (allowAt >= 0 && !allowPath)) {
  throw new Error("usage: migrate-expectations.ts <old-expected> <old-run-dir> <new-run-dir> [--allow <file>]");
}

const here = fileURLToPath(new URL(".", import.meta.url));
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const oldExpected: Expected = readJson(oldExpectedPath);
const allow: readonly AllowEntry[] = allowPath ? readJson(allowPath) : [];
for (const entry of allow) {
  if (!(entry.key && entry.from && entry.to && entry.row)) {
    throw new Error(`An allowlist entry needs key, from, to and row: ${JSON.stringify(entry)}`);
  }
}

function readRun(dir: string): RunDir {
  const report = readJson(join(dir, "report.json"));
  return {
    report,
    requirements: readJson(join(dir, "requirements.json")),
    assessment: readJson(join(dir, "assessment.json")),
    cases: [...report.requirements.flatMap((row: { cases: RunCase[] }) => row.cases), ...report.clauseCases],
  };
}

const ABSENT = "(absent)";

/** The undecided words: a result that decided nothing about the target. Old Not verified is now one of these. */
const UNDECIDED = ["inconclusive", "not-run", "error", "uncovered"] as const;

/** One representation rule: for each old word, the new words it may be spelled as. */
type Rule = Readonly<Record<string, readonly string[]>>;

const CASE_OUTCOME: Rule = {
  pass: ["pass"],
  fail: ["fail"],
  advisory: ["warning"],
  "not-applicable": ["not-applicable"],
  "not-verified": ["inconclusive", "not-run", "error"],
};
/** A numbered item or a clause: Not verified is the typed undecided word, or Uncovered where no case decides it. */
const ROLLUP: Rule = {
  pass: ["pass"],
  fail: ["fail"],
  advisory: ["warning"],
  "not-applicable": ["not-applicable"],
  "not-verified": UNDECIDED,
};
/** A SHOULD item cannot Fail: a failed one is a Warning. */
const SHOULD_LEVEL: Rule = { ...ROLLUP, fail: ["fail", "warning"] };
/** A clause of a role the target does not claim was `out-of-scope`; it is Not applicable with a role basis. */
const WITH_SCOPE = (rule: Rule): Rule => ({ ...rule, "out-of-scope": ["not-applicable"] });
const SCENARIO: Rule = {
  PASS: ["pass"],
  FAIL: ["fail"],
  "NOT APPLICABLE": ["not-applicable"],
  UNVERIFIED: UNDECIDED,
};
const UNCHANGED: Rule = {};

/**
 * The rule each pinned section follows, by the level of the item the key names. A section with no rule here is refused,
 * so a new section cannot slip through.
 */
function ruleFor(section: string, id: string): Rule | undefined {
  const shouldClause = (clauseId: string) => Object.hasOwn(oldExpected.should ?? {}, clauseId);
  switch (section) {
    case "numbered":
    case "numberedCaseEvidence":
      return requirementById(id)?.level === "should" ? SHOULD_LEVEL : ROLLUP;
    case "cases":
      return CASE_OUTCOME;
    case "must":
      return WITH_SCOPE(ROLLUP);
    case "should":
      return WITH_SCOPE(SHOULD_LEVEL);
    case "byRole":
      return shouldClause(id.slice(id.indexOf("/") + 1)) ? SHOULD_LEVEL : ROLLUP;
    case "scenarios":
      return SCENARIO;
    case "governanceByRole":
    case "records":
      return UNCHANGED;
    default:
      return;
  }
}

function permitted(rule: Rule, from: string, to: string): boolean {
  return from === to || (rule[from]?.includes(to) ?? false);
}

const allowed = (key: string, from: string, to: string) =>
  allow.some((entry) => entry.key === key && entry.from === from && entry.to === to);

interface Tally {
  readonly refused: string[];
  readonly transitions: Map<string, number>;
}

const bump = (tally: Tally, label: string) => tally.transitions.set(label, (tally.transitions.get(label) ?? 0) + 1);

/** The identity gains no new word: the report version moves from 2 to 3 and the suite's own hash moves with every change. */
function identityChangeOk(id: string, from: string, to: string): boolean {
  return (
    (id === "reportVersion" && from === "2" && to === "3") || (id === "suiteSha256" && from !== ABSENT && to !== ABSENT)
  );
}

function compareSections(newExpected: Expected, tally: Tally) {
  const sections = new Set([...Object.keys(oldExpected), ...Object.keys(newExpected)]);
  for (const section of sections) {
    if (section !== "identity" && ruleFor(section, "") === undefined) {
      tally.refused.push(`section ${section}: no migration rule`);
      continue;
    }
    compareKeys(section, oldExpected[section] ?? {}, newExpected[section] ?? {}, tally);
  }
}

/** Every key of one section, old against new, by the rule that section follows. */
function compareKeys(section: string, want: Section, got: Section, tally: Tally) {
  for (const id of new Set([...Object.keys(want), ...Object.keys(got)])) {
    const from = want[id] ?? ABSENT;
    const to = got[id] ?? ABSENT;
    if (from === to) {
      continue;
    }
    const key = `${section} ${id}`;
    bump(tally, `${section}: ${from} -> ${to}`);
    const ok =
      section === "identity"
        ? identityChangeOk(id, from, to)
        : from !== ABSENT && to !== ABSENT && permitted(ruleFor(section, id) ?? UNCHANGED, from, to);
    if (!(ok || allowed(key, from, to))) {
      tally.refused.push(`${key}: ${from} -> ${to}`);
    }
  }
}

/** A case that decided nothing keeps who owns what it lacks: the old cause and blocker are still true of its typed reason. */
function compareCaseReasons(oldCases: readonly RunCase[], newCases: readonly RunCase[], tally: Tally) {
  const now = new Map(newCases.map((row) => [row.caseId, row]));
  for (const before of oldCases) {
    const after = now.get(before.caseId);
    if (!after) {
      tally.refused.push(`case ${before.caseId}: present before, absent now`);
      continue;
    }
    if (before.outcome !== "not-verified") {
      continue;
    }
    const code = after.reason?.code;
    if (!code) {
      tally.refused.push(`case ${before.caseId}: was not-verified, now ${after.outcome} with no typed reason`);
      continue;
    }
    // The old report said `suite` only for a reason the suite owns; everything else it called `target`.
    const owner = ownerOf(code) === "suite" ? "suite" : "target";
    const blocker = kindOf(code) === "blocked-by" ? keyOf(code) : undefined;
    if ((before.cause ?? "target") !== owner || before.blockedBy !== blocker) {
      tally.refused.push(
        `case ${before.caseId}: was cause ${before.cause ?? "target"} blockedBy ${before.blockedBy ?? "-"}, now ${code}`
      );
    }
    bump(tally, `case reasons: cause ${owner}${blocker ? " blocked-by" : ""} -> ${code.split(":")[0]}`);
  }
}

/**
 * The two legacy files read the assessment's record set, not a second one: every record equal, in every file. A record
 * whose body moved between the two runs needs an allowlist entry, keyed `records <id>` (its pinned word moved) or
 * `assessment <id>` (only its reasons or evidence mode moved), so a record cannot change without a stated row.
 */
function compareRecordCohorts(oldRun: RunDir, newRun: RunDir, tally: Tally) {
  const volatile = (text: string) => text.replace(/\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?\s?(?:ms|s)\b/gu, "<t>");
  const stripped = (record: unknown) => volatile(JSON.stringify(record));
  const byId = (records: readonly unknown[]) =>
    new Map(records.map((record) => [(record as { record: { id: string } }).record.id, stripped(record)]));
  const before = byId(oldRun.assessment.records);
  const after = byId(newRun.assessment.records);
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const moved = before.get(id) !== after.get(id);
    const stated = allow.some((entry) => entry.key === `records ${id}` || entry.key === `assessment ${id}`);
    if (moved && !stated) {
      tally.refused.push(`assessment.json record ${id} differs between the old run and the new run`);
    }
  }
  const assessed = newRun.assessment.records;
  const summaries = [newRun.report.records, newRun.requirements.records];
  if (summaries.some((summary) => summary === undefined || summary.length !== assessed.length)) {
    tally.refused.push("report.json and requirements.json must carry one summary for every assessed record");
  }
}

function migrate(newExpected: Expected, oldRun: RunDir, newRun: RunDir) {
  const tally: Tally = { refused: [], transitions: new Map() };
  compareSections(newExpected, tally);
  compareCaseReasons(oldRun.cases, newRun.cases, tally);
  compareRecordCohorts(oldRun, newRun, tally);
  for (const [label, count] of [...tally.transitions].sort(([a], [b]) => a.localeCompare(b, "en"))) {
    console.log(`${String(count).padStart(5)}  ${label}`);
  }
  if (tally.refused.length) {
    console.error(`${tally.refused.length} transitions are outside the permitted rules and not on the allowlist:`);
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
  const newExpected: Expected = readJson(newPath);
  migrate(newExpected, readRun(oldRunDir), readRun(newRunDir));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
