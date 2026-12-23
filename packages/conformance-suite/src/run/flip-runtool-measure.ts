// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// flip:runtool. What a group run says about itself, in one file the page tooling and a person can read:
// `measure.json` beside `run.json`, and the join of several instances' result folders into one result folder.
//
// `measure.json` holds, per test of the group, the outcome in the earlier run (`--before`) and in this one, the commits
// the run measured (read from `run.json`, which the run command wrote from the contract files), the time it took and the
// exit it ended with. It decides nothing: the verdicts are the suite's, in `records.json`.

import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { renderAssessmentMarkdown } from "../report/assessment-markdown.ts";
import { combineExitCodes } from "../report/result.ts";
import { joinAssessments } from "./assessment-join.ts";
import { CATALOGUE_SIZE } from "./catalog-view.ts";
import { findResults, readResults } from "./flip-runtool-group.ts";
import { coverage, RECORDS_FORMAT, type RecordRow, type RunFailure, recordsDocument, rowsFromAssessment } from "./result-folder.ts";
import { printOut } from "./output.ts";

export const UNFINISHED = new Set(["not-run", "inconclusive", "error"]);
export const FINISHED = new Set(["pass", "fail", "warning", "not-applicable"]);

type Json = Record<string, any>;
const readJson = (path: string): Json => JSON.parse(readFileSync(path, "utf8")) as Json;

/** Outcome and reason code of each test a run's evidence pack holds, by the id the pack gives it (`legacy:`/`family:` prefix). */
export function testOutcomes(folder: string): { outcomes: Map<string, string>; reasons: Map<string, string> } {
  const outcomes = new Map<string, string>();
  const reasons = new Map<string, string>();
  const file = findResults(folder);
  if (!file) {
    return { outcomes, reasons };
  }
  const results = readResults(file);
  for (const receipt of results.receipts ?? []) {
    if (receipt.caseId) {
      outcomes.set(receipt.caseId, String(receipt.outcome ?? "").toLowerCase());
    }
  }
  for (const entry of results.legacy ?? []) {
    const code = (entry as Json).reason?.code;
    if (code) {
      reasons.set(`legacy:${entry.caseId}`, String(code));
    }
  }
  for (const entry of results.family ?? []) {
    const code = (entry.results ?? []).map((item) => item.reason?.code).find(Boolean);
    if (code) {
      reasons.set(`family:${entry.caseId}`, String(code));
    }
  }
  return { outcomes, reasons };
}

export interface MeasureOptions {
  /** The result folders to read: this run's own folder, or one per instance. */
  readonly folders: readonly string[];
  /** The ids of the group, as given; absent for a full run (every test any folder has). */
  readonly ids?: readonly string[];
  /** An earlier run's folder (or its results file) to compare the outcomes with. */
  readonly before?: string;
  /** Where measure.json is written. */
  readonly out: string;
  /** What each folder was given to run, when the run was shared between instances. */
  readonly planned?: readonly (readonly string[])[];
  readonly exit: number;
  readonly wallSeconds?: number;
}

/** Write `<out>/measure.json`, print one line per test and the two moves a fix is judged by. */
export function writeMeasure(options: MeasureOptions): Json {
  const after = new Map<string, string>();
  const reasons = new Map<string, string>();
  const slots: Json[] = [];
  options.folders.forEach((folder, n) => {
    const manifestFile = join(folder, "run.json");
    const manifest = existsSync(manifestFile) ? readJson(manifestFile) : undefined;
    const seen = testOutcomes(folder);
    for (const [id, outcome] of seen.outcomes) {
      after.set(id, outcome);
    }
    for (const [id, code] of seen.reasons) {
      reasons.set(id, code);
    }
    const started = manifest?.started as string | undefined;
    const finished = manifest?.finished as string | undefined;
    slots.push({
      slot: n,
      folder: options.folders.length > 1 ? `slot-${n}` : ".",
      status: manifest?.status ?? "no run.json",
      exitCode: manifest?.exit ?? null,
      tests: options.planned?.[n]?.length ?? null,
      wallSeconds: started && finished ? Math.round((Date.parse(finished) - Date.parse(started)) / 1000) : null,
      suiteRevision: manifest?.suite?.revision ?? null,
      suiteDirty: manifest?.suite?.dirty ?? null,
      pins: manifest?.subject?.pins ?? null,
      digests: manifest?.digests ?? null,
    });
  });
  const beforeFile = options.before ? findResults(options.before) : undefined;
  if (options.before && !beforeFile) {
    throw new Error(`no results file under --before ${options.before}`);
  }
  const before = beforeFile ? testOutcomes(options.before as string).outcomes : undefined;
  const ids = options.ids && options.ids.length > 0 ? [...options.ids] : [...after.keys()].sort();
  const tests = ids.map((id) => ({ id, before: before?.get(id) ?? null, after: after.get(id) ?? null, reason: reasons.get(id) ?? null }));
  let toFinished = 0;
  let toUnfinished = 0;
  for (const test of tests) {
    printOut(`${test.id}  ${test.before ?? "-"} -> ${test.after ?? "missing"}  ${test.reason ?? "-"}\n`);
    if (test.before && UNFINISHED.has(test.before) && test.after && FINISHED.has(test.after)) {
      toFinished += 1;
    }
    if (test.before && FINISHED.has(test.before) && !(test.after && FINISHED.has(test.after))) {
      toUnfinished += 1;
    }
  }
  if (before) {
    printOut(`unfinished (not-run, inconclusive, error) -> finished (pass, fail, warning, not-applicable): ${toFinished}\nfinished -> unfinished: ${toUnfinished}\n`);
  } else {
    printOut(`no --before: ${tests.length} tests, ${tests.filter((t) => t.after && FINISHED.has(t.after)).length} finished, ${tests.filter((t) => !(t.after && FINISHED.has(t.after))).length} unfinished\n`);
  }
  // The shards of one measured run must agree on what was measured; the page tooling refuses a run where they do not.
  const same = (pick: (slot: Json) => unknown) => new Set(slots.map((slot) => JSON.stringify(pick(slot)))).size === 1;
  const void_ = slots.length === 0 || !same((s) => s.suiteRevision) || !same((s) => s.pins) || !same((s) => s.digests) || slots.some((s) => s.exitCode === null);
  const startedAll = options.folders.map((folder) => (existsSync(join(folder, "run.json")) ? readJson(join(folder, "run.json")).started : undefined)).filter(Boolean) as string[];
  const finishedAll = options.folders.map((folder) => (existsSync(join(folder, "run.json")) ? readJson(join(folder, "run.json")).finished : undefined)).filter(Boolean) as string[];
  const document: Json = {
    format: "pdpp-run-measure/1",
    suite: { revision: slots[0]?.suiteRevision ?? null, dirty: slots.some((s) => s.suiteDirty === true) },
    subject: { pins: slots[0]?.pins ?? null },
    void: void_,
    group: options.ids && options.ids.length > 0 ? ids : "full",
    startedAt: startedAll.sort()[0] ?? null,
    finishedAt: finishedAll.sort().reverse()[0] ?? null,
    wallSeconds: options.wallSeconds ?? slots[0]?.wallSeconds ?? null,
    exitCode: options.exit,
    movedToFinished: before ? toFinished : null,
    movedToUnfinished: before ? toUnfinished : null,
    slots,
    tests,
  };
  writeFileSync(join(options.out, "measure.json"), `${JSON.stringify(document, null, 2)}\n`);
  return document;
}

/** The order a record's rows from different instances are folded in: the worst word wins. */
const WORST_FIRST = ["fail", "error", "warning", "inconclusive", "not-run", "uncovered", "not-applicable", "pass"];
// An unknown word never hides a failure.
const rank = (verdict: string) => (WORST_FIRST.includes(verdict) ? WORST_FIRST.indexOf(verdict) : 0.5);

/** Fold the rows of one record from several instances into one: the worst verdict, every reason and case. */
export function foldRows(rows: readonly RecordRow[]): RecordRow {
  const first = rows[0] as RecordRow;
  if (rows.length === 1) {
    return first;
  }
  const worst = [...rows].sort((a, b) => rank(a.verdict) - rank(b.verdict))[0] as RecordRow;
  return {
    id: first.id,
    role: first.role,
    verdict: worst.verdict,
    reasons: [...new Set(rows.flatMap((row) => row.reasons))].sort(),
    cases: [...new Set(rows.flatMap((row) => row.cases ?? []))],
  };
}

const exitOf = (value: unknown) => (typeof value === "number" ? value : 70);

/**
 * One result folder from several instances' folders: `records.json` (a record decided in two instances is folded, and
 * named in `notes`), and a `run.json` that `compare` reads like any other: the manifest of the first instance with the
 * join's status, exit, counts, coverage and cleanup. Each instance's own folder stays under `slot-<n>/`.
 */
export async function joinFolders(
  out: string,
  slotDirs: readonly string[],
  planned?: readonly string[]
): Promise<{ readonly exit: number; readonly status: string; readonly failure?: RunFailure }> {
  const offline = planned === undefined;
  const notes: string[] = [];
  const publicFile = (dir: string, name: string): Json | undefined => {
    try {
      if (!lstatSync(dir).isDirectory() || !lstatSync(join(dir, name)).isFile()) return undefined;
      return readJson(join(dir, name));
    } catch {
      return undefined;
    }
  };
  const manifests = slotDirs.map((dir) => {
    const manifest = publicFile(dir, "run.json");
    return manifest?.format === "pdpp-run/1" ? manifest : undefined;
  });
  const selected = planned ?? [...new Set(manifests.flatMap((m) =>
    Array.isArray(m?.select) ? m.select.filter((id: unknown): id is string => typeof id === "string") : []
  ))];
  // Offline, the parts' own flags cannot say whether the join is whole: two of three partial parts each say "partial",
  // and so does the full set. The join is partial when the parts together leave out a test an ordinary run takes (a
  // confirmation-only case is not one). Its assessment is still checked as slices are: a record no part's cases touch
  // has no row in any part.
  let partial = !offline && selected.length > 0;
  if (offline && manifests.length > 0 && manifests.every((m) => m?.partial === true)) {
    const chosen = new Set(selected);
    // Imported here: flip-runtool-parallel imports this module.
    const [{ everyTestId }, { CONFIRMATION_ONLY_CASES }] = await Promise.all([import("./flip-runtool-parallel.ts"), import("../tests/family-registry.ts")]);
    const missing = (await everyTestId()).filter((id) => !chosen.has(id) && !CONFIRMATION_ONLY_CASES.has(id.replace(/^family:/u, "")));
    partial = missing.length > 0;
    if (partial) notes.push(`partial result: the parts did not run ${missing.length} test(s) of the catalogue, so records of those tests are absent or not run`);
  }
  const rows = new Map<string, RecordRow[]>();
  slotDirs.forEach((dir, n) => {
    const parsed = publicFile(dir, "records.json");
    if (!parsed) {
      notes.push(`instance ${n} left no records.json`);
      return;
    }
    if (parsed.format !== RECORDS_FORMAT || !Array.isArray(parsed.rows) || parsed.rows.some((row) =>
      !row || typeof row.role !== "string" || typeof row.id !== "string" || typeof row.verdict !== "string" || !Array.isArray(row.reasons)
    )) {
      notes.push(`instance ${n}: records.json is not ${RECORDS_FORMAT}`);
      return;
    }
    for (const row of parsed.rows as RecordRow[]) {
      const key = `${row.role}\0${row.id}`;
      rows.set(key, [...(rows.get(key) ?? []), row]);
    }
  });
  const split = [...rows.values()].filter((list) => list.filter((row) => (row.cases?.length ?? 0) > 0).length > 1).map((list) => `${(list[0] as RecordRow).role} ${(list[0] as RecordRow).id}`);
  if (split.length > 0) {
    notes.push(`${split.length} record(s) had their tests in more than one instance, so each verdict is the worst of the instances' rows: ${split.join(", ")}. Give --before so tests of one record stay together.`);
  }
  let folded = [...rows.values()].map(foldRows);
  const base = manifests.find(Boolean) as Json | undefined;
  const incomplete = manifests.map((m, n) => (m?.status === "complete" ? undefined : `instance ${n} ended ${m?.status ?? "without a run.json"}`)).filter(Boolean) as string[];
  const mismatch = (pick: (m: Json) => unknown, what: string) => {
    if (base && manifests.some((m) => m && !isDeepStrictEqual(pick(base), pick(m)))) {
      notes.push(`the instances ran different ${what}`);
      return true;
    }
    return false;
  };
  const different = [mismatch((m) => m.digests, "contract files"), mismatch((m) => m.suite, "suite revisions"), mismatch((m) => m.subject, "products"), mismatch((m) => m.executor, "executors")].some(Boolean);
  const hard = Math.max(0, ...manifests.map((m) => exitOf(m?.exit)).filter((code) => code >= 64));
  const cleanupOk = manifests.length > 0 && manifests.every((m) => m?.cleanup?.ok === true);
  let assessment: Awaited<ReturnType<typeof joinAssessments>>["assessment"];
  let assessmentRefused = false;
  if (base?.executor === "suite") {
    if (different || hard > 0 || incomplete.length > 0 || !cleanupOk) {
      notes.push("no joined assessment: a part was incompatible or did not finish with confirmed cleanup");
    } else {
      const result = await joinAssessments(
        slotDirs,
        manifests.map((m) => ({ revision: m?.suite, partial: m?.partial === true })),
        rank
      );
      assessment = result.assessment;
      assessmentRefused = assessment === undefined;
      if (result.note) notes.push(result.note);
      if (assessment) folded = rowsFromAssessment(assessment);
    }
  }
  const unmatchedSelection = manifests.some((m) => (m?.coverage?.selectedButUnmatched?.length ?? 0) > 0);
  const derived = folded.some((row) => row.verdict === "fail") ? 1 : folded.length === 0 || folded.some((row) => row.verdict !== "pass") ? 2 : 0;
  const diagnostic = manifests.some((m) => m?.exit === 1) ? 1 : unmatchedSelection ? 2 : derived;
  const refusal = different || assessmentRefused || incomplete.length > 0;
  const exit = hard || refusal ? Math.max(hard, refusal ? 70 : 0)
    : !cleanupOk ? 75
    : combineExitCodes(diagnostic, assessment?.exitCode ?? derived);
  const status = different || assessmentRefused ? "failed" : incomplete.length === 0 ? "complete" : (["killed", "interrupted", "failed", "refused"].find((s) => manifests.some((m) => m?.status === s)) ?? "failed");
  const failure: RunFailure | undefined = exit === 70 ? {
    phase: "join", kind: different ? "incompatible-parts" : assessmentRefused ? "assessment-refused" : "incomplete-parts",
  } : undefined;
  const unoffered = {
    absent: (base?.coverage?.unofferedActions?.absent ?? []) as string[],
    exit3: [...new Set(manifests.flatMap((m) => (m?.coverage?.unofferedActions?.exit3 ?? []) as string[]))],
    declared: [...new Set(manifests.flatMap((m) => (m?.coverage?.unofferedActions?.declared ?? []) as string[]))],
  };
  const unmatched = [...new Set(manifests.flatMap((m) => (m?.coverage?.selectedButUnmatched ?? []) as string[]))];
  const seen = coverage(folded, new Set([...unoffered.absent, ...unoffered.exit3, ...unoffered.declared]), unmatched, CATALOGUE_SIZE);
  const joined: Json = {
    ...(offline
      ? { format: "pdpp-run/1", suite: base?.suite, subject: base?.subject, digests: base?.digests, executor: base?.executor }
      : (base ?? { format: "pdpp-run/1" })),
    status,
    select: selected,
    partial,
    started: manifests.map((m) => m?.started as string).filter(Boolean).sort()[0],
    finished: manifests.map((m) => m?.finished as string).filter(Boolean).sort().reverse()[0],
    exit,
    counts: (recordsDocument(folded) as Json).counts,
    coverage: { ...seen, unofferedActions: unoffered },
    cleanup: { by: "suite", ok: cleanupOk, instances: manifests.map((m) => offline ? { ok: m?.cleanup?.ok === true } : (m?.cleanup ?? null)) },
    ...(!offline && { fence: cleanupOk ? { removed: true } : { kept: manifests.map((m) => m?.fence ?? null) } }),
    parallel: { instances: slotDirs.length, ...(!offline && { folders: slotDirs.map((_, n) => `slot-${n}`) }) },
    ...(assessment && { assessment: "assessment.json" }),
    notes: [...((offline ? [] : base?.notes ?? []) as string[]), ...notes, ...incomplete],
  };
  // Per-instance lists a join cannot give one answer for are left to the instances' own folders.
  delete joined.steps;
  delete joined.instances;
  delete joined.flooredWaits;
  delete joined.verified;
  delete joined.failure;
  if (failure) joined.failure = failure;
  if (assessment) {
    writeFileSync(join(out, "assessment.json"), `${JSON.stringify(assessment, null, 2)}\n`);
    writeFileSync(join(out, "assessment.md"), renderAssessmentMarkdown(assessment));
  }
  writeFileSync(join(out, "records.json"), `${JSON.stringify(recordsDocument(folded), null, 2)}\n`);
  writeFileSync(join(out, "run.json"), `${JSON.stringify(joined, null, 2)}\n`);
  return { exit, status, ...(failure && { failure }) };
}
