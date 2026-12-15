// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// flip:runtool. A group of tests to run, and how to share one group between several product instances.
//
// A group file names case ids as `--cases` does (`legacy:<caseId>` / `family:<caseId>`), separated by commas, spaces or
// new lines; `#` starts a comment. `run --group FILE` selects exactly those ids, as `--select` would.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The ids a group file holds, without duplicates, in file order. */
export function readGroupFile(path: string): readonly string[] {
  if (!existsSync(path)) {
    throw new Error(`no group file at ${path}`);
  }
  const text = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.replace(/#.*$/, ""))
    .join("\n");
  const ids = [...new Set(text.split(/[,\s]+/).filter((id) => id !== ""))];
  if (ids.length === 0) {
    throw new Error(`the group file ${path} names no test`);
  }
  return ids;
}

/** The id as the suite's records name its case: without the `legacy:` or `family:` prefix `--cases` takes. */
export const bareCaseId = (id: string) => id.replace(/^(legacy|family):/, "");

/** What a finished run said about how long and how together its tests were: the input of a fair split. */
export interface SplitHints {
  /** Milliseconds one test took in an earlier run, by id as the group names it. */
  readonly durationMs: ReadonlyMap<string, number>;
  /** Tests of one record, by bare id: they go to one instance, so the record's verdict is decided in one place. */
  readonly recordOf: ReadonlyMap<string, string>;
}

export const NO_HINTS: SplitHints = { durationMs: new Map(), recordOf: new Map() };

/** The expected time of a test: its earlier duration, else a guess by kind. */
function expected(id: string, hints: SplitHints): number {
  return hints.durationMs.get(id) ?? (id.startsWith("family:") ? 1000 : 2000);
}

/**
 * Share ids between `k` instances so the expected times come out about equal: units (tests of one record together, else
 * one test) go longest first to the instance with the least time so far. Every id lands in exactly one slot; a slot may be
 * empty when there are fewer units than instances. The result is the same for the same input.
 */
export function splitGroup(ids: readonly string[], k: number, hints: SplitHints = NO_HINTS): { readonly slots: readonly (readonly string[])[]; readonly seconds: readonly number[] } {
  const units = new Map<string, string[]>();
  for (const id of ids) {
    const key = hints.recordOf.get(bareCaseId(id)) ?? `case\0${id}`;
    const unit = units.get(key);
    if (unit) {
      unit.push(id);
    } else {
      units.set(key, [id]);
    }
  }
  const weighed = [...units.entries()].map(([key, members]) => ({ key, members, ms: members.reduce((sum, id) => sum + expected(id, hints), 0) }));
  weighed.sort((a, b) => b.ms - a.ms || (a.key < b.key ? -1 : 1));
  const slots: string[][] = Array.from({ length: k }, () => []);
  const load = new Array<number>(k).fill(0);
  for (const unit of weighed) {
    let at = 0;
    for (let n = 1; n < k; n += 1) {
      if ((load[n] as number) < (load[at] as number)) {
        at = n;
      }
    }
    (slots[at] as string[]).push(...unit.members);
    load[at] = (load[at] as number) + unit.ms;
  }
  return { slots, seconds: load.map((ms) => ms / 1000) };
}

interface ResultsFile {
  readonly legacy?: readonly { readonly caseId?: string; readonly durationMs?: unknown }[];
  readonly receipts?: readonly { readonly caseId?: string; readonly outcome?: unknown; readonly reason?: unknown }[];
  readonly family?: readonly { readonly caseId?: string; readonly results?: readonly { readonly reason?: { readonly code?: unknown } }[] }[];
}

/** Where a run folder keeps what the suite's own command line decided: the evidence pack's private results. */
export const RESULTS_PATHS = ["executor/evidence/private/results.json", "evidence/private/results.json", "run/evidence/private/results.json", "results.json"] as const;

/** The results file of an earlier run: the folder, or a file given directly. Undefined when there is none. */
export function findResults(before: string): string | undefined {
  if (existsSync(before) && /\.json$/.test(before)) {
    return before;
  }
  return RESULTS_PATHS.map((rel) => join(before, rel)).find((path) => existsSync(path));
}

export function readResults(path: string): ResultsFile {
  return JSON.parse(readFileSync(path, "utf8")) as ResultsFile;
}

/** Hints from an earlier run folder: legacy test durations, and the tests each record was decided by (its `records.json`). */
export function hintsFrom(before: string): SplitHints {
  const durationMs = new Map<string, number>();
  const recordOf = new Map<string, string>();
  const results = findResults(before);
  if (results) {
    for (const entry of readResults(results).legacy ?? []) {
      if (typeof entry.durationMs === "number" && entry.caseId) {
        durationMs.set(`legacy:${entry.caseId}`, entry.durationMs);
      }
    }
  }
  const recordsFile = join(before, "records.json");
  if (existsSync(recordsFile)) {
    const parsed = JSON.parse(readFileSync(recordsFile, "utf8")) as { rows?: { id?: string; role?: string; cases?: string[] }[] };
    for (const row of parsed.rows ?? []) {
      for (const caseId of row.cases ?? []) {
        // A case that decides several records goes with the first one listed: it cannot be in two places.
        const bare = caseId.includes("@") ? caseId.slice(0, caseId.lastIndexOf("@")) : caseId;
        if (!recordOf.has(bare) && (row.cases?.length ?? 0) > 1) {
          recordOf.set(bare, `${row.role}\0${row.id}`);
        }
      }
    }
  }
  return { durationMs, recordOf };
}
