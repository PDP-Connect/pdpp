// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The assessment plan: every duty in Core, joined to the cases that assert it.
// A record's outcome is then decided by what ran, never by what is missing from a list.

import type { ClauseRole, ExternalClauseActor, RequirementRecord } from "../requirements/catalog.ts";
import { CORE_ROLES } from "../requirements/catalog.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import { registeredFamilyCases } from "../tests/family-registry.ts";
import type {
  AssertionPlanItem,
  AssertionResult,
  AssessmentReport,
  AssessmentSubject,
  AssessmentSuite,
  SignedStatement,
} from "./result.ts";
import { buildAssessmentReport } from "./result.ts";

/** One in-scope record and what will decide it. */
export type PlannedRecord =
  /** Decided by the outcomes of these cases. */
  | { readonly kind: "cases"; readonly record: RequirementRecord; readonly cases: readonly AssertionPlanItem[] }
  /** A duty only the accountable entity can establish; it waits for a signed statement and its review. */
  | { readonly kind: "statement-slot"; readonly record: RequirementRecord }
  /** Not verified before anything runs. `suite` means this suite has no case; `target` means an input is missing. */
  | {
      readonly kind: "gap";
      readonly record: RequirementRecord;
      readonly cause: "suite" | "target";
      readonly missingInput: string;
    };

export interface AssessmentPlan {
  /** Every case to run, once. */
  readonly cases: readonly AssertionPlanItem[];
  /** One entry per in-scope record, in Core order. */
  readonly entries: readonly PlannedRecord[];
  /** Records of roles the subject does not claim. */
  readonly outOfScope: readonly RequirementRecord[];
}

const isCoreRole = (role: ClauseRole) => CORE_ROLES.some((core) => core === role);

/**
 * Plan every Core duty for the claimed roles.
 *
 * A record gets each case that asserts its id. A signed-statement record without a case gets a
 * statement slot. Any other record without a case is Not verified for a suite gap. An external
 * actor's records are assessed only when that actor's artifact is supplied.
 */
export function buildAssessmentPlan({
  roles,
  artifacts = [],
  cases = registeredFamilyCases(),
  records = CORE_RECORDS,
}: {
  readonly roles: readonly ClauseRole[];
  readonly artifacts?: readonly ExternalClauseActor[];
  readonly cases?: readonly AssertionPlanItem[];
  readonly records?: readonly RequirementRecord[];
}): AssessmentPlan {
  const claimed = new Set<ClauseRole>(roles);
  const supplied = new Set<ClauseRole>(artifacts);
  const known = new Map<string, RequirementRecord>();
  for (const record of records) {
    if (known.has(record.id)) {
      throw new Error(`Duplicate requirement record ID ${record.id}.`);
    }
    known.set(record.id, record);
  }
  const byRecord = new Map<string, AssertionPlanItem[]>();
  for (const item of cases) {
    const declared = known.get(item.requirement.id);
    if (!declared) {
      throw new Error(`Case ${item.caseId} asserts unknown requirement record ${item.requirement.id}.`);
    }
    if (declared.role !== item.requirement.role) {
      throw new Error(`Case ${item.caseId} asserts the wrong role for requirement record ${item.requirement.id}.`);
    }
    byRecord.set(item.requirement.id, [...(byRecord.get(item.requirement.id) ?? []), item]);
  }
  const entries: PlannedRecord[] = [];
  const outOfScope: RequirementRecord[] = [];
  for (const record of records) {
    if (!claimed.has(record.role)) {
      outOfScope.push(record);
      continue;
    }
    if (!(isCoreRole(record.role) || supplied.has(record.role))) {
      entries.push({
        kind: "gap",
        record,
        cause: "target",
        missingInput: `Artifact from the ${record.role} for ${record.id}`,
      });
      continue;
    }
    const found = byRecord.get(record.id);
    if (found?.length) {
      entries.push({ kind: "cases", record, cases: found });
    } else if (record.evidenceMethod === "signed-statement") {
      entries.push({ kind: "statement-slot", record });
    } else {
      entries.push({
        kind: "gap",
        record,
        cause: "suite",
        missingInput: `Suite case for ${record.id} (${record.evidenceMethod}); no case asserts this record yet`,
      });
    }
  }
  const planned = new Set(entries.flatMap((entry) => (entry.kind === "cases" ? entry.cases : [])));
  return { entries, outOfScope, cases: cases.filter((item) => planned.has(item)) };
}

/** Assess a plan from the results of its cases. Every in-scope record gets one outcome. */
export function assessPlan({
  subject,
  plan,
  results,
  signedStatements,
  suite,
}: {
  readonly suite?: AssessmentSuite;
  readonly subject: AssessmentSubject;
  readonly plan: AssessmentPlan;
  readonly results: readonly AssertionResult[];
  readonly signedStatements?: readonly SignedStatement[];
}): AssessmentReport {
  return buildAssessmentReport({
    subject,
    plan: plan.cases,
    results,
    inventory: plan,
    ...(suite && { suite }),
    ...(signedStatements && { signedStatements }),
  });
}
