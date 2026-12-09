// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a pack keeps so `--rerun-failed` can reassess from it: every case result the assessment is computed from, a
// receipt per case (outcome, run, time), and the request and answer behind each Fail. The selection and the merge
// rules live in rerun-plan.ts; this file only turns a run's observations into receipts and back.

import type { FamilyCaseResults, SuiteObservations } from "../suite.ts";
import type { RecordSummary } from "./record-result.ts";
import type { RecordedRerunIdentity, RerunCaseReceipt, RerunOutcome } from "./rerun-plan.ts";
import type { AssertionResult, CaseResult } from "./result.ts";
import type { Reason } from "./verdict.ts";
import { kindOf } from "./verdict.ts";

export const RESULTS_FORMAT = "pdpp-rerun-results-v1";

export type CaseKind = "family" | "legacy";

/** A receipt's `caseId` is `legacy:<id>` or `family:<id>`: one id can name both a legacy case and a family case. */
export interface PackReceipt extends RerunCaseReceipt {
  readonly kind: CaseKind;
}

export const unitKey = (kind: CaseKind, caseId: string) => `${kind}:${caseId}`;

/** The cases to run for the receipts a rerun selected, by kind. */
export function unitsToRun(keys: readonly string[]): { readonly family: Set<string>; readonly legacy: Set<string> } {
  const units = { family: new Set<string>(), legacy: new Set<string>() };
  for (const key of keys) {
    const kind: CaseKind = key.startsWith("family:") ? "family" : "legacy";
    units[kind].add(key.slice(kind.length + 1));
  }
  return units;
}

export interface PackRun {
  readonly finishedAt: string;
  readonly runId: string;
  readonly startedAt: string;
  readonly timestampsFixed: boolean;
}

/** `private/results.json`: the reassessable results of the latest result for every case, and how they were reached. */
export interface PackResults {
  readonly family: readonly FamilyCaseResults[];
  readonly format: typeof RESULTS_FORMAT;
  /** The product, release and configuration every result in this file came from. Never public. */
  readonly identity: RecordedRerunIdentity;
  readonly legacy: readonly CaseResult[];
  readonly receipts: readonly PackReceipt[];
  /** Review evidence is read from files at run time, so a rerun cannot reproduce it. */
  readonly reviewEvidence: boolean;
  readonly runs: readonly PackRun[];
}

// What a unit's receipt says, worst first. A unit with any open assertion is open, whatever else it also decided.
const RECEIPT_ORDER: readonly RerunOutcome[] = [
  "fail",
  "error",
  "inconclusive",
  "not-run",
  "warning",
  "pass",
  "not-applicable",
];

function worstOutcome(outcomes: readonly RerunOutcome[]): RerunOutcome {
  return RECEIPT_ORDER.find((outcome) => outcomes.includes(outcome)) ?? "not-applicable";
}

const isBlocked = (reason: Reason | undefined) => reason !== undefined && kindOf(reason.code) === "blocked-by";

function legacyReceipt(result: CaseResult, runId: string, finishedAt: string): PackReceipt {
  const own = Object.values(result.byRecord ?? {});
  const outcome = worstOutcome([result.outcome, ...own.map((row) => row.outcome)]);
  const blocked = outcome === "not-run" && [result.reason, ...own.map((row) => row.reason)].some(isBlocked);
  return {
    caseId: unitKey("legacy", result.caseId),
    kind: "legacy",
    outcome,
    ...(blocked && { blocked }),
    runId,
    finishedAt,
  };
}

function familyReceipt(unit: FamilyCaseResults, runId: string, finishedAt: string): PackReceipt {
  const outcome = worstOutcome(unit.results.map((result) => result.outcome));
  const blocked =
    outcome === "not-run" &&
    unit.results.some((result) => result.outcome === "not-run" && "reason" in result && isBlocked(result.reason));
  return {
    caseId: unitKey("family", unit.caseId),
    kind: "family",
    outcome,
    ...(blocked && { blocked }),
    runId,
    finishedAt,
  };
}

/** One receipt for each case this invocation ran. */
export function receiptsForRun(observations: SuiteObservations, runId: string): PackReceipt[] {
  const { finishedAt, ran } = observations;
  return [
    ...observations.legacy
      .filter(({ caseId }) => ran.legacy.has(caseId))
      .map((row) => legacyReceipt(row, runId, finishedAt)),
    ...observations.family
      .filter(({ caseId }) => ran.family.has(caseId))
      .map((row) => familyReceipt(row, runId, finishedAt)),
  ];
}

/** Checked shape of an untrusted `private/results.json`. */
export function readPackResults(value: unknown): PackResults {
  const row = value as { readonly [Key in keyof PackResults]?: unknown } | null;
  const arrays = [row?.legacy, row?.family, row?.receipts, row?.runs];
  if (
    !row ||
    row.format !== RESULTS_FORMAT ||
    !arrays.every(Array.isArray) ||
    (row.runs as unknown[]).length === 0 ||
    typeof row.identity !== "object" ||
    row.identity === null ||
    typeof row.reviewEvidence !== "boolean"
  ) {
    throw new Error("The pack's private results are not in the form this suite writes. Run the whole suite again.");
  }
  return row as unknown as PackResults;
}

interface ExchangeSource {
  readonly family: readonly FamilyCaseResults[];
  readonly legacy: readonly CaseResult[];
  readonly receipts: readonly PackReceipt[];
}

/** For each Fail case: the request the suite sent and the answer it got, or the sourced observation a family case kept. */
export function failureExchanges({ family, legacy, receipts }: ExchangeSource): Record<string, object> {
  const legacyById = new Map(legacy.map((row) => [row.caseId, row]));
  const familyById = new Map(family.map((row) => [row.caseId, row]));
  const rows: [string, object][] = [];
  for (const receipt of receipts) {
    if (receipt.outcome !== "fail") {
      continue;
    }
    const meta = { outcome: receipt.outcome, runId: receipt.runId, finishedAt: receipt.finishedAt };
    const plain = receipt.caseId.slice(receipt.kind.length + 1);
    if (receipt.kind === "legacy") {
      const row = legacyById.get(plain);
      rows.push([
        receipt.caseId,
        {
          ...meta,
          kind: "http-exchange",
          assertion: row?.assertion,
          detail: row?.detail,
          exchanges: row?.evidence ?? [],
        },
      ]);
      continue;
    }
    const failed = (familyById.get(plain)?.results ?? []).filter(
      (result): result is Extract<AssertionResult, { outcome: "fail" }> => result.outcome === "fail"
    );
    rows.push([
      receipt.caseId,
      {
        ...meta,
        kind: "observation",
        failures: failed.map(({ caseId, detail, evidence }) => ({ assertion: caseId, detail, observations: evidence })),
      },
    ]);
  }
  return Object.fromEntries(rows);
}

/** For each failed record: the exchange keys that explain it. Case ids on a record may end in `@<record>`. */
export function exchangesByRecord(
  records: readonly RecordSummary[] | undefined,
  exchanges: Readonly<Record<string, unknown>>
): ReadonlyMap<string, readonly string[]> {
  const byRecord = new Map<string, readonly string[]>();
  for (const row of records ?? []) {
    if (row.state !== "selected" || row.verdict !== "fail") {
      continue;
    }
    const cases = [
      ...new Set(row.caseIds.map((id) => (id.endsWith(`@${row.id}`) ? id.slice(0, -(row.id.length + 1)) : id))),
    ];
    const linked = cases
      .flatMap((id) => (["legacy", "family"] as const).map((kind) => unitKey(kind, id)))
      .filter((key) => Object.hasOwn(exchanges, key))
      .sort();
    if (linked.length > 0) {
      byRecord.set(row.id, linked);
    }
  }
  return byRecord;
}
