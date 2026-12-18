// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a pack keeps so `--rerun-failed` can reassess from it: every case result the assessment is computed from, a
// receipt per case (outcome, run, time), and the request and answer behind each Fail. The selection and the merge
// rules live in rerun-plan.ts; this file only turns a run's observations into receipts and back.

import type { FamilyCaseResults, SuiteObservations } from "../suite.ts";
import { privateFailureAssertion, redactFailureExchanges } from "./failure-exchange.ts";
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
    const kind = keyKind(key);
    if (!kind) {
      throw packMismatch();
    }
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
  /** Set for a group run: the only tests this file holds results for. A group pack cannot be rerun from. */
  readonly group?: readonly string[];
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

const isBlocked = (reason: Reason | undefined) =>
  typeof reason?.code === "string" && kindOf(reason.code) === "blocked-by";

const keyKind = (key: unknown): CaseKind | undefined => {
  if (typeof key !== "string") {
    return undefined;
  }
  if (key.startsWith("family:") && key.slice(7).trim()) {
    return "family";
  }
  if (key.startsWith("legacy:") && key.slice(7).trim()) {
    return "legacy";
  }
  return undefined;
};

const packMismatch = () =>
  new Error(
    "The pack's private results do not match their receipts or have an invalid shape. Run the whole suite again."
  );
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const nonempty = (v: unknown): v is string => typeof v === "string" && Boolean(v.trim());
const time = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));
const validOutcome = (v: unknown): v is RerunOutcome => RECEIPT_ORDER.some((o) => o === v);

function legacyReceipt(result: CaseResult, runId: string, finishedAt: string): PackReceipt {
  const own = Object.values(result.byRecord ?? {});
  const outcome = worstOutcome([result.outcome, ...own.map((row) => row.outcome)]);
  const blocked =
    outcome === "not-run" && [result, ...own].some((row) => row.outcome === "not-run" && isBlocked(row.reason));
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

interface ResultRows {
  readonly family: PackResults["family"];
  readonly legacy: PackResults["legacy"];
}

/** Only an exact result record or a case's established leading record ID can supply a dependency. */
function recordOwners({ legacy, family }: ResultRows): Map<string, Set<string>> {
  const indexed = new Map<string, Set<string>>();
  const add = (recordId: string | undefined, key: string) => {
    if (!recordId) {
      return;
    }
    const owners = indexed.get(recordId) ?? new Set<string>();
    owners.add(key);
    indexed.set(recordId, owners);
  };
  for (const row of legacy) {
    const key = unitKey("legacy", row.caseId);
    add(row.requirementId ?? row.clauseId, key);
    for (const recordId of Object.keys(row.byRecord ?? {})) {
      add(recordId, key);
    }
  }
  for (const unit of family) {
    const key = unitKey("family", unit.caseId);
    for (const result of unit.results) {
      const prefix = `${unit.caseId}@`;
      if (result.caseId.startsWith(prefix)) {
        add(result.caseId.slice(prefix.length), key);
      } else if (result.caseId === unit.caseId && unit.caseId.includes("/")) {
        add(unit.caseId.split("/")[0], key);
      }
    }
  }
  return indexed;
}

type DependencyRow = { readonly outcome: RerunOutcome; readonly reason?: Reason };
function withBlockers(
  receipt: PackReceipt,
  rows: readonly DependencyRow[],
  owners: ReadonlyMap<string, ReadonlySet<string>>
): PackReceipt {
  if (receipt.outcome !== "not-run") {
    return receipt;
  }
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.outcome !== "not-run" || !row.reason || !isBlocked(row.reason)) {
      continue;
    }
    for (const key of owners.get(row.reason.code.slice("blocked-by:".length)) ?? []) {
      if (key !== receipt.caseId) {
        keys.add(key);
      }
    }
  }
  return keys.size ? { ...receipt, blockedByCaseIds: [...keys].sort() } : receipt;
}

/** One receipt for each case this invocation ran. Carried results still participate in dependency attribution. */
export function receiptsForRun(observations: SuiteObservations, runId: string): PackReceipt[] {
  const { finishedAt, ran } = observations;
  const owners = recordOwners(observations);
  return [
    ...observations.legacy
      .filter(({ caseId }) => ran.legacy.has(caseId))
      .map((row) =>
        withBlockers(legacyReceipt(row, runId, finishedAt), [row, ...Object.values(row.byRecord ?? {})], owners)
      ),
    ...observations.family
      .filter(({ caseId }) => ran.family.has(caseId))
      .map((row) => withBlockers(familyReceipt(row, runId, finishedAt), row.results, owners)),
  ];
}

function identityShape(value: unknown): boolean {
  return (
    object(value) &&
    nonempty(value.suiteSha256) &&
    nonempty(value.specSha256) &&
    nonempty(value.targetId) &&
    nonempty(value.targetVersion) &&
    Array.isArray(value.roles) &&
    value.roles.length > 0 &&
    value.roles.every(nonempty) &&
    (value.configurationSha256 === undefined || nonempty(value.configurationSha256)) &&
    (value.capabilityAnswers === undefined ||
      (object(value.capabilityAnswers) &&
        Object.values(value.capabilityAnswers).every((answer) => answer === null || typeof answer === "boolean")))
  );
}

function outcomeShape(v: unknown): v is Record<string, unknown> {
  return (
    object(v) && validOutcome(v.outcome) && (v.reason === undefined || (object(v.reason) && nonempty(v.reason.code)))
  );
}

/** Checked shape of an untrusted private results file; mismatches never become an unhandled TypeError. */
export function readPackResults(value: unknown): PackResults {
  if (
    !object(value) ||
    value.format !== RESULTS_FORMAT ||
    !identityShape(value.identity) ||
    typeof value.reviewEvidence !== "boolean" ||
    (value.group !== undefined && !(Array.isArray(value.group) && value.group.every(nonempty))) ||
    !Array.isArray(value.legacy) ||
    !Array.isArray(value.family) ||
    !Array.isArray(value.receipts) ||
    !Array.isArray(value.runs) ||
    value.runs.length === 0 ||
    !value.runs.every(
      (run) =>
        object(run) &&
        nonempty(run.runId) &&
        time(run.startedAt) &&
        time(run.finishedAt) &&
        typeof run.timestampsFixed === "boolean"
    ) ||
    !value.legacy.every(
      (row) =>
        outcomeShape(row) &&
        nonempty(row.caseId) &&
        (row.byRecord === undefined || (object(row.byRecord) && Object.values(row.byRecord).every(outcomeShape)))
    ) ||
    !value.family.every(
      (row) =>
        object(row) &&
        nonempty(row.caseId) &&
        Array.isArray(row.results) &&
        row.results.every((result) => outcomeShape(result) && nonempty(result.caseId))
    ) ||
    !value.receipts.every(
      (row) =>
        object(row) &&
        keyKind(row.caseId) !== undefined &&
        keyKind(row.caseId) === row.kind &&
        nonempty(row.runId) &&
        time(row.finishedAt) &&
        validOutcome(row.outcome) &&
        (row.blocked === undefined || typeof row.blocked === "boolean") &&
        (row.blockedByCaseIds === undefined ||
          (Array.isArray(row.blockedByCaseIds) && row.blockedByCaseIds.every((key) => keyKind(key) !== undefined)))
    )
  ) {
    throw packMismatch();
  }

  const raw = value as unknown as PackResults;
  const unfolded = unfoldFamilyResults(raw.family);
  const pack: PackResults = unfolded === raw.family ? raw : { ...raw, family: unfolded };
  const owners = recordOwners(pack);
  const expected = [
    ...pack.legacy.map((row) =>
      withBlockers(legacyReceipt(row, "", ""), [row, ...Object.values(row.byRecord ?? {})], owners)
    ),
    ...pack.family.map((row) => withBlockers(familyReceipt(row, "", ""), row.results, owners)),
  ];
  const byKey = new Map(expected.map((row) => [row.caseId, row]));
  const checked = new Set<string>();
  // Check the pack's recorded lineage, not the authenticity of its source.
  const runs = new Map(pack.runs.map((row) => [row.runId, row]));
  if (byKey.size !== expected.length || runs.size !== pack.runs.length) {
    throw packMismatch();
  }
  for (const receipt of pack.receipts) {
    const stored = byKey.get(receipt.caseId);
    if (
      !stored ||
      stored.kind !== receipt.kind ||
      stored.outcome !== receipt.outcome ||
      checked.has(receipt.caseId) ||
      runs.get(receipt.runId)?.finishedAt !== receipt.finishedAt ||
      (receipt.blockedByCaseIds !== undefined &&
        JSON.stringify([...new Set(receipt.blockedByCaseIds)].sort()) !== JSON.stringify(stored.blockedByCaseIds ?? []))
    ) {
      throw packMismatch();
    }
    checked.add(receipt.caseId);
  }
  if (
    expected.some(
      (row) =>
        (row.outcome === "fail" || row.outcome === "inconclusive" || row.outcome === "error") &&
        !checked.has(row.caseId)
    )
  ) {
    throw packMismatch();
  }
  return pack;
}

interface ExchangeSource {
  readonly family: readonly FamilyCaseResults[];
  readonly legacy: readonly CaseResult[];
  readonly receipts: readonly PackReceipt[];
}

/**
 * Family outcomes persisted for a rerun keep only sanitized exchanges. A pass or fail holds the exchanges its case
 * made beside its observations, as request/response rows in `evidence`, so a deciding status line has a recorded
 * exchange next to it. `unfoldFamilyResults` takes them out again on read.
 */
export function privateFamilyResults(family: readonly FamilyCaseResults[]): readonly FamilyCaseResults[] {
  return family.map(({ caseId, results }) => ({
    caseId,
    results: results.map((result) => {
      const projected = privateFailureAssertion(result);
      if (
        (projected.outcome === "pass" || projected.outcome === "fail" || projected.outcome === "not-applicable") &&
        projected.exchanges?.length
      ) {
        const { exchanges, ...rest } = projected;
        return { ...rest, evidence: [...projected.evidence, ...exchanges] } as unknown as AssertionResult;
      }
      if (projected.outcome === "not-run" && projected.exchanges?.length) {
        const { exchanges, ...rest } = projected;
        const own = "evidence" in projected ? (projected.evidence ?? []) : [];
        return { ...rest, evidence: [...own, ...exchanges] } as unknown as AssertionResult;
      }
      return projected;
    }),
  }));
}

/** Put the exchange rows `privateFamilyResults` folded into `evidence` back as `exchanges`. */
function unfoldFamilyResults(family: PackResults["family"]): PackResults["family"] {
  const isExchange = (row: unknown): boolean => object(row) && object(row.request) && object(row.response);
  const folded = family.some(({ results }) =>
    results.some((result) => ((result as { evidence?: unknown[] }).evidence ?? []).some(isExchange))
  );
  if (!folded) {
    return family;
  }
  return family.map(({ caseId, results }) => ({
    caseId,
    results: results.map((result) => {
      if (!(Array.isArray((result as { evidence?: unknown }).evidence) && "outcome" in result)) {
        return result;
      }
      const rows = (result as unknown as { evidence: unknown[] }).evidence;
      const exchanges = rows.filter(isExchange);
      return exchanges.length === 0
        ? result
        : ({ ...result, evidence: rows.filter((row) => !isExchange(row)), exchanges } as unknown as AssertionResult);
    }),
  }));
}

/** For each Fail case: the request and answer it observed, beside its sourced explanation. */
export function failureExchanges({ family, legacy, receipts }: ExchangeSource): Record<string, object> {
  const legacyById = new Map(legacy.map((row) => [row.caseId, row]));
  const familyById = new Map(family.map((row) => [row.caseId, row]));
  const rows: [string, object][] = [];
  for (const receipt of receipts) {
    const plain = receipt.caseId.slice(receipt.kind.length + 1);
    // A legacy not run that made exchanges keeps them here as well, so the answers behind its reason are not lost.
    const keptNotRun = receipt.outcome === "not-run" && receipt.kind === "legacy" && (legacyById.get(plain)?.evidence?.length ?? 0) > 0;
    if (receipt.outcome !== "fail" && !keptNotRun) {
      continue;
    }
    const meta = { outcome: receipt.outcome, runId: receipt.runId, finishedAt: receipt.finishedAt };
    if (receipt.kind === "legacy") {
      const row = legacyById.get(plain);
      rows.push([
        receipt.caseId,
        {
          ...meta,
          kind: "http-exchange",
          assertion: row?.assertion,
          detail: row && "detail" in row ? row.detail : row && "reason" in row ? row.reason?.text : undefined,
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
        failures: failed.map(({ caseId, detail, evidence, exchanges }) => {
          const captured = redactFailureExchanges(exchanges);
          return { assertion: caseId, detail, observations: evidence, ...(captured && { exchanges: captured }) };
        }),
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
