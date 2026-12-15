// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `compare A B`: two result folders, per record, only the differences. OpenID's expected-failures file turns a known
// outcome into a pass; here the first run is the expectation and the exit status says whether the second one agrees.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Coverage, type RecordRow, readJson, type RunManifest } from "./result-folder.ts";

export const COMPARE_EXIT = { same: 0, differs: 1, notComparable: 2 } as const;

interface Folder {
  readonly manifest: RunManifest & Record<string, any>;
  readonly path: string;
  readonly rows: Map<string, RecordRow>;
}

export interface Change {
  readonly after: string;
  readonly before: string;
  readonly id: string;
  readonly reasonsAfter: readonly string[];
  readonly reasonsBefore: readonly string[];
  readonly regression: boolean;
  readonly role: string;
}

export interface Comparison {
  readonly changes: Change[];
  readonly coverage: { a: Coverage | undefined; b: Coverage | undefined };
  readonly exit: number;
  readonly notComparable: string[];
  readonly onlyInA: RecordRow[];
  readonly onlyInB: RecordRow[];
  readonly provenance: { field: string; a: unknown; b: unknown }[];
}

const keyOf = (row: { id: string; role: string }) => `${row.role}\0${row.id}`;
/** Pass to anything else is a regression; so is a record that vanished. */
const GOOD = new Set(["pass", "not-applicable"]);

function load(path: string, reasons: string[], label: string): Folder | undefined {
  const dir = resolve(path);
  const manifestFile = join(dir, "run.json");
  const recordsFile = join(dir, "records.json");
  if (!(existsSync(manifestFile) && existsSync(recordsFile))) {
    reasons.push(`${label} ${dir} has no run.json and records.json: it is not a result folder of this command, or the run did not get that far`);
    return undefined;
  }
  const manifest = readJson<RunManifest & Record<string, any>>(manifestFile);
  const records = readJson<{ rows: RecordRow[] }>(recordsFile);
  if (manifest.status !== "complete") {
    reasons.push(`${label} ${dir} did not finish (status ${manifest.status}): its records are not a full result`);
  }
  return { path: dir, manifest, rows: new Map(records.rows.map((row) => [keyOf(row), row])) };
}

export function compareFolders(pathA: string, pathB: string, options: { regressionsOnly?: boolean } = {}): Comparison {
  const reasons: string[] = [];
  const a = load(pathA, reasons, "A");
  const b = load(pathB, reasons, "B");
  if (!(a && b)) {
    return { changes: [], onlyInA: [], onlyInB: [], provenance: [], coverage: { a: undefined, b: undefined }, notComparable: reasons, exit: COMPARE_EXIT.notComparable };
  }
  if (a.manifest.contract !== b.manifest.contract) {
    reasons.push(`the runs use different contracts (${a.manifest.contract} and ${b.manifest.contract})`);
  }
  if (reasons.length > 0) {
    return { changes: [], onlyInA: [], onlyInB: [], provenance: [], coverage: { a: undefined, b: undefined }, notComparable: reasons, exit: COMPARE_EXIT.notComparable };
  }
  const changes: Change[] = [];
  const onlyInA: RecordRow[] = [];
  for (const [key, before] of a.rows) {
    const after = b.rows.get(key);
    if (!after) {
      onlyInA.push(before);
    } else if (before.verdict !== after.verdict) {
      changes.push({
        role: before.role,
        id: before.id,
        before: before.verdict,
        after: after.verdict,
        reasonsBefore: before.reasons,
        reasonsAfter: after.reasons,
        regression: GOOD.has(before.verdict) && !GOOD.has(after.verdict),
      });
    }
  }
  const onlyInB = [...b.rows].filter(([key]) => !a.rows.has(key)).map(([, row]) => row);
  const fields: [string, (m: Folder["manifest"]) => unknown][] = [
    ["suite revision", (m) => m.suite?.revision],
    ["suite working tree changed", (m) => m.suite?.dirty],
    ["product", (m) => m.subject?.id],
    ["product pins", (m) => m.subject?.pins],
    ["declaration digest", (m) => m.digests?.declaration],
    ["parameters digest", (m) => m.digests?.parameters],
    ["executor", (m) => m.executor],
    ["selection", (m) => ({ select: m.select, skip: m.skip })],
  ];
  const provenance = fields
    .map(([field, pick]) => ({ field, a: pick(a.manifest), b: pick(b.manifest) }))
    .filter(({ a: left, b: right }) => JSON.stringify(left) !== JSON.stringify(right));
  const regressions = changes.filter((change) => change.regression);
  const missingPass = onlyInA.filter((row) => GOOD.has(row.verdict));
  const differs = options.regressionsOnly ? regressions.length + missingPass.length > 0 : changes.length + onlyInA.length + onlyInB.length > 0;
  return {
    changes,
    onlyInA,
    onlyInB,
    provenance,
    coverage: { a: a.manifest.coverage, b: b.manifest.coverage },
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
  for (const { field, a, b } of result.provenance) {
    lines.push(`differs: ${field}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
  }
  const show = (title: string, items: string[]) => items.length > 0 && lines.push("", title, ...items);
  show(
    `Records whose verdict changed (${result.changes.length}):`,
    result.changes.map(
      (change) =>
        `  ${change.regression ? "REGRESSION " : ""}${change.role} ${change.id}: ${change.before} -> ${change.after}${cell(change.reasonsAfter)}`
    )
  );
  show(`Only in A (${result.onlyInA.length}):`, result.onlyInA.map((row) => `  ${row.role} ${row.id}: ${row.verdict}`));
  show(`Only in B (${result.onlyInB.length}):`, result.onlyInB.map((row) => `  ${row.role} ${row.id}: ${row.verdict}`));
  if (result.changes.length + result.onlyInA.length + result.onlyInB.length === 0) {
    lines.push("", "No record differs.");
  }
  // Two facts, stated side by side. What either one lets a product claim is not decided here.
  const tell = (name: string, coverage: Coverage | undefined) =>
    coverage
      ? `  ${name}: every record ran: ${coverage.everyRecordRan ? "yes" : "no"}; every record the kit offers ran: ${coverage.everyOfferedRecordRan ? "yes" : "no"} (not run ${coverage.notRun}: ${coverage.notRunForUnofferedAction} need an action the kit does not offer, ${coverage.notRunOther} other; uncovered ${coverage.uncovered})`
      : `  ${name}: no coverage recorded`;
  lines.push("", "Coverage:", tell("A", result.coverage.a), tell("B", result.coverage.b));
  return `${lines.join("\n")}\n`;
}
