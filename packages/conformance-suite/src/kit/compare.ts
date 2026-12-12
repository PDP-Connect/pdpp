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

function findFile(root: string, candidates: readonly string[]): string | undefined {
  for (const candidate of candidates) {
    const path = candidate === "" ? root : join(root, candidate);
    if (path.endsWith(".json") && existsSync(path)) {
      return path;
    }
  }
  return undefined;
}

const readJson = (path: string): any => JSON.parse(readFileSync(path, "utf8"));

/** caseId -> "outcome [reason]" */
export function caseView(results: any): Map<string, string> {
  const reasons = new Map<string, string>();
  for (const entry of results?.legacy ?? []) {
    const code = entry?.reason?.code;
    if (code) {
      reasons.set(`legacy:${entry.caseId ?? ""}`, code);
    }
  }
  for (const entry of results?.family ?? []) {
    for (const item of entry?.results ?? []) {
      const code = item?.reason?.code;
      if (code) {
        reasons.set(`family:${entry.caseId ?? ""}`, code);
        break;
      }
    }
  }
  const view = new Map<string, string>();
  for (const r of results?.receipts ?? []) {
    if ("caseId" in r) {
      const outcome = String(r.outcome ?? "").toLowerCase();
      const reason = reasons.get(r.caseId);
      view.set(r.caseId, reason ? `${outcome} ${reason}` : outcome);
    }
  }
  return view;
}

/** record id -> "state verdict reason,reason" */
export function ruleView(assessment: any): Map<string, string> {
  const view = new Map<string, string>();
  for (const row of assessment?.records ?? []) {
    const id = row?.record?.id ?? row?.id;
    if (typeof id !== "string") {
      continue;
    }
    const codes = (row.reasons ?? []).map((r: any) => r?.code).filter(Boolean);
    view.set(id, [row.state, row.verdict, codes.join(",")].filter((x) => x !== undefined && x !== "").join(" "));
  }
  return view;
}

function diffViews(view: "case" | "rule", a: Map<string, string>, b: Map<string, string>): RuleDifference[] {
  const out: RuleDifference[] = [];
  for (const id of [...new Set([...a.keys(), ...b.keys()])].sort()) {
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
  const resultsA = findFile(dirA, RESULTS_CANDIDATES);
  const resultsB = findFile(dirB, RESULTS_CANDIDATES);
  const assessA = findFile(dirA, ASSESSMENT_CANDIDATES);
  const assessB = findFile(dirB, ASSESSMENT_CANDIDATES);
  const differences: RuleDifference[] = [];
  const compared: string[] = [];
  if (resultsA && resultsB) {
    compared.push("cases");
    differences.push(...diffViews("case", caseView(readJson(resultsA)), caseView(readJson(resultsB))));
  }
  if (assessA && assessB) {
    compared.push("rules");
    differences.push(...diffViews("rule", ruleView(readJson(assessA)), ruleView(readJson(assessB))));
  }
  if (compared.length === 0) {
    throw new CompareError(`Nothing to compare: no results.json or assessment.json in both ${dirA} and ${dirB}.`);
  }
  return { differences, compared };
}
