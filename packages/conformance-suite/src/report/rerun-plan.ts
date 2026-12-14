// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Role } from "../requirements/catalog.ts";

/** The local planning data for one already identified run, not proof that a pack can be reassessed. */
export interface RecordedRerunIdentity {
  readonly capabilityAnswers?: Readonly<Record<string, boolean | null>>;
  /** Must be supplied by trusted configuration evidence, never guessed from a public report. */
  readonly configurationSha256?: string;
  readonly roles: readonly Role[];
  readonly specSha256: string;
  readonly suiteSha256: string;
  readonly targetId: string;
  readonly targetVersion: string;
}

const sha256 = /^[a-f0-9]{64}$/u;

function sameRoles(left: readonly Role[], right: readonly Role[]): boolean {
  return (
    left.length > 0 &&
    left.length === right.length &&
    new Set(left).size === left.length &&
    new Set(right).size === right.length &&
    left.every((role) => right.includes(role))
  );
}

function sameAnswers(
  left: RecordedRerunIdentity["capabilityAnswers"],
  right: RecordedRerunIdentity["capabilityAnswers"]
): boolean {
  // No worksheet and an explicitly empty worksheet are distinct recorded inputs.
  if (left === undefined || right === undefined) {
    return left === right;
  }
  const leftKeys = Object.keys(left);
  return (
    leftKeys.length === Object.keys(right).length &&
    leftKeys.every((key) => Object.hasOwn(right, key) && left[key] === right[key])
  );
}

export function rerunIdentityMismatches(recorded: RecordedRerunIdentity, current: RecordedRerunIdentity): string[] {
  const mismatches: string[] = [];
  if (!sha256.test(recorded.suiteSha256) || recorded.suiteSha256 !== current.suiteSha256) {
    mismatches.push("suite release");
  }
  if (!sha256.test(recorded.specSha256) || recorded.specSha256 !== current.specSha256) {
    mismatches.push("Core revision");
  }
  if (!recorded.targetId.trim() || recorded.targetId !== current.targetId) {
    mismatches.push("product name");
  }
  if (!recorded.targetVersion.trim() || recorded.targetVersion !== current.targetVersion) {
    mismatches.push("product version");
  }
  if (!sameRoles(recorded.roles, current.roles)) {
    mismatches.push("roles");
  }
  if (!sameAnswers(recorded.capabilityAnswers, current.capabilityAnswers)) {
    mismatches.push("capability answers");
  }
  if (
    !(recorded.configurationSha256 && sha256.test(recorded.configurationSha256)) ||
    recorded.configurationSha256 !== current.configurationSha256
  ) {
    mismatches.push("recorded configuration");
  }
  return mismatches;
}

export type RerunOutcome = "pass" | "warning" | "fail" | "inconclusive" | "not-run" | "error" | "not-applicable";

export interface RerunCaseReceipt {
  /**
   * A Not run that waits on another record's failure. Fixing that failure leaves this case undecided until it
   * runs again, so it is rerun with the failure and not left to read as an unmet input.
   */
  readonly blocked?: boolean;
  /** Exact recorded case keys that supplied the blocking observations. */
  readonly blockedByCaseIds?: readonly string[];
  readonly caseId: string;
  readonly finishedAt: string;
  readonly outcome: RerunOutcome;
  readonly runId: string;
}

const outcomes = new Set<RerunOutcome>([
  "pass",
  "warning",
  "fail",
  "inconclusive",
  "not-run",
  "error",
  "not-applicable",
]);
const reruns = new Set<RerunOutcome>(["fail", "inconclusive", "error"]);
function selectedCases(rows: readonly RerunCaseReceipt[]): Set<string> {
  const selected = new Set(rows.filter(({ outcome }) => reruns.has(outcome)).map(({ caseId }) => caseId));
  const dependents = new Map<string, string[]>();
  for (const row of rows) {
    if (row.outcome !== "not-run") {
      continue;
    }
    for (const blocker of row.blockedByCaseIds ?? []) {
      const tail = dependents.get(blocker) ?? [];
      tail.push(row.caseId);
      dependents.set(blocker, tail);
    }
  }
  // Set iteration sees new entries, but each key is added at most once.
  for (const id of selected) {
    for (const dependent of dependents.get(id) ?? []) {
      selected.add(dependent);
    }
  }
  return selected;
}

function indexCases<T extends RerunCaseReceipt>(rows: readonly T[]): Map<string, T> {
  const indexed = new Map<string, T>();
  for (const row of rows) {
    if (
      !(
        row != null &&
        typeof row.caseId === "string" &&
        row.caseId.trim() &&
        typeof row.runId === "string" &&
        row.runId.trim() &&
        outcomes.has(row.outcome) &&
        typeof row.finishedAt === "string" &&
        Number.isFinite(Date.parse(row.finishedAt)) &&
        (row.blockedByCaseIds === undefined ||
          (Array.isArray(row.blockedByCaseIds) &&
            row.blockedByCaseIds.every((id) => typeof id === "string" && id.trim())))
      ) ||
      indexed.has(row.caseId)
    ) {
      throw new Error("The case receipts are incomplete or contain a repeated case.");
    }
    indexed.set(row.caseId, row);
  }
  return indexed;
}

/** Build a proposal only; nothing here authorizes invoking a target or claims a result. */
export function selectCasesForRerun(rows: readonly RerunCaseReceipt[]): string[] {
  const indexed = indexCases(rows);
  const selected = selectedCases([...indexed.values()]);
  return [...indexed.keys()].filter((id) => selected.has(id));
}

/** Replace exactly the selected cases with newer, actually observed receipts from one run.
 * The caller must first establish trusted, matching configuration and complete reassessable evidence.
 */
export function mergeRerunCaseReceipts<T extends RerunCaseReceipt>(
  previous: readonly T[],
  reran: readonly T[],
  recorded: RecordedRerunIdentity,
  current: RecordedRerunIdentity
): T[] {
  const mismatches = rerunIdentityMismatches(recorded, current);
  if (mismatches.length > 0) {
    throw new Error(`The rerun does not match: ${mismatches.join(", ")}.`);
  }
  const earlier = indexCases(previous);
  const updated = indexCases(reran);
  const selection = selectedCases([...earlier.values()]);
  const selected = [...earlier.values()].filter(({ caseId }) => selection.has(caseId));
  const rerunIds = new Set(reran.map(({ runId }) => runId));
  const previousRunIds = new Set(previous.map(({ runId }) => runId));
  if (
    selected.length !== updated.size ||
    rerunIds.size > 1 ||
    [...rerunIds].some((runId) => previousRunIds.has(runId)) ||
    selected.some((old) => {
      const next = updated.get(old.caseId);
      return !next || next.runId === old.runId || Date.parse(next.finishedAt) < Date.parse(old.finishedAt);
    })
  ) {
    throw new Error("The new run must contain exactly the selected cases with current receipts.");
  }
  return [...earlier.values()].map((existing) => updated.get(existing.caseId) ?? existing);
}
