// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Scoreboard for a single-folder or parallel conformance run.
// Reads assessment.json, evidence/manifest.json and evidence/private/results.json,
// either directly or from the slots listed by measure.json.
// Prints three numbers, outcomes by test style, open tests grouped by reason,
// legacy tests with no requirement, and requirements with no test. It can also
// check an expected-results file (exit 1 on any flag) or write a fresh one.
// Node built-ins only. Run from packages/conformance-suite:
//   node --import tsx scripts/scoreboard.ts <results-dir> [options]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { hashCases } from "./test-source-hash.ts";

type Reason = { code?: string; text?: string };

type Receipt = { caseId: string; kind: string; outcome: string };

type ResultsFile = {
  runs?: unknown;
  receipts: Receipt[];
  legacy: { caseId: string; reason?: Reason }[];
  family: { caseId: string; results?: { reason?: Reason }[] }[];
};

type RequirementRecord = {
  state: string;
  caseIds?: string[];
  record: { id: string; evidenceMethod?: string };
};

type AssessmentFile = {
  records: RequirementRecord[];
  signedStatements?: unknown[];
};

type ManifestFile = { commandMode?: unknown };

type MeasureSlot = { slot: number; exitCode?: unknown; void?: unknown };

type MeasureFile = { void?: unknown; failed?: unknown; slots?: (MeasureSlot | null)[] };

type RunInput = {
  assessment: AssessmentFile;
  results: ResultsFile;
  commandMode: unknown;
  runs: number | null;
  partialReasons: string[];
};

type ExpectedEntry = {
  test: string;
  "expected-result": string;
  comment?: string;
  "second-review"?: unknown;
};

type TestRow = {
  id: string;
  style: string;
  outcome: string;
  reason: Reason | undefined;
};

type Flag = {
  kind: "missing" | "differs";
  test: string;
  expected: string | undefined;
  actual: string;
};

type OpenGroup = { reason: string; tests: string[]; example: string };

type StyleRow = { style: string; counts: Record<string, number>; total: number };

type Numbers = {
  N1: { finishedAndPromoted: number; of: number };
  N2: { mapped: number; fullyChecked: number; partlyChecked: number; of: number; uncovered: number };
  N3: { secondReviewed: number; of: number; expectedFile: string | null };
};

type Promotion = {
  test: string;
  partial: boolean;
  unchecked: string;
  coreLines: unknown;
  reviewerFamily: string | undefined;
  makerFamily: string | undefined;
  sourceHash: string | undefined;
  sourceHashScope: string | undefined;
};

type RefusedPromotion = { test: string; reason: string };

type StalePromotion = { test: string; recorded: string; current: string | null };

type UncheckedPart = { test: string; coreLines: unknown; unchecked: string };

type Report = {
  source: string;
  commandMode: unknown;
  runs: number | null;
  tests: number;
  partialReasons: string[];
  numbers: Numbers | null;
  uncheckedParts: UncheckedPart[];
  refusedPromotions: RefusedPromotion[];
  stalePromotions: StalePromotion[];
  outcomeColumns: string[];
  styles: StyleRow[];
  open: OpenGroup[];
  legacyWithoutRequirement: { test: string; outcome: string }[];
  selectedWithoutTest: string[];
  expected: { file: string; flags: Flag[] } | null;
  written: string[];
};

type Options = {
  help: boolean;
  resultsDir: string;
  json: boolean;
  promotions: string;
  suite: string;
  expected: string | undefined;
  writeExpected: string | undefined;
  lanes: string | undefined;
};

class CliError extends Error {}

const FINISHED = new Set(["pass", "fail", "warning", "not-applicable"]);
const OPEN = new Set(["not-run", "inconclusive", "error"]);
// Expected-results check, part (a): these outcomes need an entry in the file.
const MUST_LIST = new Set(["fail", "warning", "not-run", "inconclusive", "error"]);
// --write-expected leaves these outcomes out of the file.
const NOT_LISTED = new Set(["pass", "not-applicable"]);
const OUTCOME_ORDER = [
  "pass",
  "fail",
  "warning",
  "not-applicable",
  "not-run",
  "inconclusive",
  "error",
];
const STYLE_ORDER = ["legacy", "family"];
const DEFAULT_PROMOTIONS = join(import.meta.dirname, "..", "promotion", "promoted.json");

const DEFAULT_SUITE = join(import.meta.dirname, "..");

const USAGE = `usage: node --import tsx scripts/scoreboard.ts <results-dir> [options]

  --json                  print the same content as JSON
  --promotions FILE       promotion record (default: promotion/promoted.json in this package)
  --suite DIR             suite tree to hash promoted tests against (default: this package)
  --expected FILE         check outcomes against an expected-results file; exit 1 on any flag
  --write-expected FILE   write an expected-results file from this run (keeps reviewed comments)
  --lanes FILE            write the open tests grouped by reason as JSON
  --help                  show this text`;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    help: false,
    resultsDir: "",
    json: false,
    promotions: DEFAULT_PROMOTIONS,
    suite: DEFAULT_SUITE,
    expected: undefined,
    writeExpected: undefined,
    lanes: undefined,
  };
  let i = 0;
  const takeValue = (flag: string): string => {
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new CliError(`${flag} needs a file name (see --help)`);
    }
    i += 1;
    return next;
  };
  for (; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--promotions") {
      opts.promotions = takeValue(arg);
    } else if (arg === "--suite") {
      opts.suite = takeValue(arg);
    } else if (arg === "--expected") {
      opts.expected = takeValue(arg);
    } else if (arg === "--write-expected") {
      opts.writeExpected = takeValue(arg);
    } else if (arg === "--lanes") {
      opts.lanes = takeValue(arg);
    } else if (arg.startsWith("-")) {
      throw new CliError(`unknown option ${arg} (see --help)`);
    } else if (opts.resultsDir === "") {
      opts.resultsDir = arg;
    } else {
      throw new CliError(`unexpected argument ${arg} (see --help)`);
    }
  }
  if (!opts.help && opts.resultsDir === "") {
    throw new CliError("missing <results-dir> (see --help)");
  }
  return opts;
}

function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (error) {
    throw new CliError(`cannot read or parse ${path}: ${errorMessage(error)}`);
  }
}

function hasStringField(value: unknown, field: string): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>)[field] === "string"
  );
}

function readExpectedFile(path: string): ExpectedEntry[] {
  const entries = readJson<unknown>(path);
  if (
    !Array.isArray(entries) ||
    !entries.every((e) => hasStringField(e, "test") && hasStringField(e, "expected-result"))
  ) {
    throw new CliError(
      `${path} must be a JSON array of {"test", "expected-result", ...} objects`,
    );
  }
  return entries as ExpectedEntry[];
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

// Maker is not the judge: a row counts only when both families are recorded and differ.
function refusal(p: Promotion): string | null {
  if (p.reviewerFamily === undefined || p.makerFamily === undefined) {
    const missing = [p.reviewerFamily === undefined ? "reviewerFamily" : "", p.makerFamily === undefined ? "makerFamily" : ""];
    return `missing ${missing.filter((m) => m !== "").join(" and ")}`;
  }
  return p.reviewerFamily === p.makerFamily
    ? `reviewer and maker are both ${p.reviewerFamily}`
    : null;
}

// A promotion is for the test as reviewed: drop rows whose source hash is missing or no longer matches.
function splitPromotions(
  list: Promotion[],
  suite: string,
): { valid: Promotion[]; refused: RefusedPromotion[]; stale: StalePromotion[] } {
  const refused: RefusedPromotion[] = [];
  const family = list.filter((p) => {
    const reason = refusal(p);
    if (reason !== null) {
      refused.push({ test: p.test, reason });
    }
    return reason === null;
  });
  const current = family.length === 0 ? {} : hashCases(suite, family.map((p) => p.test));
  const valid: Promotion[] = [];
  const stale: StalePromotion[] = [];
  for (const p of family) {
    const now = current[p.test]?.hash ?? null;
    if (p.sourceHash !== undefined && p.sourceHash === now) {
      valid.push(p);
    } else {
      stale.push({ test: p.test, recorded: p.sourceHash ?? "(none)", current: now });
    }
  }
  return { valid, refused, stale };
}

function readPromotions(path: string): Promotion[] {
  const entries = readJson<unknown>(path);
  if (!Array.isArray(entries) || !entries.every((e) => hasStringField(e, "test"))) {
    throw new CliError(`${path} must be a JSON array of {"test", ...} objects`);
  }
  return entries.map((e) => {
    const entry = e as {
      test: string;
      partial?: unknown;
      unchecked?: unknown;
      coreLines?: unknown;
      reviewerFamily?: unknown;
      makerFamily?: unknown;
      sourceHash?: unknown;
      sourceHashScope?: unknown;
    };
    const partial = entry.partial === true;
    if (partial && !isNonEmpty(entry.unchecked)) {
      throw new CliError(`${path}: partial test ${entry.test} needs an "unchecked" phrase`);
    }
    return {
      test: entry.test,
      partial,
      unchecked: typeof entry.unchecked === "string" ? entry.unchecked : "",
      coreLines: entry.coreLines ?? [],
      reviewerFamily: stringOrUndefined(entry.reviewerFamily),
      makerFamily: stringOrUndefined(entry.makerFamily),
      sourceHash: stringOrUndefined(entry.sourceHash),
      sourceHashScope: stringOrUndefined(entry.sourceHashScope),
    };
  });
}

// A requirement is fully checked when some mapped, finished, promoted test is not
// partial (or a signed statement names it). It is partly checked when it has mapped,
// finished, promoted tests and every one of them is partial. The two never merge.
function checkLevel(
  r: RequirementRecord,
  signedIds: Set<string>,
  finishedIds: Set<string>,
  promotions: Map<string, Promotion>,
): "full" | "partial" | "none" {
  if (r.record.evidenceMethod === "signed-statement" && signedIds.has(r.record.id)) {
    return "full";
  }
  const hits = (r.caseIds ?? [])
    .map(caseIdOf)
    .filter((id) => finishedIds.has(id) && promotions.has(id))
    .map((id) => promotions.get(id) as Promotion);
  if (hits.some((p) => !p.partial)) {
    return "full";
  }
  return hits.length > 0 ? "partial" : "none";
}

// Receipt ids read "legacy:<caseId>" or "family:<caseId>".
function loadTests(results: ResultsFile): TestRow[] {
  const reasonById = new Map<string, Reason | undefined>();
  for (const entry of results.legacy) {
    reasonById.set(`legacy:${entry.caseId}`, entry.reason);
  }
  for (const entry of results.family) {
    reasonById.set(
      `family:${entry.caseId}`,
      (entry.results ?? []).find((r) => r.reason)?.reason,
    );
  }
  return results.receipts.map((receipt) => ({
    id: receipt.caseId,
    style: receipt.kind,
    outcome: receipt.outcome,
    reason: reasonById.get(receipt.caseId),
  }));
}

// Record caseIds read "<caseId>@<recordId>". The part before "@" is the case id.
function caseIdOf(key: string): string {
  const at = key.indexOf("@");
  return at === -1 ? key : key.slice(0, at);
}

function bareTestId(id: string): string {
  return id.replace(/^(legacy|family):/u, "");
}

// A signed statement counts for the requirement whose id it names in recordId,
// requirementId or record.id. A statement that names no requirement counts for none.
function namedRequirementIds(statements: unknown[]): Set<string> {
  const ids = new Set<string>();
  for (const statement of statements) {
    if (typeof statement !== "object" || statement === null) {
      continue;
    }
    const { recordId, requirementId, record } = statement as Record<string, unknown>;
    const nestedId =
      typeof record === "object" && record !== null
        ? (record as Record<string, unknown>).id
        : undefined;
    for (const id of [recordId, requirementId, nestedId]) {
      if (typeof id === "string") {
        ids.add(id);
      }
    }
  }
  return ids;
}

function isNonEmpty(value: unknown): boolean {
  if (value === undefined || value === null || value === false) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim() !== "";
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === "object") {
    return Object.keys(value).length > 0;
  }
  return true;
}

function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

function outcomeColumns(tests: TestRow[]): string[] {
  const extra = [...new Set(tests.map((t) => t.outcome))]
    .filter((o) => !OUTCOME_ORDER.includes(o))
    .sort();
  return [...OUTCOME_ORDER, ...extra];
}

function styleRows(tests: TestRow[], columns: string[]): StyleRow[] {
  const seen = [...new Set(tests.map((t) => t.style))];
  const styles = [
    ...STYLE_ORDER.filter((s) => seen.includes(s)),
    ...seen.filter((s) => !STYLE_ORDER.includes(s)).sort(),
  ];
  const row = (style: string, members: TestRow[]): StyleRow => {
    const counts: Record<string, number> = {};
    for (const column of columns) {
      counts[column] = 0;
    }
    for (const t of members) {
      counts[t.outcome] = (counts[t.outcome] ?? 0) + 1;
    }
    return { style, counts, total: members.length };
  };
  return [
    ...styles.map((s) => row(s, tests.filter((t) => t.style === s))),
    row("total", tests),
  ];
}

function openGroups(tests: TestRow[]): OpenGroup[] {
  const byReason = new Map<string, { tests: string[]; example: string }>();
  for (const t of tests) {
    if (!OPEN.has(t.outcome)) {
      continue;
    }
    const reason = t.reason?.code || "(no reason)";
    const text = oneLine(t.reason?.text ?? "");
    const group = byReason.get(reason) ?? { tests: [], example: "" };
    if (group.example === "" && text !== "") {
      group.example = text.slice(0, 120);
    }
    group.tests.push(t.id);
    byReason.set(reason, group);
  }
  return [...byReason]
    .map(([reason, g]) => ({ reason, tests: g.tests, example: g.example }))
    .sort(
      (a, b) =>
        b.tests.length - a.tests.length ||
        (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0),
    );
}

// Part (a): a test that needs an entry has none, or its entry names another result.
// Part (b): an entry whose result differs from the actual outcome. A test that is
// not in the run has the outcome "absent".
function checkExpected(tests: TestRow[], entries: ExpectedEntry[]): Flag[] {
  const actual = new Map<string, string>(tests.map((t): [string, string] => [t.id, t.outcome]));
  const listed = new Set(entries.map((e) => e.test));
  const flags: Flag[] = [];
  for (const t of tests) {
    if (MUST_LIST.has(t.outcome) && !listed.has(t.id)) {
      flags.push({ kind: "missing", test: t.id, expected: undefined, actual: t.outcome });
    }
  }
  for (const e of entries) {
    const outcome = actual.get(e.test) ?? "absent";
    if (outcome !== e["expected-result"]) {
      flags.push({
        kind: "differs",
        test: e.test,
        expected: e["expected-result"],
        actual: outcome,
      });
    }
  }
  return flags;
}

// One entry per test that is neither pass nor not-applicable, sorted by test id.
// A reviewed comment and second review carry over only while the outcome is unchanged.
function expectedEntries(tests: TestRow[], previous: ExpectedEntry[]): ExpectedEntry[] {
  const before = new Map<string, ExpectedEntry>(
    previous.map((e): [string, ExpectedEntry] => [e.test, e]),
  );
  const entries: ExpectedEntry[] = [];
  for (const t of tests) {
    if (NOT_LISTED.has(t.outcome)) {
      continue;
    }
    const old = before.get(t.id);
    const kept = old !== undefined && old["expected-result"] === t.outcome ? old : undefined;
    const reviewedComment = kept?.comment;
    const entry: ExpectedEntry = {
      test: t.id,
      "expected-result": t.outcome,
      comment: reviewedComment ? reviewedComment : cut(oneLine(t.reason?.text ?? ""), 160),
    };
    if (kept !== undefined && "second-review" in kept) {
      entry["second-review"] = kept["second-review"];
    }
    entries.push(entry);
  }
  return entries.sort((a, b) => (a.test < b.test ? -1 : a.test > b.test ? 1 : 0));
}

function renderTable(headers: string[], rows: string[][]): string[] {
  const widths = headers.map((h, col) =>
    Math.max(h.length, ...rows.map((row) => (row[col] ?? "").length)),
  );
  const line = (cells: string[]): string =>
    cells
      .map((cell, col) =>
        col === 0 ? cell.padEnd(widths[col] ?? 0) : cell.padStart(widths[col] ?? 0),
      )
      .join("  ");
  return [line(headers), ...rows.map(line)];
}

function renderText(r: Report): string[] {
  const lines: string[] = [];
  const perStyle = r.styles
    .filter((s) => s.style !== "total")
    .map((s) => `${s.style} ${s.total}`)
    .join(", ");
  lines.push(`Scoreboard for ${r.source}`);
  lines.push(
    `Mode: commandMode ${JSON.stringify(r.commandMode)}, ${r.runs ?? "no"} run(s), ${r.tests} tests (${perStyle})`,
  );
  lines.push("");
  if (r.numbers === null) {
    lines.push("PARTIAL RUN: no scoreboard numbers");
    for (const reason of r.partialReasons) {
      lines.push(`  ${reason}`);
    }
  } else {
    const { N1, N2, N3 } = r.numbers;
    lines.push(
      `N1  finished and listed in the promotion record: ${N1.finishedAndPromoted} of ${N1.of}`,
    );
    lines.push(
      `N2  selected requirements with a test or signed statement: ${N2.mapped} of ${N2.of}`,
    );
    lines.push(
      `    checked by a promoted finished test: fully ${N2.fullyChecked}, partly ${N2.partlyChecked}`,
    );
    lines.push(`    uncovered requirements (outside the ratio): ${N2.uncovered}`);
    const note = N3.expectedFile === null ? " (no --expected file)" : "";
    lines.push(
      `N3  fail or warning tests with a second review: ${N3.secondReviewed} of ${N3.of}${note}`,
    );
  }

  if (r.uncheckedParts.length > 0) {
    lines.push("");
    lines.push("Unchecked parts of partial promoted tests");
    lines.push(
      ...renderTable(
        ["test", "core lines", "unchecked"],
        r.uncheckedParts.map((u) => [u.test, JSON.stringify(u.coreLines), u.unchecked]),
      ),
    );
  }

  if (r.refusedPromotions.length > 0) {
    lines.push("");
    lines.push(`Refused promotions (maker is not the judge): ${r.refusedPromotions.length}`);
    lines.push(
      ...renderTable(["test", "reason"], r.refusedPromotions.map((x) => [x.test, x.reason])),
    );
  }
  if (r.stalePromotions.length > 0) {
    lines.push("");
    lines.push(`Stale promotions (back to review): ${r.stalePromotions.length}`);
    lines.push(
      ...renderTable(
        ["test", "recorded hash", "current hash"],
        r.stalePromotions.map((x) => [x.test, x.recorded.slice(0, 12), x.current?.slice(0, 12) ?? "(test not found)"]),
      ),
    );
  }

  lines.push("");
  lines.push("Tests by style and outcome");
  lines.push(
    ...renderTable(
      ["style", ...r.outcomeColumns, "total"],
      r.styles.map((row) => [
        row.style,
        ...r.outcomeColumns.map((c) => String(row.counts[c] ?? 0)),
        String(row.total),
      ]),
    ),
  );

  const openTotal = r.open.reduce((n, g) => n + g.tests.length, 0);
  lines.push("");
  lines.push(
    `Open tests (not-run, inconclusive, error): ${openTotal} in ${r.open.length} reason groups, biggest first`,
  );
  for (const g of r.open) {
    lines.push(`  ${String(g.tests.length).padStart(4)}  ${g.reason}`);
    lines.push(`        e.g. ${g.example || "(no reason text)"}`);
    for (const id of g.tests) {
      lines.push(`        ${id}`);
    }
  }

  lines.push("");
  lines.push(`Legacy tests with no requirement: ${r.legacyWithoutRequirement.length}`);
  for (const t of r.legacyWithoutRequirement) {
    lines.push(`  ${t.test}  ${t.outcome}`);
  }

  lines.push("");
  lines.push(`Selected requirements with no test: ${r.selectedWithoutTest.length}`);
  for (const id of r.selectedWithoutTest) {
    lines.push(`  ${id}`);
  }

  if (r.expected !== null) {
    const count = r.expected.flags.length;
    lines.push("");
    lines.push(
      `Expected results (${r.expected.file}): ${count === 0 ? "no flags" : `${count} flags`}`,
    );
    for (const f of r.expected.flags) {
      lines.push(
        f.kind === "missing"
          ? `  missing  ${f.test}  actual=${f.actual}`
          : `  differs  ${f.test}  expected=${f.expected} actual=${f.actual}`,
      );
    }
  }

  for (const w of r.written) {
    lines.push("");
    lines.push(w);
  }
  return lines;
}

function readParallelRun(dir: string, measure: MeasureFile): RunInput {
  const partialReasons: string[] = [];
  if (measure.void !== false || measure.failed !== false) {
    partialReasons.push(
      `measure.json requires void=false and failed=false; got void=${JSON.stringify(measure.void ?? null)}, failed=${JSON.stringify(measure.failed ?? null)}`,
    );
  }
  const slots = Array.isArray(measure.slots) ? measure.slots : [];
  if (slots.length === 0) {
    partialReasons.push("measure.json has no slots");
  }

  const records = new Map<
    string,
    { first: RequirementRecord; states: Map<string, string>; caseIds: Set<string> }
  >();
  const signedStatements: unknown[] = [];
  const statementIds = new Set<string>();
  const slotIds = new Set<number>();
  const mergedPath = join(dir, "run", "evidence", "private", "results.json");
  const hasMergedResults = existsSync(mergedPath);
  const slotResults: ResultsFile[] = [];
  for (const slot of slots) {
    if (slot === null || !Number.isSafeInteger(slot.slot) || slot.slot < 0) {
      partialReasons.push("measure.json has an invalid slot number");
      continue;
    }
    const label = `slot-${slot.slot}`;
    if (slotIds.has(slot.slot)) {
      partialReasons.push(`${label}: duplicate entry in measure.json`);
      continue;
    }
    slotIds.add(slot.slot);
    if (slot.exitCode !== 0 || slot.void !== false) {
      partialReasons.push(
        `${label}: requires exitCode=0 and void=false; got exitCode=${JSON.stringify(slot.exitCode ?? null)}, void=${JSON.stringify(slot.void ?? null)}`,
      );
    }
    const runDir = join(dir, label, "run");
    const manifestPath = join(runDir, "evidence", "manifest.json");
    if (!existsSync(manifestPath)) {
      partialReasons.push(`${label}: missing evidence/manifest.json`);
    } else {
      const { commandMode } = readJson<ManifestFile>(manifestPath);
      if (commandMode !== "group" && commandMode !== "full-suite") {
        partialReasons.push(
          `${label}: evidence/manifest.json commandMode is ${JSON.stringify(commandMode ?? null)}, not "group" or "full-suite"`,
        );
      }
    }
    if (!hasMergedResults) {
      const path = join(runDir, "evidence", "private", "results.json");
      if (existsSync(path)) {
        slotResults.push(readJson<ResultsFile>(path));
      } else {
        partialReasons.push(`${label}: missing evidence/private/results.json`);
      }
    }

    const assessmentPath = join(runDir, "assessment.json");
    if (!existsSync(assessmentPath)) {
      partialReasons.push(`${label}: missing assessment.json`);
      continue;
    }
    const assessment = readJson<AssessmentFile>(assessmentPath);
    for (const row of assessment.records) {
      const id = row.record.id;
      let record = records.get(id);
      if (record === undefined) {
        record = { first: row, states: new Map(), caseIds: new Set() };
        records.set(id, record);
      }
      if (!record.states.has(row.state)) {
        record.states.set(row.state, label);
      }
      for (const caseId of row.caseIds ?? []) {
        record.caseIds.add(caseId);
      }
    }
    for (const statement of assessment.signedStatements ?? []) {
      if (hasStringField(statement, "id")) {
        const { id } = statement as { id: string };
        if (statementIds.has(id)) {
          continue;
        }
        statementIds.add(id);
      }
      signedStatements.push(statement);
    }
  }

  const mergedRecords = [...records].map(([id, { first, states, caseIds }]) => {
    const state = states.has("selected") ? "selected" : first.state;
    if (state !== "selected" && states.size > 1) {
      const disagreement = [...states].map(([value, label]) => `${label}=${value}`).join(", ");
      partialReasons.push(`record ${id}: conflicting slot states (${disagreement}); using ${state}`);
    }
    return { ...first, state, caseIds: [...caseIds] };
  });
  const results = hasMergedResults
    ? readJson<ResultsFile>(mergedPath)
    : {
        receipts: slotResults.flatMap((slot) => slot.receipts),
        legacy: slotResults.flatMap((slot) => slot.legacy),
        family: slotResults.flatMap((slot) => slot.family),
      };
  return {
    assessment: { records: mergedRecords, signedStatements },
    results,
    commandMode: partialReasons.length === 0 ? "full-suite" : "parallel",
    runs: 1,
    partialReasons,
  };
}

function readRun(dir: string): RunInput {
  const measurePath = join(dir, "measure.json");
  if (existsSync(measurePath)) {
    return readParallelRun(dir, readJson<MeasureFile>(measurePath));
  }

  const assessment = readJson<AssessmentFile>(join(dir, "assessment.json"));
  const manifest = readJson<ManifestFile>(join(dir, "evidence", "manifest.json"));
  const results = readJson<ResultsFile>(join(dir, "evidence", "private", "results.json"));
  const partialReasons: string[] = [];
  if (manifest.commandMode !== "full-suite") {
    partialReasons.push(
      `evidence/manifest.json commandMode is ${JSON.stringify(manifest.commandMode ?? null)}, not "full-suite"`,
    );
  }
  const runs = Array.isArray(results.runs) ? results.runs.length : null;
  if (runs !== 1) {
    partialReasons.push(
      `results.json runs has ${runs === null ? "no list" : `${runs} entries`}, not 1`,
    );
  }
  return { assessment, results, commandMode: manifest.commandMode ?? null, runs, partialReasons };
}

function run(argv: string[]): number {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  const dir = opts.resultsDir;
  const { assessment, results, commandMode, runs, partialReasons } = readRun(dir);
  const recordedPromotions = readPromotions(opts.promotions);
  const { valid: promotionList, refused: refusedPromotions, stale: stalePromotions } =
    splitPromotions(recordedPromotions, opts.suite);
  const promoted = new Set(promotionList.map((p) => p.test));
  const promotionByBareId = new Map(promotionList.map((p) => [bareTestId(p.test), p]));
  const expected =
    opts.expected === undefined ? undefined : readExpectedFile(opts.expected);

  const tests = loadTests(results);
  const columns = outcomeColumns(tests);
  const styles = styleRows(tests, columns);
  const groups = openGroups(tests);

  const requirements = assessment.records;
  const selected = requirements.filter((r) => r.state === "selected");
  const uncovered = requirements.filter((r) => r.state === "uncovered").length;
  const signedIds = namedRequirementIds(assessment.signedStatements ?? []);
  const finishedIds = new Set(
    tests.filter((t) => FINISHED.has(t.outcome)).map((t) => bareTestId(t.id)),
  );
  const mappedCount = selected.filter(
    (r) =>
      (r.caseIds ?? []).length > 0 ||
      (r.record.evidenceMethod === "signed-statement" && signedIds.has(r.record.id)),
  ).length;
  const levels = selected.map((r) => checkLevel(r, signedIds, finishedIds, promotionByBareId));
  const fullyChecked = levels.filter((l) => l === "full").length;
  const partlyChecked = levels.filter((l) => l === "partial").length;
  const uncheckedParts: UncheckedPart[] = promotionList
    .filter((p) => p.partial && finishedIds.has(bareTestId(p.test)))
    .map((p) => ({ test: p.test, coreLines: p.coreLines, unchecked: p.unchecked }));
  const mapped = new Set(selected.flatMap((r) => (r.caseIds ?? []).map(caseIdOf)));
  const selectedWithoutTest = selected
    .filter((r) => (r.caseIds ?? []).length === 0)
    .map((r) => r.record.id);
  const legacyWithoutRequirement = tests
    .filter((t) => t.style === "legacy" && !mapped.has(bareTestId(t.id)))
    .map((t) => ({ test: t.id, outcome: t.outcome }));

  const failOrWarning = tests.filter((t) => t.outcome === "fail" || t.outcome === "warning");
  const listed = new Map<string, ExpectedEntry>(
    (expected ?? []).map((e): [string, ExpectedEntry] => [e.test, e]),
  );
  const flags: Flag[] = expected === undefined ? [] : checkExpected(tests, expected);

  const numbers: Numbers | null =
    partialReasons.length > 0
      ? null
      : {
          N1: {
            finishedAndPromoted: tests.filter(
              (t) => FINISHED.has(t.outcome) && promoted.has(t.id),
            ).length,
            of: tests.length,
          },
          N2: { mapped: mappedCount, fullyChecked, partlyChecked, of: selected.length, uncovered },
          N3: {
            secondReviewed:
              expected === undefined
                ? 0
                : failOrWarning.filter((t) => isNonEmpty(listed.get(t.id)?.["second-review"]))
                    .length,
            of: failOrWarning.length,
            expectedFile: opts.expected ?? null,
          },
        };

  const written: string[] = [];
  if (opts.lanes !== undefined) {
    writeFileSync(opts.lanes, `${JSON.stringify(groups, null, 2)}\n`);
    written.push(`Wrote open tests grouped by reason to ${opts.lanes}`);
  }
  if (opts.writeExpected !== undefined) {
    const previous = existsSync(opts.writeExpected)
      ? readExpectedFile(opts.writeExpected)
      : [];
    const entries = expectedEntries(tests, previous);
    writeFileSync(opts.writeExpected, `${JSON.stringify(entries, null, 2)}\n`);
    written.push(`Wrote ${entries.length} expected-results entries to ${opts.writeExpected}`);
  }

  const report: Report = {
    source: dir,
    commandMode,
    runs,
    tests: tests.length,
    partialReasons,
    numbers,
    uncheckedParts,
    refusedPromotions,
    stalePromotions,
    outcomeColumns: columns,
    styles,
    open: groups,
    legacyWithoutRequirement,
    selectedWithoutTest,
    expected: opts.expected === undefined ? null : { file: opts.expected, flags },
    written,
  };
  console.log(opts.json ? JSON.stringify(report, null, 2) : renderText(report).join("\n"));
  return flags.length > 0 ? 1 : 0;
}

function main(argv: string[]): number {
  try {
    return run(argv);
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
