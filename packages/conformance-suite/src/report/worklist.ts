// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { SPEC_SOURCE } from "../requirements/catalog.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import type { RecordSummary } from "./record-result.ts";
import type { CaseResult, ConformanceReport } from "./result.ts";
import type { ReasonCode } from "./verdict.ts";
import { INPUT, keyOf, kindOf, parseReasonCode } from "./verdict.ts";

type Selected = Extract<RecordSummary, { state: "selected" }>;
type Finding = NonNullable<ConformanceReport["capabilityConsistency"]>["findings"][number];
type CapabilityFinding = { readonly answer: Finding["answer"]; readonly outcome: Finding["outcome"]; readonly reasonCode?: ReasonCode };
type CaseEvidence = Pick<CaseResult, "caseId" | "outcome" | "httpStatuses" | "evidence">;
type Action =
  | "fix-fail"
  | "capability"
  | "supply-control"
  | "supply-input"
  | "supply-fixture"
  | "judge-screen"
  | "statement-list"
  | "rerun"
  | "product-answer"
  | "fix-adapter"
  | "fix-suite"
  | "resolve-blocker"
  | "inspect-record"
  | "warning";

export interface WorklistRecord {
  readonly id: string;
  readonly reasonCodes: readonly ReasonCode[];
  readonly requirement?: { readonly coreLine: number; readonly text: string; readonly href: string };
  readonly verdict: Selected["verdict"];
}

export type WorklistOwner = "product" | "adapter" | "suite" | "programme";

export interface WorklistItem {
  readonly action: Action;
  /** First (most severe) finding for older consumers; the complete list follows. */
  readonly capability?: Omit<CapabilityFinding, "answer">;
  readonly capabilityFindings?: readonly CapabilityFinding[];
  readonly key: string;
  readonly owner: WorklistOwner;
  /** Number of distinct records the item touches. */
  readonly touches: number;
  /** Number of records for which this is the only remaining blocking item. Warnings do not decide records. */
  readonly decides: number;
  /** Only metadata already eligible for publication. Never URL, request/response content, or violation prose. */
  readonly observed?: readonly { readonly caseId: string; readonly httpStatuses: readonly number[] }[];
  readonly records: readonly WorklistRecord[];
}

export interface Worklist {
  readonly actions: readonly WorklistItem[];
  readonly warnings: readonly WorklistItem[];
}

interface WorklistInput {
  readonly capabilities?: readonly Finding[] | undefined;
  readonly cases?: readonly CaseEvidence[];
  readonly records?: readonly RecordSummary[] | undefined;
}

const coreRecords = new Map(CORE_RECORDS.map((record) => [record.id, record]));
// At the locked Core revision the canonical document is at the repository root.
const coreRoot = `https://github.com/PDP-Connect/pdpp/blob/${SPEC_SOURCE.revision}/spec-core.md`;

const compare = (a: string, b: string) => Number(a > b) - Number(a < b);
const byStatus = (a: number, b: number) => a - b;
const PRODUCT_UNAVAILABLE = "product-unavailable";

/** Insertion order breaks equal-size ties. Overrides use typed action keys only. */
const ACTIONS = {
  "fix-fail": "product",
  capability: "product",
  "supply-control": "adapter",
  "supply-input": "adapter",
  "supply-fixture": "adapter",
  "judge-screen": "product",
  "statement-list": "programme",
  rerun: (key: string) => (key === PRODUCT_UNAVAILABLE ? "product" : "suite"),
  "product-answer": "product",
  "fix-adapter": "adapter",
  "fix-suite": "suite",
  "resolve-blocker": "product",
  "inspect-record": "suite",
  warning: (key: string) => (key.startsWith("pending-errata:") ? "suite" : "product"),
} as const satisfies Record<Action, WorklistOwner | ((key: string) => WorklistOwner)>;

const ACTION_ORDER = Object.keys(ACTIONS) as Action[];
function ownerFor(action: Action, key: string): WorklistOwner {
  const owner = ACTIONS[action];
  return typeof owner === "function" ? owner(key) : owner;
}

export function publicHttpStatuses(result: Pick<CaseResult, "httpStatuses" | "evidence">): number[] {
  const values = result.httpStatuses ?? result.evidence?.map(({ response }) => response.status) ?? [];
  return [...new Set(values.filter((status) => Number.isInteger(status) && status >= 100 && status <= 599))].sort(byStatus);
}

function publicationRecord(row: Selected, codes: readonly ReasonCode[]): WorklistRecord {
  const core = coreRecords.get(row.id);
  return {
    id: row.id,
    verdict: row.verdict,
    reasonCodes: codes,
    ...(core && {
      requirement: { coreLine: core.coreLine, text: core.text, href: `${coreRoot}#L${core.coreLine}` },
    }),
  };
}

function reasonCodes(row: Selected): ReasonCode[] {
  const codes = row.reasons.flatMap(({ code }) => {
    const parsed = parseReasonCode(code);
    return parsed ? [parsed] : [];
  });
  return [...new Set(codes)].sort(compare);
}

type Cause = readonly [Action, string];
const causeId = ([action, key]: Cause) => JSON.stringify([action, key]);
const warningReason = (code: ReasonCode) => kindOf(code) === "pending-errata" || kindOf(code) === "should-departure";

function codeCause(code: ReasonCode, productUnavailable: boolean): Cause {
  const key = keyOf(code) ?? code;
  switch (kindOf(code)) {
    case "blocked-by":
      return ["resolve-blocker", key];
    case "control":
      return key.startsWith("capability:") ? ["capability", key.slice("capability:".length)] : ["supply-control", key];
    case "input": {
      if (key.startsWith("capability:")) {
        return ["capability", key.slice("capability:".length)];
      }
      if (key.startsWith("review:")) {
        return ["judge-screen", key.slice("review:".length)];
      }
      if (key === INPUT.statementList || key === INPUT.statementTrustRoot || key === INPUT.implementationStatement) {
        return ["statement-list", key];
      }
      return ["supply-input", key];
    }
    case "fixture":
      return ["supply-fixture", key];
    case "product-answered":
      return ["product-answer", key];
    case "adapter-error":
      return ["fix-adapter", code];
    case "suite-error":
      return ["fix-suite", code];
    case "rerun":
      return ["rerun", productUnavailable ? PRODUCT_UNAVAILABLE : "undecided"];
    case "pending-errata":
    case "should-departure":
      return ["warning", code];
    default:
      return ["inspect-record", code];
  }
}

function failureStatuses(cases: readonly CaseEvidence[]): Map<string, Set<number>> {
  const byCase = new Map<string, Set<number>>();
  for (const row of cases) {
    if (row.outcome === "fail") {
      const statuses = byCase.get(row.caseId) ?? new Set<number>();
      for (const status of publicHttpStatuses(row)) {
        statuses.add(status);
      }
      byCase.set(row.caseId, statuses);
    }
  }
  return byCase;
}

function failedObservations(
  row: Selected,
  cases: ReadonlyMap<string, ReadonlySet<number>>
): NonNullable<WorklistItem["observed"]> {
  const caseIds = new Set(
    row.caseIds.map((id) => (id.endsWith(`@${row.id}`) ? id.slice(0, -(row.id.length + 1)) : id))
  );
  return [...caseIds].sort(compare).flatMap((caseId) => {
    const statuses = cases.get(caseId);
    return statuses ? [{ caseId, httpStatuses: [...statuses].sort(byStatus) }] : [];
  });
}

function assignCauses(open: ReadonlyMap<string, Selected>) {
  const causes = new Map<string, Map<string, Cause>>();
  const dependents = new Map<string, Set<string>>();
  const links: Array<{ from: string; to: string }> = [];
  const queue: Array<{ id: string; cause: Cause }> = [];
  const hasBlockingCause = (id: string) =>
    [...(causes.get(id)?.values() ?? [])].some(([action]) => action !== "warning");
  const add = (id: string, cause: Cause, propagate = true) => {
    const current = causes.get(id) ?? new Map<string, Cause>();
    const identity = causeId(cause);
    if (!current.has(identity)) {
      current.set(identity, cause);
      causes.set(id, current);
      if (propagate && cause[0] !== "warning") {
        queue.push({ id, cause });
      }
    }
  };
  const drain = () => {
    for (const { id, cause } of queue) {
      for (const dependent of dependents.get(id) ?? []) {
        add(dependent, cause);
      }
    }
    queue.length = 0;
  };

  for (const row of open.values()) {
    const codes = reasonCodes(row);
    const productUnavailable = codes.some(
      (code) => code === `input:${INPUT.deployedAccount}` || code === `input:${INPUT.httpTarget}`
    );
    if (row.verdict === "fail") {
      add(row.id, ["fix-fail", row.id]);
    }

    let assigned = false;
    for (const code of codes) {
      if (warningReason(code)) {
        add(row.id, codeCause(code, productUnavailable));
        continue;
      }
      if (row.verdict === "warning" || (row.verdict === "fail" && kindOf(code) === "violation")) {
        continue;
      }
      if (kindOf(code) === "blocked-by") {
        // A contradictory reason on another verdict remains visible in reasonCodes, not as a graph edge.
        if (row.verdict !== "not-run") {
          continue;
        }
        const blocker = keyOf(code);
        if (blocker) {
          const verdict = open.get(blocker)?.verdict;
          if (verdict === "fail" || verdict === "not-run") {
            const waiting = dependents.get(blocker) ?? new Set<string>();
            waiting.add(row.id);
            dependents.set(blocker, waiting);
            links.push({ from: row.id, to: blocker });
            assigned = true;
            continue;
          }
        }
      }
      add(row.id, codeCause(code, productUnavailable));
      assigned = true;
    }
    if (row.verdict === "warning" && !causes.has(row.id)) {
      add(row.id, ["warning", "missing-reason"]);
    } else if (row.verdict !== "warning" && row.verdict !== "fail" && !assigned) {
      add(row.id, ["inspect-record", "missing-reason"]);
    }
  }

  // Each distinct actionable root walks all of its dependents; adding a pair once terminates cycles.
  drain();
  const unresolved = links.filter(({ to }) => !hasBlockingCause(to));
  const rooted = new Set(unresolved.filter(({ from }) => hasBlockingCause(from)).map(({ from }) => from));
  for (const { from, to } of unresolved) {
    // In a closed unresolved branch, keep the direct blocker rather than making its cycle a terminal root.
    add(from, ["resolve-blocker", to], rooted.has(from));
  }
  drain();
  return causes;
}

const FINDING_ORDER = ["fail", "not-run", "inconclusive", "pass"] as const;
function findingList(findings: readonly Finding[], key: string): CapabilityFinding[] {
  return findings
    .filter(({ item }) => item === key)
    .map((finding) => {
      const code = "reason" in finding ? parseReasonCode(finding.reason.code) : undefined;
      return { answer: finding.answer, outcome: finding.outcome, ...(code && { reasonCode: code }) };
    })
    .sort(
      (a, b) =>
        FINDING_ORDER.indexOf(a.outcome) - FINDING_ORDER.indexOf(b.outcome) ||
        compare(a.reasonCode ?? "", b.reasonCode ?? "") ||
        compare(String(a.answer), String(b.answer))
    );
}

interface Group {
  readonly cause: Cause;
  readonly records: WorklistRecord[];
}

/** This presentation never changes a selected verdict: every row joins each known independent cause. */
export function buildWorklist({ records, cases = [], capabilities = [] }: WorklistInput): Worklist | undefined {
  if (records === undefined) {
    return undefined;
  }
  const open = new Map<string, Selected>();
  for (const row of records) {
    if (row.state === "selected" && row.verdict !== "pass") {
      open.set(row.id, row);
    }
  }
  const causes = assignCauses(open);
  const groups = new Map<string, Group>();
  const blockingCounts = new Map<string, number>();
  for (const row of open.values()) {
    const rowCauses = [...(causes.get(row.id)?.values() ?? [])];
    blockingCounts.set(row.id, rowCauses.filter(([action]) => action !== "warning").length);
    const projected = publicationRecord(row, reasonCodes(row));
    for (const cause of rowCauses) {
      const key = causeId(cause);
      const group = groups.get(key) ?? { cause, records: [] };
      group.records.push(projected);
      groups.set(key, group);
    }
  }

  const byCase = failureStatuses(cases);
  const items: WorklistItem[] = [...groups.values()].map(({ cause: [action, key], records: members }) => {
    const primary = action === "fix-fail" ? open.get(key) : undefined;
    const observed = primary ? failedObservations(primary, byCase) : [];
    const capabilityFindings = action === "capability" ? findingList(capabilities, key) : [];
    const [first] = capabilityFindings;
    return {
      action,
      key,
      owner: ownerFor(action, key),
      records: members.sort((a, b) => compare(a.id, b.id)),
      touches: members.length,
      decides: action === "warning" ? 0 : members.filter(({ id }) => blockingCounts.get(id) === 1).length,
      ...(observed.length && { observed }),
      ...(first && {
        capability: { outcome: first.outcome, ...(first.reasonCode && { reasonCode: first.reasonCode }) },
        capabilityFindings,
      }),
    };
  });
  const actionCompare = (a: WorklistItem, b: WorklistItem) =>
    ACTION_ORDER.indexOf(a.action) - ACTION_ORDER.indexOf(b.action) || compare(a.key, b.key);
  return {
    actions: items.filter(({ action }) => action !== "warning").sort((a, b) => b.decides - a.decides || actionCompare(a, b)),
    warnings: items.filter(({ action }) => action === "warning").sort((a, b) => b.touches - a.touches || actionCompare(a, b)),
  };
}

export function worklistForReport(
  report: Pick<ConformanceReport, "records" | "requirements" | "clauseCases" | "capabilityConsistency">
): Worklist | undefined {
  return buildWorklist({
    records: report.records,
    cases: [...report.requirements.flatMap(({ cases }) => cases), ...report.clauseCases],
    capabilities: report.capabilityConsistency?.findings,
  });
}
