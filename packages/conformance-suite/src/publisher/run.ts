// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Runs each reference document through the check that decides its role, and reduces the result to the form the
// pinned expected file holds: one status per check and per rule.

import { inspectProfilePublisherEvidence } from "../profile-publisher.ts";
import { inspectReportClassification } from "../report/classification.ts";
import type { Role } from "../requirements/catalog.ts";
import type { ExecutableEvidenceProfile, ProcedureInspection } from "./evidence-profile.ts";
import { inspectEvidenceProfile } from "./evidence-profile.ts";
import { classificationStatus, InvalidPublisherDocument, rollUp, sha256 } from "./finding.ts";
import type { ReferenceProcedure } from "./procedure-reference.ts";
import { evidenceProfileReferences, processingProfileReferences } from "./procedure-reference.ts";
import type { ExecutableProcessingProfile } from "./processing-profile.ts";
import { inspectProcessingProfile } from "./processing-profile.ts";
import { REFERENCE_REPORT_ROLES, referenceTargets } from "./reference.ts";
import { inspectRegistryEntry } from "./registry-entry.ts";
import { inspectReportVerdicts } from "./report-verdicts.ts";
import { RUNTIME_FAULTS, referenceRuntime } from "./reference-runtime.ts";
import { observeIngestConflict, REFERENCE_INGEST_FORM } from "./runtime-ingest.ts";
import { inspectRuntimeRecords } from "./runtime-records.ts";

export interface CheckResult {
  readonly findings: Readonly<Record<string, string>>;
  readonly status: string;
  readonly reasonCode?: string;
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
  const findings = checks.map(({ clauseId, status }) => ({ rule: clauseId, status: classificationStatus(status) }));
  return reduce(findings, rollUp(findings.map((finding) => ({ ...finding, reason: "" }))));
}

function profile(bytes: Uint8Array): CheckResult {
  const result = inspectProfilePublisherEvidence(bytes);
  return reduce(
    result.findings.map(({ check, status }) => ({ rule: check, status })),
    result.status
  );
}

type DocumentCheck = (bytes: Uint8Array, roles?: readonly Role[]) => CheckResult;
const reportVerdicts: DocumentCheck = (bytes, roles) => fromInspection(inspectReportVerdicts(bytes, roles));

const inspectors: Readonly<Record<string, Readonly<Record<string, DocumentCheck>>>> = {
  "runtime-output": { "runtime-record-envelope": (b) => fromInspection(inspectRuntimeRecords(b)) },
  "report-full": { "report-verdicts": reportVerdicts },
  "report-shareable": {
    "report-classification": classification,
    "report-verdicts": reportVerdicts,
  },
  "registry-entry": { "registry-entry-cessation": (b) => fromInspection(inspectRegistryEntry(b)) },
};

function fromInspection(result: { findings: readonly { rule: string; status: string }[]; status: string }) {
  return reduce(result.findings, result.status);
}

/**
 * A document a check cannot read is an input the publisher supplied badly, not a defect of the suite: its status is
 * incomplete and says so. (The 12-12 attempt read a partly supplied clause as a suite error; a review found that P1.)
 * Only the checks' own refusal to read a document is mapped. Any other error is a defect and still throws.
 */
const UNREADABLE_DOCUMENT =
  /^(The supplied|Supply a|The encoded data was not valid)/u;

function readable(name: string, check: DocumentCheck): DocumentCheck {
  return (bytes, roles) => {
    try {
      return check(bytes, roles);
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        error instanceof InvalidPublisherDocument ||
        (error instanceof Error && UNREADABLE_DOCUMENT.test(error.message))
      ) {
        return { status: "incomplete", findings: {}, reasonCode: `${name}: document-unreadable` };
      }
      throw error;
    }
  };
}

export function evaluateDocument(target: string, bytes: Uint8Array, roles?: readonly Role[]): DocumentResult {
  const checks = target.startsWith("profile-") ? { "profile-publisher-observations": profile } : inspectors[target];
  if (!checks) {
    throw new Error(`No check is bound to reference target ${target}.`);
  }
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => [name, readable(name, check)(bytes, roles)]));
}

export interface ExpectedDocument {
  readonly results: DocumentResult;
  readonly sha256: string | null;
}

/** An executable reference profile and the check that runs it. Its code, not bytes, is the reference. */
interface ProcedureTarget {
  readonly check: string;
  readonly inspect: (profile: never) => Promise<ProcedureInspection>;
  readonly references: () => Readonly<Record<string, ReferenceProcedure<unknown>>>;
}

const procedureTargets: Readonly<Record<string, ProcedureTarget>> = {
  "evidence-profile": {
    check: "evidence-profile-procedure",
    inspect: inspectEvidenceProfile as (profile: never) => Promise<ProcedureInspection>,
    references: evidenceProfileReferences,
  },
  "processing-profile": {
    check: "processing-profile-procedure",
    inspect: inspectProcessingProfile as (profile: never) => Promise<ProcedureInspection>,
    references: processingProfileReferences,
  },
};

/** Run the check bound to a procedure target on one executable profile. */
export async function evaluateProcedure(
  target: "evidence-profile" | "processing-profile",
  executable: ExecutableEvidenceProfile | ExecutableProcessingProfile
): Promise<DocumentResult> {
  const bound = procedureTargets[target];
  if (!bound) {
    throw new Error(`No check is bound to reference target ${target}.`);
  }
  return { [bound.check]: fromInspection(await bound.inspect(executable as never)) };
}

/**
 * What each ingest twin must break. Every twin flips ONE thing the producer or the owner reads: the status, the body,
 * the idempotent retry, or the owner's view. (Core 4.2-2a: the producer; 4.2-2b: the owner.)
 */
export const INGEST_BREAKS: Readonly<Record<string, readonly string[]>> = {
  conforming: [],
  "ingest-accepts-conflicting-write-silently": ["4.2-2a"],
  "ingest-reports-conflict-with-a-success-status": ["4.2-2a"],
  "ingest-conflict-body-names-no-conflict": ["4.2-2a"],
  "ingest-conflict-body-omits-the-key": ["4.2-2a"],
  "ingest-overwrites-on-conflict": ["4.2-2a"],
  "ingest-answers-404-and-lists-the-key": ["4.2-2a"],
  "ingest-special-cases-the-fixed-probe": ["4.2-2a", "4.2-2b"],
  "ingest-hides-conflict-from-owner": ["4.2-2b"],
};

/** The suite's own exchanges with a running ingest, decided from the status and body each one returned. */
export async function evaluateRuntimeIngest(fault?: (typeof RUNTIME_FAULTS)[number]): Promise<DocumentResult> {
  const running = await referenceRuntime(fault ? [fault] : []).ingest();
  try {
    const { findings, exchanges } = await observeIngestConflict(running.url, REFERENCE_INGEST_FORM);
    if (exchanges.length === 0) {
      throw new Error("The ingest check captured no exchange.");
    }
    return { "runtime-ingest-conflict": fromInspection({ findings, status: rollUp(findings) }) };
  } finally {
    await running.close();
  }
}

/** Every reference, document or procedure, with the rules each twin must break. */
export function referenceBreaks(): Readonly<Record<string, readonly string[]>> {
  const entries: (readonly [string, readonly string[]])[] = [];
  for (const [target, documents] of Object.entries(referenceTargets())) {
    entries.push(...Object.entries(documents).map(([name, { breaks }]) => [`${target}/${name}`, breaks] as const));
  }
  for (const [target, { references }] of Object.entries(procedureTargets)) {
    entries.push(...Object.entries(references()).map(([name, { breaks }]) => [`${target}/${name}`, breaks] as const));
  }
  entries.push(...Object.entries(INGEST_BREAKS).map(([name, breaks]) => [`runtime-ingest/${name}`, breaks] as const));
  return Object.fromEntries(entries);
}

/** The whole pinned result of every reference, keyed `<target>/<document>`. A procedure has no digest to pin. */
export async function observeAll(): Promise<Record<string, ExpectedDocument>> {
  const entries: [string, ExpectedDocument][] = [];
  for (const [target, documents] of Object.entries(referenceTargets())) {
    for (const [name, { bytes, pinned }] of Object.entries(documents)) {
      entries.push([
        `${target}/${name}`,
        { sha256: pinned ? sha256(bytes) : null, results: evaluateDocument(target, bytes, REFERENCE_REPORT_ROLES) },
      ]);
    }
  }
  for (const [target, { check, inspect, references }] of Object.entries(procedureTargets)) {
    for (const [name, { profile: executable }] of Object.entries(references())) {
      const result = await inspect(executable as never);
      entries.push([`${target}/${name}`, { sha256: null, results: { [check]: fromInspection(result) } }]);
    }
  }
  entries.push([`runtime-ingest/conforming`, { sha256: null, results: await evaluateRuntimeIngest() }]);
  for (const fault of Object.keys(INGEST_BREAKS).filter((name) => name !== "conforming") as (typeof RUNTIME_FAULTS)[number][]) {
    entries.push([`runtime-ingest/${fault}`, { sha256: null, results: await evaluateRuntimeIngest(fault) }]);
  }
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
}
