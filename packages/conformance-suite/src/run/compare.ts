// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `compare A B`: two result folders, per record, only the differences. An expected-failures file turns a known outcome
// into a pass; here the first run is the expectation and the exit status says whether the second one agrees.
//
// Two runs are comparable only when they measure the same thing: same contract, same product, same files, same
// executor, same selection, and (unless the caller says a suite change is the point) the same suite revision. Anything
// else is exit 2, because a "no difference" between two different measurements would be false comfort. A folder that is
// empty, malformed, unfinished or inconsistent is not a result and is never compared.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { type ControlOutcome, type Coverage, countVerdicts, RECORDS_FORMAT, RUN_FORMAT, type RecordRow, readJson, type RunManifest, rowsProblem } from "./result-folder.ts";

export const COMPARE_EXIT = { same: 0, differs: 1, notComparable: 2 } as const;

interface Folder {
  readonly controls: Map<string, ControlOutcome>;
  readonly manifest: RunManifest & Record<string, any>;
  readonly path: string;
  readonly rows: Map<string, RecordRow>;
}

/** A control outcome change: its own class, never a normative row or count. `absent` means that folder has no such control. */
export interface ControlChange {
  readonly after: string;
  readonly before: string;
  readonly id: string;
  readonly regression: boolean;
}

export interface Change {
  readonly after: string;
  readonly before: string;
  readonly casesChanged: boolean;
  readonly id: string;
  readonly reasonsAfter: readonly string[];
  readonly reasonsBefore: readonly string[];
  readonly regression: boolean;
  readonly role: string;
}

export interface CompareOptions {
  /** Allow a different product id, parameters file or product pins: a new build, or a variant, of the product is the question. */
  readonly allowProductChange?: boolean;
  /** Allow the suite revision and a changed working tree to differ: a new suite against the same kit is the question. */
  readonly allowSuiteChange?: boolean;
  readonly regressionsOnly?: boolean;
}

export interface Comparison {
  /** The differences the caller allowed (--allow-*-change). A comparison that needed one says so. */
  readonly allowed: readonly string[];
  readonly changes: Change[];
  readonly controlChanges: ControlChange[];
  readonly coverage: { a: Coverage | undefined; b: Coverage | undefined };
  /** B ran fewer records, or left more of them unexplained, than A. It is a difference even when no row changed. */
  readonly coverageRegression: string[];
  readonly exit: number;
  readonly notComparable: string[];
  readonly onlyInA: RecordRow[];
  readonly onlyInB: RecordRow[];
  readonly provenance: { field: string; a: unknown; b: unknown }[];
}

const keyOf = (row: { id: string; role: string }) => `${row.role}\0${row.id}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The verdicts and states a row can have. A word outside this list is not a result of this suite. */
const VERDICTS = new Set(["pass", "warning", "fail", "inconclusive", "not-run", "error", "not-applicable", "uncovered"]);
/** A row that shows evidence: what a run measured, as against one that says nothing was. */
const EVIDENCE = new Set(["pass", "warning", "fail"]);

/**
 * Pass to anything but pass is a regression. A record that was not applicable and now fails, or is not run, is one too:
 * it has become something the product must answer for. A failure or a warning that is no longer shown (not run, an error,
 * uncovered, inconclusive) is a regression too: the evidence is gone, not the problem. Not applicable to pass is an improvement.
 */
function isRegression(before: string, after: string): boolean {
  if (before === "pass") {
    return after !== "pass";
  }
  if (before === "not-applicable") {
    return after !== "pass" && after !== "not-applicable";
  }
  if (before === "fail" || before === "warning") {
    return !EVIDENCE.has(after) && after !== "not-applicable" ? true : before === "warning" && after === "fail";
  }
  return false;
}

function load(path: string, reasons: string[], label: string): Folder | undefined {
  const dir = resolve(path);
  const manifestFile = join(dir, "run.json");
  const recordsFile = join(dir, "records.json");
  if (!(existsSync(manifestFile) && existsSync(recordsFile))) {
    reasons.push(`${label} ${dir} has no run.json and records.json: it is not a result folder of this command, or the run did not get that far`);
    return undefined;
  }
  let manifest: RunManifest & Record<string, any>;
  let records: { controls?: ControlOutcome[]; counts?: Record<string, number>; format?: string; rows?: RecordRow[] };
  try {
    manifest = readJson(manifestFile);
    records = readJson(recordsFile);
  } catch (error) {
    reasons.push(`${label} ${dir} holds a file that is not valid JSON (${(error as Error).message})`);
    return undefined;
  }
  const bad = (why: string) => reasons.push(`${label} ${dir}: ${why}`);
  if (manifest.format !== RUN_FORMAT) {
    bad(`run.json is not format ${RUN_FORMAT}`);
  }
  if (records.format !== RECORDS_FORMAT) {
    bad(`records.json is not format ${RECORDS_FORMAT}`);
  }
  if (manifest.status !== "complete") {
    bad(`the run did not finish (status ${manifest.status}): its records are not a full result`);
  }
  if (!Array.isArray(records.rows)) {
    bad("records.json has no rows list");
    return undefined;
  }
  const problem = rowsProblem(records.rows);
  if (problem) {
    bad(`records.json is inconsistent: ${problem}`);
  }
  if (records.rows.length === 0) {
    bad("the run decided no record: two empty results say nothing about each other");
  }
  const strange = records.rows.find((row) => !VERDICTS.has(row.verdict));
  if (strange) {
    bad(`record ${strange.role} ${strange.id} has the verdict ${JSON.stringify(strange.verdict)}, which is not a verdict of this suite`);
  }
  // A result is complete only when the run also confirmed its cleanup: a run that left a product running proved nothing.
  if (!(typeof manifest.exit === "number" && manifest.cleanup?.ok === true)) {
    bad(`run.json does not show an exit and a confirmed cleanup (exit ${JSON.stringify(manifest.exit)}, cleanup ok ${JSON.stringify(manifest.cleanup?.ok)})`);
  }
  if (!same(records.counts, countVerdicts(records.rows))) {
    bad("records.json counts do not match its rows");
  }
  if (manifest.coverage && typeof manifest.coverage === "object") {
    const problem = coverageProblem(manifest.coverage as Coverage, records.rows);
    if (problem) {
      bad(`the coverage in run.json does not match records.json: ${problem}`);
    }
  } else {
    bad("run.json has no coverage: it was not written by a finished run of this command");
  }
  if (!(manifest.digests?.declaration && manifest.digests?.parameters && manifest.subject?.id && manifest.executor)) {
    bad("run.json does not say which declaration, parameters, product and executor it measured");
  }
  const controls = new Map<string, ControlOutcome>();
  if (records.controls !== undefined) {
    if (!Array.isArray(records.controls)) {
      bad("records.json controls is not a list");
    } else {
      for (const control of records.controls) {
        if (!(typeof control?.id === "string" && control.id && ["pass", "fail", "error"].includes(control.outcome))) {
          bad("a control in records.json has no id or an outcome that is not pass, fail or error");
        } else if (controls.has(control.id)) {
          bad(`control ${control.id} appears twice`);
        } else {
          controls.set(control.id, control);
        }
      }
    }
  }
  return { path: dir, manifest, rows: new Map(records.rows.map((row) => [keyOf(row), row])), controls };
}

/** The first way the stated coverage disagrees with the rows it describes, or undefined. */
function coverageProblem(stated: Coverage, rows: readonly RecordRow[]): string | undefined {
  const count = (verdict: string) => rows.filter((row) => row.verdict === verdict).length;
  const numbers = [stated.notRun, stated.uncovered, stated.decidedRecords, stated.catalogueRecords, stated.notRunOther, stated.notRunForUnofferedAction];
  if (!numbers.every((value) => Number.isInteger(value) && value >= 0)) {
    return "a count is missing or not a whole number";
  }
  // Earlier folders used the number of assessed rows, while the newcomer run used pass + fail.
  // Either must be independently derivable from the normative rows; controls are stored separately.
  const assessedOrDecided = stated.decidedRecords === rows.length || stated.decidedRecords === count("pass") + count("fail");
  if (stated.notRun !== count("not-run") || stated.uncovered !== count("uncovered") || !assessedOrDecided) {
    return "its counts of not-run, uncovered and decided records are not the rows' own";
  }
  if (stated.notRunOther + stated.notRunForUnofferedAction !== stated.notRun) {
    return "its split of not-run records does not add up";
  }
  const sound = rows.length > 0 && stated.uncovered === 0 && rows.length >= stated.catalogueRecords && (stated.selectedButUnmatched ?? []).length === 0;
  if (stated.everyRecordRan !== (sound && stated.notRun === 0) || stated.everyOfferedRecordRan !== (sound && stated.notRunOther === 0)) {
    return "everyRecordRan or everyOfferedRecordRan is not what its counts give";
  }
  return undefined;
}

/** What must be equal for two runs to measure the same thing, and what may differ when the suite itself is the change. */
const MUST_MATCH: [string, (m: Folder["manifest"]) => unknown][] = [
  ["contract", (m) => m.contract],
  ["declaration digest", (m) => m.digests?.declaration],
  ["executor", (m) => m.executor],
  ["selection", (m) => ({ select: m.select, skip: m.skip })],
];
const SUITE_FIELDS: [string, (m: Folder["manifest"]) => unknown][] = [
  ["suite revision", (m) => m.suite?.revision],
  ["suite working tree changed", (m) => m.suite?.dirty],
];
const PRODUCT_FIELDS: [string, (m: Folder["manifest"]) => unknown][] = [
  ["product", (m) => m.subject?.id],
  ["parameters digest", (m) => m.digests?.parameters],
  ["product pins", (m) => m.subject?.pins],
];

const refuse = (reasons: string[]): Comparison => ({
  allowed: [],
  changes: [],
  controlChanges: [],
  onlyInA: [],
  onlyInB: [],
  provenance: [],
  coverage: { a: undefined, b: undefined },
  coverageRegression: [],
  notComparable: reasons,
  exit: COMPARE_EXIT.notComparable,
});

export function compareFolders(pathA: string, pathB: string, options: CompareOptions = {}): Comparison {
  const reasons: string[] = [];
  const a = load(pathA, reasons, "A");
  const b = load(pathB, reasons, "B");
  if (!(a && b) || reasons.length > 0) {
    return refuse(reasons);
  }
  const provenance: Comparison["provenance"] = [];
  for (const [field, pick] of MUST_MATCH) {
    if (!same(pick(a.manifest), pick(b.manifest))) {
      provenance.push({ field, a: pick(a.manifest), b: pick(b.manifest) });
      reasons.push(`the runs differ in ${field} (${JSON.stringify(pick(a.manifest))} and ${JSON.stringify(pick(b.manifest))}), so they did not measure the same thing`);
    }
  }
  for (const [fields, allowed, flag, what] of [
    [SUITE_FIELDS, options.allowSuiteChange, "--allow-suite-change", "a new suite against the same kit"],
    [PRODUCT_FIELDS, options.allowProductChange, "--allow-product-change", "a new build or variant of the product"],
  ] as const) {
    for (const [field, pick] of fields) {
      if (!same(pick(a.manifest), pick(b.manifest))) {
        provenance.push({ field, a: pick(a.manifest), b: pick(b.manifest) });
        if (!allowed) {
          reasons.push(`the runs differ in ${field} (${JSON.stringify(pick(a.manifest))} and ${JSON.stringify(pick(b.manifest))}); pass ${flag} when ${what} is the question`);
        }
      }
    }
  }
  if (!options.allowSuiteChange) {
    for (const [label, folder] of [["A", a], ["B", b]] as const) {
      if (folder.manifest.suite?.dirty === true && !reasons.some((reason) => reason.includes("working tree"))) {
        reasons.push(`${label} was run from a suite working tree with uncommitted changes: it cannot be reproduced`);
      }
    }
  }
  if (reasons.length > 0) {
    return { ...refuse(reasons), provenance };
  }
  const allowed = [options.allowSuiteChange ? "--allow-suite-change" : "", options.allowProductChange ? "--allow-product-change" : ""].filter(Boolean);

  const changes: Change[] = [];
  const onlyInA: RecordRow[] = [];
  for (const [key, before] of a.rows) {
    const after = b.rows.get(key);
    if (!after) {
      onlyInA.push(before);
      continue;
    }
    const casesChanged = !same([...(before.cases ?? [])].sort(), [...(after.cases ?? [])].sort());
    // A pass that lost the cases that decided it is no longer the same pass.
    const lostCases = before.verdict === "pass" && after.verdict === "pass" && (before.cases ?? []).some((id) => !(after.cases ?? []).includes(id));
    if (before.verdict !== after.verdict || !same(before.reasons, after.reasons) || casesChanged) {
      changes.push({
        role: before.role,
        id: before.id,
        before: before.verdict,
        after: after.verdict,
        reasonsBefore: before.reasons,
        reasonsAfter: after.reasons,
        casesChanged,
        regression: isRegression(before.verdict, after.verdict) || lostCases,
      });
    }
  }
  const onlyInB = [...b.rows].filter(([key]) => !a.rows.has(key)).map(([, row]) => row);

  // Controls stay out of normative rows and counts, but a control that stops
  // passing (or vanishes, or appears failing) is a difference of its own class:
  // identical rows with a failed control must never compare as "same".
  const controlChanges: ControlChange[] = [];
  for (const id of [...new Set([...a.controls.keys(), ...b.controls.keys()])].sort()) {
    const before = a.controls.get(id);
    const after = b.controls.get(id);
    if (before?.outcome === after?.outcome && before?.detail === after?.detail) {
      continue;
    }
    const regression =
      (before?.outcome === "pass" && after?.outcome !== "pass") ||
      (before !== undefined && after === undefined) ||
      (before === undefined && after !== undefined && after.outcome !== "pass");
    controlChanges.push({ id, before: before?.outcome ?? "absent", after: after?.outcome ?? "absent", regression });
  }

  const left = a.manifest.coverage as Coverage;
  const right = b.manifest.coverage as Coverage;
  const coverageRegression: string[] = [];
  if (right.notRun > left.notRun) {
    coverageRegression.push(`records not run: ${left.notRun} -> ${right.notRun}`);
  }
  if (right.uncovered > left.uncovered) {
    coverageRegression.push(`records uncovered: ${left.uncovered} -> ${right.uncovered}`);
  }
  if (left.everyRecordRan && !right.everyRecordRan) {
    coverageRegression.push("every record ran: yes -> no");
  }
  if (left.everyOfferedRecordRan && !right.everyOfferedRecordRan) {
    coverageRegression.push("every record the kit offers ran: yes -> no");
  }

  const regressions = changes.filter((change) => change.regression);
  // A record with evidence that vanished, and a new record that fails, are as bad as a change.
  const vanished = onlyInA.filter((row) => EVIDENCE.has(row.verdict));
  const newFailures = onlyInB.filter((row) => row.verdict === "fail" || row.verdict === "error");
  const worse = regressions.length + vanished.length + newFailures.length + coverageRegression.length + controlChanges.filter((c) => c.regression).length > 0;
  const differs = options.regressionsOnly ? worse : worse || changes.length + onlyInA.length + onlyInB.length + controlChanges.length > 0;
  return {
    allowed,
    changes,
    controlChanges,
    onlyInA,
    onlyInB,
    provenance,
    coverage: { a: left, b: right },
    coverageRegression,
    notComparable: [],
    exit: differs ? COMPARE_EXIT.differs : COMPARE_EXIT.same,
  };
}

const cell = (values: readonly string[]) => (values.length > 0 ? `  [${values.join(", ")}]` : "");

export function renderComparison(pathA: string, pathB: string, result: Comparison): string {
  const lines: string[] = [`A ${pathA}`, `B ${pathB}`];
  if (result.notComparable.length > 0) {
    lines.push("", "Not comparable:", ...result.notComparable.map((reason) => `  - ${reason}`));
    return `${lines.join("\n")}\n`;
  }
  if (result.allowed.length > 0) {
    lines.push(`allowed: ${result.allowed.join(" ")}`);
  }
  for (const { field, a, b } of result.provenance) {
    lines.push(`differs: ${field}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
  }
  const show = (title: string, items: string[]) => items.length > 0 && lines.push("", title, ...items);
  show(
    `Records that changed (${result.changes.length}):`,
    result.changes.map(
      (change) =>
        `  ${change.regression ? "REGRESSION " : ""}${change.role} ${change.id}: ${change.before} -> ${change.after}${cell(change.reasonsAfter)}${change.casesChanged ? "  (cases changed)" : ""}`
    )
  );
  show(`Only in A (${result.onlyInA.length}):`, result.onlyInA.map((row) => `  ${row.role} ${row.id}: ${row.verdict}`));
  show(`Only in B (${result.onlyInB.length}):`, result.onlyInB.map((row) => `  ${row.role} ${row.id}: ${row.verdict}`));
  show(
    `Controls that changed (${result.controlChanges.length}):`,
    result.controlChanges.map((c) => `  ${c.regression ? "REGRESSION " : ""}control ${c.id}: ${c.before} -> ${c.after}`)
  );
  show("Coverage got worse:", result.coverageRegression.map((item) => `  REGRESSION ${item}`));
  if (result.changes.length + result.onlyInA.length + result.onlyInB.length + result.coverageRegression.length + result.controlChanges.length === 0) {
    lines.push("", "No record differs.");
  }
  // Two facts, stated side by side. What either one lets a product claim is not decided here.
  const tell = (name: string, coverage: Coverage | undefined) =>
    coverage
      ? `  ${name}: every record ran: ${coverage.everyRecordRan ? "yes" : "no"}; every record the kit offers ran: ${coverage.everyOfferedRecordRan ? "yes" : "no"} (not run ${coverage.notRun}: ${coverage.notRunForUnofferedAction} need an action shown not offered, ${coverage.notRunOther} other; uncovered ${coverage.uncovered})`
      : `  ${name}: no coverage recorded`;
  lines.push("", "Coverage:", tell("A", result.coverage.a), tell("B", result.coverage.b));
  return `${lines.join("\n")}\n`;
}
