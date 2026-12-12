// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `run --slots K`: the split of a group of cases over K parallel parts. This is measure-par.sh's split, copied exactly:
// expected time per case is its legacy durationMs in an earlier run's results (`legacy:` + caseId), 1000 ms for any
// other family case, 2000 ms when unknown; cases go longest first (ties by id) to the part with the least time so
// far (ties to the lowest part).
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

export interface PriorResults {
  readonly legacy?: readonly { readonly caseId?: string; readonly durationMs?: unknown }[];
  readonly receipts?: readonly { readonly caseId?: string }[];
}

const UNKNOWN_MS = 2000;
const FAMILY_MS = 1000;
export const MAX_SLOTS = 4;

/** Case ids from a group file: comma or whitespace separated, `#` starts a comment. Duplicates dropped, order kept. */
export function parseGroupText(text: string): string[] {
  const stripped = text
    .split("\n")
    .map((line) => line.split("#", 1)[0])
    .join("\n");
  return [...new Set(stripped.split(/[,\s]+/u).filter((t) => t !== ""))];
}

export function expectedMs(caseId: string, durations: ReadonlyMap<string, number>): number {
  const known = durations.get(caseId);
  if (known !== undefined) {
    return known;
  }
  if (caseId.startsWith("legacy:")) {
    return UNKNOWN_MS;
  }
  return caseId.startsWith("family:") ? FAMILY_MS : UNKNOWN_MS;
}

export function durationsFrom(before: PriorResults | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const entry of before?.legacy ?? []) {
    if (typeof entry.durationMs === "number" && entry.caseId !== undefined) {
      out.set(`legacy:${entry.caseId}`, entry.durationMs);
    }
  }
  return out;
}

/** The case ids of `--full`: every receipt of the earlier run. */
export function fullGroupFrom(before: PriorResults | undefined): string[] {
  return [...new Set((before?.receipts ?? []).flatMap((r) => (r.caseId === undefined ? [] : [r.caseId])))];
}

export interface Split {
  readonly loadMs: readonly number[];
  readonly parts: readonly (readonly string[])[];
}

export function splitGroup(ids: readonly string[], slots: number, before?: PriorResults): Split {
  if (!Number.isInteger(slots) || slots < 1 || slots > MAX_SLOTS) {
    throw new RangeError("--slots must be 1, 2, 3 or 4.");
  }
  if (ids.length === 0) {
    throw new RangeError("No case ids to run.");
  }
  const durations = durationsFrom(before);
  const ordered = [...ids].sort((a, b) => {
    const d = expectedMs(b, durations) - expectedMs(a, durations);
    if (d !== 0) {
      return d;
    }
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const parts: string[][] = Array.from({ length: slots }, () => []);
  const loadMs = Array.from({ length: slots }, () => 0);
  for (const id of ordered) {
    let best = 0;
    for (let n = 1; n < slots; n++) {
      if ((loadMs[n] ?? 0) < (loadMs[best] ?? 0)) {
        best = n;
      }
    }
    parts[best]?.push(id);
    loadMs[best] = (loadMs[best] ?? 0) + expectedMs(id, durations);
  }
  return { parts, loadMs };
}
