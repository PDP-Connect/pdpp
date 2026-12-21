// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a deployment declares about its own outcomes, and the plan entry each declaration makes. A declaration never
// decides an observed verdict: the plan keeps the cases it would have run, and a Pass, Fail or Not applicable
// those cases observe stands. A declaration fills only what no case observed.

import { classifiedAbsence } from "../harness/declared-surface-classification.ts";
import type { AssertionEvidence } from "../report/result.ts";
import type { CoreCondition, RequirementRecord } from "./catalog.ts";
import type { HostedClientDuty, HostedClientService, OtherPartyDuty } from "./other-party.ts";
import { coreClientDuty, otherPartyDuty } from "./other-party.ts";

/**
 * A duty whose Core condition the maker shows to be false for the deployment. The condition and its line must be the
 * record's own, and the evidence must name its source, as a case result for Not applicable must.
 */
export interface DeclaredInapplicability {
  readonly condition: CoreCondition;
  readonly evidence: readonly [AssertionEvidence, ...AssertionEvidence[]];
  readonly recordId: string;
}

/** The statement a maker must sign before this duty can be settled. It is text the report shows, never a verdict. */
export interface RequiredStatement {
  readonly recordId: string;
  readonly statement: string;
}

/** A source-based implementation conformance statement. Run configuration belongs in the test harness. */
export interface ImplementationStatement {
  readonly facts: Readonly<Record<string, readonly [AssertionEvidence, ...AssertionEvidence[]]>>;
  readonly implementation: string;
  /** Recorded reviewer of this revision, when the statement's source supplies one. */
  readonly reviewer?: string;
  readonly revision: string;
  readonly schemaVersion: 1;
}

/** What a target declares for the plan. A target that declares nothing is planned exactly as before. */
export interface TargetDeclarations {
  readonly absentSurfaces?: readonly string[];
  readonly hostedClientDuties?: Readonly<Record<string, HostedClientDuty>>;
  /** Records whose duty falls on the party that holds the data. */
  readonly hostedClientService?: HostedClientService;
  readonly implementationStatement?: ImplementationStatement;
  /** Records whose Core condition the maker shows to be false. */
  readonly inapplicable?: readonly DeclaredInapplicability[];
  /** Records settled only by a signed statement with this text. */
  readonly requiredStatements?: readonly RequiredStatement[];
  /** Assessed revision when a deployment supplies a revision-bound implementation statement. */
  readonly subjectRevision?: string;
}

/** The outcome a declaration would give a record no case observed. */
export type PlannedDeclaration =
  | { readonly kind: "absent-mandatory"; readonly action: string; readonly coreLine: number }
  | { readonly kind: "absent-prerequisite"; readonly action: string; readonly coreLine: number; readonly recordId: string }
  | { readonly kind: "other-party"; readonly duty: OtherPartyDuty }
  | {
      readonly condition: CoreCondition;
      readonly evidence: readonly [AssertionEvidence, ...AssertionEvidence[]];
      readonly kind: "not-applicable";
    }
  | { readonly kind: "statement"; readonly statement: string };

const nonBlank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/**
 * Why a declared inapplicability cannot stand for this record, or undefined when it can. Only a duty Core makes
 * conditional can be excused: an optional-capability record, or a core-condition record whose condition is the one
 * declared. An unconditional duty is never excused, and neither is a SHOULD (a departure from it is a Warning with a
 * stated reason, not a Not applicable).
 */
export function inapplicabilityProblem(
  record: RequirementRecord,
  declared: DeclaredInapplicability
): string | undefined {
  const { trigger } = record;
  if (record.level === "should" || record.level === "should-not") {
    return `${record.id} is a ${record.level} duty: a departure is reported with its reason, never excused as Not applicable.`;
  }
  if (trigger.kind === "unconditional") {
    return `${record.id} is an unconditional duty: no Core condition can be absent.`;
  }
  if (declared.condition.coreLine !== trigger.coreLine || declared.condition.condition !== trigger.condition) {
    return `The declared condition is not the planned Core condition of ${record.id} (line ${trigger.coreLine}).`;
  }
  // The type asks for at least one item, but a declaration read at run time is not checked by it: `[].every` holds.
  return Array.isArray(declared.evidence) &&
    declared.evidence.length > 0 &&
    declared.evidence.every(({ source, observation }) => nonBlank(source) && nonBlank(observation))
    ? undefined
    : `Sourced evidence that the condition of ${record.id} does not hold is missing.`;
}

/**
 * The declaration that applies to a record, if any. A shown-false Core condition outranks a required statement,
 * which outranks placing the duty on the data holder. An invalid declaration is not applied: the record stays
 * Not verified with what it needs, as an invalid case result would.
 */
export function declarationFor(
  record: RequirementRecord,
  declarations: TargetDeclarations | undefined
): PlannedDeclaration | undefined {
  const core = record.role === "authorization-server" ? coreClientDuty(record.id) : undefined;
  if (!declarations) {
    return core && { kind: "other-party", duty: core };
  }
  const absence = classifiedAbsence(record, declarations.absentSurfaces ?? []);
  if (absence) return absence;
  const inapplicable = declarations.inapplicable?.find(({ recordId }) => recordId === record.id);
  if (inapplicable && !inapplicabilityProblem(record, inapplicable)) {
    return { kind: "not-applicable", condition: inapplicable.condition, evidence: inapplicable.evidence };
  }
  const required = declarations.requiredStatements?.find(({ recordId }) => recordId === record.id);
  if (required && nonBlank(required.statement)) {
    return { kind: "statement", statement: required.statement };
  }
  if (record.role === "client") {
    const duty = otherPartyDuty(
      record.id,
      declarations.hostedClientService,
      declarations.hostedClientDuties?.[record.id]
    );
    if (duty) {
      return { kind: "other-party", duty };
    }
  }
  return core && { kind: "other-party", duty: core };
}
