// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { SPEC_SOURCE } from "../requirements/catalog.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import type { RecordSummary } from "./record-result.ts";
import type { CaseResult, ConformanceReport } from "./result.ts";
import { INPUT, keyOf, kindOf, parseReasonCode, type ReasonCode } from "./verdict.ts";

type Selected = Extract<RecordSummary, { state: "selected" }>;
type Finding = NonNullable<ConformanceReport["capabilityConsistency"]>["findings"][number];
type CaseEvidence = Pick<CaseResult, "caseId" | "outcome" | "httpStatuses" | "evidence">;
type Action =
  | "fix-fail" | "capability" | "supply-control" | "supply-input" | "supply-fixture"
  | "judge-screen" | "statement-list" | "rerun" | "product-answer" | "fix-adapter"
  | "fix-suite" | "resolve-blocker" | "inspect-record" | "warning";

export interface WorklistRecord {
  readonly id: string;
  readonly verdict: Selected["verdict"];
  readonly reasonCodes: readonly ReasonCode[];
  readonly requirement?: { readonly coreLine: number; readonly text: string; readonly href: string };
}

export interface WorklistItem {
  readonly action: Action;
  readonly key: string;
  readonly records: readonly WorklistRecord[];
  /** Only metadata already eligible for publication. Never URL, request/response content, or violation prose. */
  readonly observed?: readonly { readonly caseId: string; readonly httpStatuses: readonly number[] }[];
  readonly capability?: { readonly outcome: Finding["outcome"]; readonly reasonCode?: ReasonCode };
}

export interface Worklist {
  readonly actions: readonly WorklistItem[];
  readonly warnings: readonly WorklistItem[];
}

interface WorklistInput {
  readonly records?: readonly RecordSummary[] | undefined;
  readonly cases?: readonly CaseEvidence[];
  readonly capabilities?: readonly Finding[] | undefined;
}

const coreRecords = new Map(CORE_RECORDS.map((record) => [record.id, record]));
// At the locked Core revision the canonical document is at the repository root.
const coreRoot = `https://github.com/PDP-Connect/pdpp/blob/${SPEC_SOURCE.revision}/spec-core.md`;

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export function publicHttpStatuses(result: Pick<CaseResult, "httpStatuses" | "evidence">): number[] {
  const values = result.httpStatuses ?? result.evidence?.map(({ response }) => response.status) ?? [];
  return [...new Set(values.filter((status) => Number.isInteger(status) && status >= 100 && status <= 599))];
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
  return row.reasons.flatMap(({ code }) => {
    const parsed = parseReasonCode(code);
    return parsed ? [parsed] : [];
  });
}

function primaryAction(codes: readonly ReasonCode[], id: string): readonly [Action, string] {
  const code = codes[0];
  if (!code) return ["inspect-record", id];
  const key = keyOf(code) ?? id;
  switch (kindOf(code)) {
    case "blocked-by": return ["resolve-blocker", key];
    case "control": return key.startsWith("capability:") ? ["capability", key.slice("capability:".length)] : ["supply-control", key];
    case "input": {
      if (key.startsWith("capability:")) return ["capability", key.slice("capability:".length)];
      if (key.startsWith("review:")) return ["judge-screen", key.slice("review:".length)];
      if (key === INPUT.statementList || key === INPUT.statementTrustRoot || key === INPUT.implementationStatement) {
        return ["statement-list", key];
      }
      return ["supply-input", key];
    }
    case "fixture": return ["supply-fixture", key];
    case "product-answered": return ["product-answer", key];
    case "adapter-error": return ["fix-adapter", id];
    case "suite-error": return ["fix-suite", id];
    case "rerun": return ["rerun", "undecided"];
    default: return ["inspect-record", id];
  }
}

function failedObservations(row: Selected, cases: ReadonlyMap<string, CaseEvidence>): NonNullable<WorklistItem["observed"]> {
  const caseIds = new Set(row.caseIds.map((id) =>
    id.endsWith(`@${row.id}`) ? id.slice(0, -(row.id.length + 1)) : id
  ));
  return [...caseIds].flatMap((caseId) => {
    const result = cases.get(caseId);
    return result?.outcome === "fail" ? [{ caseId, httpStatuses: publicHttpStatuses(result) }] : [];
  });
}

/** Follow only edges from Not run records. A cycle without a path to a Fail supplies no endpoint. */
function terminalFailureByRecord(open: ReadonlyMap<string, Selected>): ReadonlyMap<string, string> {
  const dependents = new Map<string, string[]>();
  const failures: string[] = [];
  for (const row of open.values()) {
    if (row.verdict === "fail") {
      failures.push(row.id);
      continue;
    }
    if (row.verdict !== "not-run") continue;
    for (const code of reasonCodes(row)) {
      const blocker = kindOf(code) === "blocked-by" ? keyOf(code) : undefined;
      if (blocker === undefined) continue;
      const waiting = dependents.get(blocker);
      if (waiting) waiting.push(row.id);
      else dependents.set(blocker, [row.id]);
    }
  }

  // Walk the edges backwards. The first (lexically smallest) reachable Fail owns each record;
  // any later Fail reaching that record cannot win for its dependents either.
  const terminal = new Map<string, string>();
  for (const failure of failures.sort(compare)) {
    const pending = [failure];
    while (pending.length !== 0) {
      const blocker = pending.pop();
      if (blocker === undefined) continue;
      for (const id of dependents.get(blocker) ?? []) {
        if (terminal.has(id)) continue;
        terminal.set(id, failure);
        pending.push(id);
      }
    }
  }
  return terminal;
}

const sameAction = (action: Action, key: string) => JSON.stringify([action, key]);

/** A deterministic allocation: each selected non-Pass record has one next action; the ledger keeps all its reasons. */
export function buildWorklist({ records, cases = [], capabilities = [] }: WorklistInput): Worklist | undefined {
  const open = new Map<string, Selected>();
  for (const row of records ?? []) {
    if (row.state === "selected" && row.verdict !== "pass") open.set(row.id, row);
  }
  const findings = capabilities.filter(({ outcome }) => outcome !== "pass");
  if (records === undefined && findings.length === 0) return undefined;

  const byCase = new Map(cases.map((row) => [row.caseId, row]));
  const items = new Map<string, WorklistItem & { records: WorklistRecord[] }>();
  const group = (action: Action, key: string) => {
    const id = sameAction(action, key);
    const existing = items.get(id);
    if (existing) return existing;
    const created: WorklistItem & { records: WorklistRecord[] } = { action, key, records: [] };
    items.set(id, created);
    return created;
  };

  for (const row of open.values()) {
    if (row.verdict !== "fail") continue;
    const base = group("fix-fail", row.id);
    const observed = failedObservations(row, byCase);
    const item = observed.length ? { ...base, observed } : base;
    item.records.push(publicationRecord(row, reasonCodes(row)));
    items.set(sameAction("fix-fail", row.id), item);
  }
  const terminalFailures = terminalFailureByRecord(open);
  for (const row of open.values()) {
    if (row.verdict === "fail") continue;
    const codes = reasonCodes(row);
    const projected = publicationRecord(row, codes);
    if (row.verdict === "warning") {
      group("warning", codes[0] ?? row.id).records.push(projected);
      continue;
    }
    const blocker = terminalFailures.get(row.id);
    if (blocker !== undefined) {
      group("fix-fail", blocker).records.push(projected);
      continue;
    }
    const [action, key] = primaryAction(codes, row.id);
    group(action, key).records.push(projected);
  }
  for (const finding of findings) {
    const entry = group("capability", finding.item);
    const code = "reason" in finding ? parseReasonCode(finding.reason.code) : undefined;
    items.set(sameAction("capability", finding.item), {
      ...entry, capability: { outcome: finding.outcome, ...(code && { reasonCode: code }) },
    });
  }

  const actionOrder: readonly Action[] = [
    "fix-fail", "capability", "supply-control", "supply-input", "supply-fixture", "judge-screen",
    "statement-list", "rerun", "product-answer", "fix-adapter", "fix-suite", "resolve-blocker", "inspect-record", "warning",
  ];
  const ordered = [...items.values()].sort((a, b) =>
    actionOrder.indexOf(a.action) - actionOrder.indexOf(b.action) ||
    (a.action === "fix-fail" && b.action === "fix-fail" ? b.records.length - a.records.length : 0) ||
    compare(a.key, b.key)
  );
  return { actions: ordered.filter(({ action }) => action !== "warning"), warnings: ordered.filter(({ action }) => action === "warning") };
}

export function worklistForReport(report: Pick<ConformanceReport, "records" | "requirements" | "clauseCases" | "capabilityConsistency">): Worklist | undefined {
  return buildWorklist({
    records: report.records,
    cases: [...report.requirements.flatMap(({ cases }) => cases), ...report.clauseCases],
    capabilities: report.capabilityConsistency?.findings,
  });
}
