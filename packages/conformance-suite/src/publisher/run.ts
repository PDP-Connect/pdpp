// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Runs each reference document through the check that decides its role, and reduces the result to the form the
// pinned expected file holds: one status per check and per rule.

import { inspectProfilePublisherEvidence } from "../profile-publisher.ts";
import { inspectReportClassification } from "../report/classification.ts";
import { sha256 } from "./finding.ts";
import { referenceTargets } from "./reference.ts";
import { inspectRegistryEntry } from "./registry-entry.ts";
import { inspectReportVerdicts } from "./report-verdicts.ts";
import { inspectRuntimeRecords } from "./runtime-records.ts";

export interface CheckResult {
  readonly findings: Readonly<Record<string, string>>;
  readonly status: string;
}
export type DocumentResult = Readonly<Record<string, CheckResult>>;

function reduce(findings: readonly { rule: string; status: string }[], status: string): CheckResult {
  return {
    status,
    findings: Object.fromEntries(
      findings.map(({ rule, status: s }) => [rule, s] as const).sort((a, b) => a[0].localeCompare(b[0]))
    ),
  };
}

function classification(bytes: Uint8Array): CheckResult {
  const { checks } = inspectReportClassification(bytes);
  const findings = checks.map(({ clauseId, status }) => ({
    rule: clauseId,
    status: status === "pass" ? "pass" : "fail",
  }));
  return reduce(findings, findings.some(({ status }) => status === "fail") ? "fail" : "pass");
}

function profile(bytes: Uint8Array): CheckResult {
  const result = inspectProfilePublisherEvidence(bytes);
  return reduce(
    result.findings.map(({ check, status }) => ({ rule: check, status })),
    result.status
  );
}

const inspectors: Readonly<Record<string, Readonly<Record<string, (bytes: Uint8Array) => CheckResult>>>> = {
  "runtime-output": { "runtime-record-envelope": (b) => fromInspection(inspectRuntimeRecords(b)) },
  "report-full": { "report-verdicts": (b) => fromInspection(inspectReportVerdicts(b)) },
  "report-shareable": {
    "report-classification": classification,
    "report-verdicts": (b) => fromInspection(inspectReportVerdicts(b)),
  },
  "registry-entry": { "registry-entry-cessation": (b) => fromInspection(inspectRegistryEntry(b)) },
};

function fromInspection(result: { findings: readonly { rule: string; status: string }[]; status: string }) {
  return reduce(result.findings, result.status);
}

export function evaluateDocument(target: string, bytes: Uint8Array): DocumentResult {
  const checks = target.startsWith("profile-") ? { "profile-publisher-observations": profile } : inspectors[target];
  if (!checks) {
    throw new Error(`No check is bound to reference target ${target}.`);
  }
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => [name, check(bytes)]));
}

export interface ExpectedDocument {
  readonly results: DocumentResult;
  readonly sha256: string | null;
}

/** The whole pinned result of every reference document, keyed `<target>/<document>`. */
export function observeAll(): Record<string, ExpectedDocument> {
  const entries: [string, ExpectedDocument][] = [];
  for (const [target, documents] of Object.entries(referenceTargets())) {
    for (const [name, { bytes, pinned }] of Object.entries(documents)) {
      entries.push([
        `${target}/${name}`,
        { sha256: pinned ? sha256(bytes) : null, results: evaluateDocument(target, bytes) },
      ]);
    }
  }
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
}
