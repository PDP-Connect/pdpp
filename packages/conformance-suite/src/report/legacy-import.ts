// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Import of an assessment made before outcomes were the six verdicts of NORMS v3 Rule 4. A legacy
// file said "skip", "unsupported", "not-verified" or "not-tested". This module is the only place those
// words are still read, as input. Each row keeps its case and its place; none becomes a pass, and none
// becomes Not applicable, because a legacy file holds no Core condition and no evidence for one. A legacy
// advisory becomes a Warning; every other outcome the suite cannot type becomes an Error whose reason says
// the imported report carries no typed reason. Only suite-owned text and bounded labels
// leave this module, so nothing the target said can reach a published copy. A case label is
// published only when this suite registers that exact case; any other label (it may carry a
// value the target chose) becomes a neutral row label, and the source label stays in a private
// mapping that the published report never holds.
// Design: docs/design/conformance-report-model.md, section 7.

import { ALL_CASES } from "../suite.ts";
import { markdownFromText } from "./assessment-markdown.ts";
import { assessmentText } from "./assessment-view.ts";
import type { AssessmentSubject } from "./result.ts";
import type { Reason } from "./verdict.ts";
import { reason } from "./verdict.ts";

export class LegacyImportError extends Error {}

/** Outcomes a legacy or interim report can carry. Anything else is refused. */
const LEGACY_OUTCOMES = [
  "pass",
  "fail",
  "advisory",
  "skip",
  "unsupported",
  "not-tested",
  "not-applicable",
  "not-verified",
] as const;
type LegacyOutcome = (typeof LEGACY_OUTCOMES)[number];

/** What a legacy row becomes: Pass and Fail carry over, an advisory is a Warning, anything else cannot be typed. */
export type MigratedOutcome = "pass" | "fail" | "warning" | "error";
export type MigratedMethod = "protocol-visible" | "adapter-observed" | "not recorded";

/** Scope label of every row whose source case this suite does not register. */
export const UNREGISTERED_SCOPE = "unregistered";

export interface MigratedRow {
  /** Suite-owned text for a case this suite still has. Absent for any other case. */
  readonly assertion?: string;
  /** A case id this suite registers, or `unregistered-case-NNNN` (NNNN: the row's place in the legacy file). */
  readonly caseId: string;
  readonly httpStatuses?: readonly number[];
  /** Whether this suite version still registers the case. */
  readonly inSuite: boolean;
  readonly legacyOutcome: LegacyOutcome;
  readonly method: MigratedMethod;
  readonly outcome: MigratedOutcome;
  /** For a Warning or an Error: why, as a typed reason. Always present for them, absent for Pass and Fail. */
  readonly reason?: Reason;
  /** The numbered item or clause the case is filed under, or `unregistered`. */
  readonly scope: string;
  /** The assessed subject this row belongs to: the same public label as the assessment's subject. */
  readonly subject: string;
}

export interface MigratedAssessment {
  readonly counts: {
    /** Rows with no typed reason: every legacy outcome other than pass, fail and advisory. */
    readonly error: number;
    readonly fail: number;
    /** A legacy file never carries the evidence a Not applicable needs, so this is always zero. */
    readonly notApplicable: 0;
    readonly pass: number;
    readonly warning: number;
  };
  readonly deploymentScope: "test-deployment";
  readonly exitCode: 1 | 2;
  readonly header: string;
  readonly kind: "migrated-legacy-assessment";
  readonly legacyTallies: Readonly<Record<string, number>>;
  readonly rows: readonly MigratedRow[];
  readonly subject: AssessmentSubject;
  readonly verdict: string;
}

const CASE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}(?:\/[A-Za-z0-9._-]{1,120})+$/u;

const REASONS: Record<Exclude<LegacyOutcome, "pass" | "fail">, string> = {
  advisory:
    "The legacy report recorded an advisory: the target met the MUSTs the case checks but not a SHOULD it also observed.",
  skip: "Original case reason unavailable. The legacy report recorded a skip without its cause; a new run must observe the case or name the missing input.",
  unsupported:
    "A legacy unsupported is not Not applicable. It needs the Core condition and a scoped claim or authoritative metadata that the capability is absent.",
  "not-tested": "The legacy suite had no case for this duty, or the registered case did not run.",
  "not-applicable":
    "The published report keeps no applicability evidence. Restate the Core condition and its evidence in a new run.",
  "not-verified": "Original case reason unavailable. The published report did not keep the missing input.",
};

const suiteCases = (() => {
  let index: ReadonlyMap<string, string> | undefined;
  return () => {
    index ??= new Map(ALL_CASES.map(({ caseId, assertion }) => [caseId, assertion]));
    return index;
  };
})();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function outcomeOf(value: unknown): LegacyOutcome {
  if (typeof value !== "string" || !(LEGACY_OUTCOMES as readonly string[]).includes(value)) {
    throw new LegacyImportError("A case has an outcome this import does not recognize.");
  }
  return value as LegacyOutcome;
}

function validId(value: unknown): string {
  if (typeof value !== "string" || !CASE_ID.test(value)) {
    throw new LegacyImportError("A case ID is not a plain suite case identifier.");
  }
  return value;
}

function statusesOf(value: unknown): readonly number[] | undefined {
  if (!Array.isArray(value)) {
    return;
  }
  const found = [...new Set(value.filter((n): n is number => Number.isInteger(n) && n >= 100 && n <= 599))];
  return found.length > 0 ? found : undefined;
}

function methodOf(observation: unknown): MigratedMethod {
  const kind = isRecord(observation) ? observation.kind : undefined;
  return kind === "protocol-visible" || kind === "adapter-observed" ? kind : "not recorded";
}

/** What a source row becomes: the published label for it, with the source label kept apart. */
function publicLabel(sourceId: string, ordinal: number): { caseId: string; registered: boolean } {
  return suiteCases().has(sourceId)
    ? { caseId: sourceId, registered: true }
    : { caseId: `unregistered-case-${String(ordinal).padStart(4, "0")}`, registered: false };
}

function migrate(
  sourceId: string,
  ordinal: number,
  legacyOutcome: LegacyOutcome,
  source: Record<string, unknown> = {}
): MigratedRow {
  const { caseId, registered } = publicLabel(sourceId, ordinal);
  const assertion = suiteCases().get(caseId);
  const statuses = statusesOf(source.httpStatuses);
  const outcome = migratedOutcome(legacyOutcome);
  return {
    caseId,
    scope: registered ? (caseId.split("/", 1)[0] ?? caseId) : UNREGISTERED_SCOPE,
    subject: "",
    inSuite: assertion !== undefined,
    ...(assertion !== undefined && { assertion }),
    legacyOutcome,
    outcome,
    method: methodOf(source.observation),
    ...(statuses && { httpStatuses: statuses }),
    ...(outcome !== "pass" && outcome !== "fail" && { reason: importedReason(outcome, legacyOutcome) }),
  };
}

function migratedOutcome(legacy: LegacyOutcome): MigratedOutcome {
  switch (legacy) {
    case "pass":
    case "fail":
      return legacy;
    case "advisory":
      return "warning";
    default:
      return "error";
  }
}

/** The reason a row carries: a SHOULD departure for a Warning, else the suite's statement that the file has no typed reason. */
function importedReason(outcome: "warning" | "error", legacy: LegacyOutcome): Reason {
  const text = REASONS[legacy as keyof typeof REASONS];
  return outcome === "warning" ? reason.shouldDeparture(text) : reason.suiteError(text);
}

interface ReadRows {
  readonly rows: MigratedRow[];
  /** Published label to the label the legacy file used. Never published. */
  readonly sources: Map<string, string>;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one linear read-and-validate pass over the legacy file; each branch is a distinct refusal.
function readRows(input: unknown): ReadRows {
  if (!isRecord(input)) {
    throw new LegacyImportError("A legacy assessment must be a JSON object.");
  }
  const rows: MigratedRow[] = [];
  const sources = new Map<string, string>();
  const add = (sourceId: string, build: (ordinal: number) => MigratedRow) => {
    if ([...sources.values()].includes(sourceId)) {
      throw new LegacyImportError("A case appears more than once in the legacy assessment.");
    }
    const row = build(rows.length + 1);
    rows.push(row);
    sources.set(row.caseId, sourceId);
  };
  let recognized = false;
  if (isRecord(input.cases)) {
    recognized = true;
    for (const [id, outcome] of Object.entries(input.cases)) {
      const caseId = validId(id);
      const legacyOutcome = outcomeOf(outcome);
      add(caseId, (ordinal) => migrate(caseId, ordinal, legacyOutcome));
    }
  }
  const fromCase = (entry: unknown) => {
    const source = isRecord(entry) ? entry : {};
    const caseId = validId(source.caseId);
    const legacyOutcome = outcomeOf(source.outcome);
    add(caseId, (ordinal) => migrate(caseId, ordinal, legacyOutcome, source));
  };
  if (Array.isArray(input.requirements)) {
    recognized = true;
    for (const requirement of input.requirements) {
      const group = isRecord(requirement) ? requirement : {};
      const entries = Array.isArray(group.cases) ? group.cases : [];
      // A requirement-level fail is a fact the case rows cannot carry. Importing only the cases
      // would drop it and could report no failure, so the file is refused, never rewritten as a case.
      const caseFailed = entries.some((entry) => isRecord(entry) && entry.outcome === "fail");
      if (group.outcome === "fail" && !caseFailed) {
        throw new LegacyImportError(
          "A legacy requirement failed without a failed case. This import cannot carry that result, so it refuses the file."
        );
      }
      for (const entry of entries) {
        fromCase(entry);
      }
    }
  }
  if (Array.isArray(input.clauseCases)) {
    recognized = true;
    for (const entry of input.clauseCases) {
      fromCase(entry);
    }
  }
  if (Array.isArray(input.requirements)) {
    for (const requirement of input.requirements) {
      const missing =
        isRecord(requirement) && Array.isArray(requirement.missingCaseIds) ? requirement.missingCaseIds : [];
      for (const id of missing) {
        const caseId = validId(id);
        add(caseId, (ordinal) => ({
          ...migrate(caseId, ordinal, "not-tested"),
          reason: reason.suiteError("The registered case did not run in the legacy assessment."),
        }));
      }
    }
  }
  if (!recognized) {
    throw new LegacyImportError("This is not a legacy assessment: it has no case outcomes.");
  }
  if (rows.length === 0) {
    throw new LegacyImportError("The legacy assessment contains no cases.");
  }
  return { rows, sources };
}

/** Published row label to legacy label, per migrated assessment. Held here so no published copy carries it. */
const privateSources = new WeakMap<MigratedAssessment, ReadonlyMap<string, string>>();

/** The legacy label behind each published row label. For the operator's own use; never publish it. */
export function legacySourceLabels(migrated: MigratedAssessment): ReadonlyMap<string, string> {
  return privateSources.get(migrated) ?? new Map();
}

/** Every case the legacy assessment listed is still present, once. A dropped assertion is refused. */
export function assertNoDrops(legacyCaseIds: readonly string[], migrated: MigratedAssessment): void {
  const kept = new Set(legacySourceLabels(migrated).values());
  const dropped = legacyCaseIds.filter((id) => !kept.has(id));
  if (dropped.length > 0) {
    throw new LegacyImportError(
      `The import dropped ${dropped.length} assertion(s), first at place ${legacyCaseIds.indexOf(dropped[0] ?? "") + 1}.`
    );
  }
}

/** A subject label that may be published: short plain words, no URL, no long hex or hash value. */
const PUBLIC_LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,63}$/u;
const OPAQUE_VALUE = /[0-9a-f]{24,}|sha256|:\/\//iu;

function publicLabelOf(value: unknown, what: string): string {
  if (typeof value !== "string" || !PUBLIC_LABEL.test(value) || OPAQUE_VALUE.test(value)) {
    throw new LegacyImportError(`The ${what} is not a plain public label.`);
  }
  return assessmentText(value);
}

/** The subject may come from a file the caller wrote, so its shape is checked, not trusted. */
function publicSubject(input: unknown): AssessmentSubject {
  const subject = isRecord(input) ? input : {};
  const { limits } = subject;
  if (!Array.isArray(limits)) {
    throw new LegacyImportError("The subject limits must be a list of plain public labels.");
  }
  return {
    id: publicLabelOf(subject.id, "subject id"),
    version: publicLabelOf(subject.version, "subject version"),
    limits: limits.map((limit) => publicLabelOf(limit, "subject limit")),
  };
}

export const TALLY_KEYS = ["pass", "fail", "advisory", "skip", "unsupported", "not-tested"] as const;

/** Migrate a legacy assessment. The result is never complete and never Not applicable. */
export function importLegacyAssessment(input: unknown, subject: AssessmentSubject): MigratedAssessment {
  const publicOf = publicSubject(subject);
  const { rows: read, sources } = readRows(input);
  const rows = read.map((row) => ({ ...row, subject: publicOf.id }));
  const tallies: Record<string, number> = Object.fromEntries(TALLY_KEYS.map((key) => [key, 0]));
  for (const { legacyOutcome } of rows) {
    tallies[legacyOutcome] = (tallies[legacyOutcome] ?? 0) + 1;
  }
  const count = (outcome: MigratedOutcome) => rows.filter((row) => row.outcome === outcome).length;
  const counts = {
    pass: count("pass"),
    fail: count("fail"),
    warning: count("warning"),
    notApplicable: 0 as const,
    error: count("error"),
  };
  const exitCode = counts.fail > 0 ? 1 : 2;
  const named = `${publicOf.id} ${publicOf.version}`;
  const lead = exitCode === 1 ? "Assessment found failures." : "Assessment incomplete.";
  const migrated: MigratedAssessment = {
    kind: "migrated-legacy-assessment",
    subject: publicOf,
    deploymentScope: "test-deployment",
    header: `${lead} ${named} migrated from a legacy report: ${counts.pass} of ${rows.length} checks passed, ${counts.fail} failed, ${counts.error} have no typed reason (Error). This result does not establish complete conformance.`,
    verdict:
      exitCode === 1
        ? "at least one legacy assertion failed"
        : `assessment incomplete (${counts.error} Error: migrated results carry no typed reason or evidence references)`,
    exitCode,
    counts,
    legacyTallies: tallies,
    rows,
  };
  privateSources.set(migrated, sources);
  return migrated;
}

export function renderMigratedText(migrated: MigratedAssessment): string {
  const lines = [
    migrated.header,
    `Assessment: ${migrated.subject.id} v${migrated.subject.version}`,
    `Limits: ${migrated.subject.limits.join(", ") || "none specified"}`,
    "Scope: test deployment. Production attribution is open.",
    `Verdict: ${migrated.verdict}`,
    `Legacy tallies: ${Object.entries(migrated.legacyTallies)
      .map(([key, value]) => `${key} ${value}`)
      .join(", ")}`,
    "",
    "Cases",
  ];
  for (const row of migrated.rows) {
    lines.push(
      `${row.outcome.toUpperCase()} · ${row.caseId} · was ${row.legacyOutcome} · method ${row.method} · subject ${row.subject}`
    );
    if (row.assertion) {
      lines.push(`  Asserts: ${assessmentText(row.assertion)}`);
    }
    if (row.reason) {
      lines.push(`  Reason: ${row.reason.code} · ${row.reason.text}`);
    }
    if (row.httpStatuses) {
      lines.push(`  HTTP statuses: ${row.httpStatuses.join(", ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function renderMigratedMarkdown(migrated: MigratedAssessment): string {
  return markdownFromText(renderMigratedText(migrated));
}
