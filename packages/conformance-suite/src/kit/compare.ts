// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `run --compare A B`: the per-rule difference between two runs. Two views, both compared when both runs carry them:
//   cases   results.json receipts: caseId -> outcome, with the first reason code (measure.sh's outcomes and reasons)
//   rules   assessment.json records: record id -> state, verdict, reason codes
// Any difference at all is a difference: the exit code is 1.
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/complexity/noForEach: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/noAwaitInLoops: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/useTopLevelRegex: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noIncrementDecrement: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noNestedTernary: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useDestructuring: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useErrorCause: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useNamedCaptureGroup: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useTemplate: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noExplicitAny: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noReturnAssign: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noThenProperty: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useArraySortCompare: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useIterableCallbackReturn: a port of the shell runners; the style rule is not about behaviour.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface RuleDifference {
  readonly after: string;
  readonly before: string;
  readonly id: string;
  readonly view: "case" | "rule";
}

const RESULTS_CANDIDATES = ["", "results.json", "evidence/private/results.json", "run/evidence/private/results.json"];
const ASSESSMENT_CANDIDATES = ["", "assessment.json", "run/assessment.json"];

const readJson = (path: string): any => JSON.parse(readFileSync(path, "utf8"));

/** The first candidate that exists and, when given, passes `sniff` (so a results file is never read as an assessment). */
function findFile(root: string, candidates: readonly string[], sniff: (value: any) => boolean): string | undefined {
  for (const candidate of candidates) {
    const path = candidate === "" ? root : join(root, candidate);
    if (!(path.endsWith(".json") && existsSync(path))) {
      continue;
    }
    let value: unknown;
    try {
      value = readJson(path);
    } catch (cause) {
      throw new CompareError(`${path} is not readable JSON.`, { cause });
    }
    if (sniff(value)) {
      return path;
    }
  }
  return undefined;
}

const isResults = (v: any) => v !== null && typeof v === "object" && Array.isArray(v.receipts);
const isAssessment = (v: any) => v !== null && typeof v === "object" && Array.isArray(v.records);

const stable = (value: unknown): string => String(JSON.stringify(value));
const codes = (reasons: any): string[] =>
  (Array.isArray(reasons) ? reasons : [reasons]).map((r) => r?.code).filter((c) => typeof c === "string");

/**
 * Case view: every receipt outcome (a case seen twice keeps both, in order), every reason code of every legacy and
 * family entry, and entries that have no receipt. caseId -> text.
 */
export function caseView(results: any): Map<string, string> {
  const parts = new Map<string, { outcomes: string[]; reasons: string[] }>();
  const slot = (id: string) => {
    let p = parts.get(id);
    if (!p) {
      p = { outcomes: [], reasons: [] };
      parts.set(id, p);
    }
    return p;
  };
  let anonymous = 0;
  for (const r of results?.receipts ?? []) {
    const id = typeof r?.caseId === "string" ? r.caseId : `(receipt without caseId #${anonymous++})`;
    slot(id).outcomes.push(String(r?.outcome ?? "").toLowerCase());
  }
  for (const entry of results?.legacy ?? []) {
    slot(`legacy:${entry?.caseId ?? ""}`).reasons.push(...codes(entry?.reason));
  }
  for (const entry of results?.family ?? []) {
    for (const item of entry?.results ?? []) {
      slot(`family:${entry?.caseId ?? ""}`).reasons.push(...codes(item?.reason));
    }
  }
  const view = new Map<string, string>();
  for (const [id, p] of parts) {
    view.set(id, `${p.outcomes.join("|") || "no-receipt"}${p.reasons.length ? ` [${p.reasons.join(",")}]` : ""}`);
  }
  return view;
}

/** Rule view: one line per record with everything the verdict rests on except raw evidence, plus every assertion. */
export function ruleView(assessment: any): Map<string, string> {
  const view = new Map<string, string>();
  for (const row of assessment?.records ?? []) {
    const id = row?.record?.id ?? row?.id;
    if (typeof id !== "string") {
      continue;
    }
    view.set(
      `record ${id}`,
      stable({
        state: row.state,
        verdict: row.verdict,
        reasons: codes(row.reasons),
        basis: row.basis,
        why: row.why,
        text: row.text,
        evidenceMode: row.evidenceMode,
        caseIds: row.caseIds,
        scope: row.scope,
        violations: row.violations?.map((x: any) => x?.code ?? x),
        declaredAnswer: row.declaredAnswer?.status ?? row.declaredAnswer,
      })
    );
  }
  for (const list of ["required", "should", "may"] as const) {
    for (const a of assessment?.[list] ?? []) {
      const key = `${list} ${a?.caseId ?? ""}`;
      const value = stable({
        outcome: a?.outcome,
        reason: a?.reason?.code,
        condition: a?.condition,
        recordId: a?.recordId,
      });
      view.set(key, view.has(key) ? `${view.get(key)} | ${value}` : value);
    }
  }
  return view;
}

function diffViews(view: "case" | "rule", a: Map<string, string>, b: Map<string, string>): RuleDifference[] {
  const out: RuleDifference[] = [];
  for (const id of [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))) {
    const before = a.get(id) ?? "missing";
    const after = b.get(id) ?? "missing";
    if (before !== after) {
      out.push({ view, id, before, after });
    }
  }
  return out;
}

export class CompareError extends Error {}

export function compareRuns(
  dirA: string,
  dirB: string
): { readonly differences: RuleDifference[]; readonly compared: string[] } {
  const resultsA = findFile(dirA, RESULTS_CANDIDATES, isResults);
  const resultsB = findFile(dirB, RESULTS_CANDIDATES, isResults);
  const assessA = findFile(dirA, ASSESSMENT_CANDIDATES, isAssessment);
  const assessB = findFile(dirB, ASSESSMENT_CANDIDATES, isAssessment);
  const differences: RuleDifference[] = [];
  const compared: string[] = [];
  const side = (
    name: "cases" | "rules",
    view: "case" | "rule",
    a?: string,
    b?: string,
    build?: (v: any) => Map<string, string>
  ) => {
    if (!(a || b)) {
      return;
    }
    compared.push(name);
    if (!(a && b)) {
      // A view one run has and the other lacks is itself a difference: missing evidence is never "no change".
      differences.push({
        view,
        id: `(${name} view)`,
        before: a ? "present" : "missing",
        after: b ? "present" : "missing",
      });
      return;
    }
    differences.push(...diffViews(view, (build as any)(readJson(a)), (build as any)(readJson(b))));
  };
  side("cases", "case", resultsA, resultsB, caseView);
  side("rules", "rule", assessA, assessB, ruleView);
  if (compared.length === 0) {
    throw new CompareError(`Nothing to compare: no results.json or assessment.json in ${dirA} or ${dirB}.`);
  }
  return { differences, compared };
}
