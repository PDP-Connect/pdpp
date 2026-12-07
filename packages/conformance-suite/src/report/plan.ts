// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The assessment plan: every duty in Core, joined to the cases that assert it.
// A record's outcome is then decided by what ran, never by what is missing from a list.

import type { ClauseRole, ExternalClauseActor, RequirementRecord } from "../requirements/catalog.ts";
import { CORE_ROLES } from "../requirements/catalog.ts";
import type { NotTestedRecord } from "../requirements/not-tested.ts";
import { NOT_TESTED_DIRECTLY, REQUIREMENT_WORD } from "../requirements/not-tested.ts";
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
  /** A Core record that states no duty of its own. Reported with its reason; never Pass or Fail, never a suite gap. */
  | { readonly kind: "not-tested"; readonly record: RequirementRecord; readonly reason: string }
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
 * A signed-statement record always gets a statement slot. Other records get each case that asserts the id. A record in `notTested` with no case gets its reason. Any other record without a case is Not verified for a suite gap. An external
 * actor's records are assessed only when that actor's artifact is supplied.
 */
export function buildAssessmentPlan({
  roles,
  artifacts = [],
  cases = registeredFamilyCases(),
  records = CORE_RECORDS,
  notTested = NOT_TESTED_DIRECTLY,
}: {
  readonly roles: readonly ClauseRole[];
  readonly artifacts?: readonly ExternalClauseActor[];
  readonly cases?: readonly AssertionPlanItem[];
  readonly records?: readonly RequirementRecord[];
  readonly notTested?: readonly NotTestedRecord[];
}): AssessmentPlan {
  const claimed = new Set<ClauseRole>(roles);
  const supplied = new Set<ClauseRole>(artifacts);
  const known = new Set(records.map(({ id }) => id));
  const byRecord = new Map<string, AssertionPlanItem[]>();
  for (const item of cases) {
    if (!known.has(item.requirement.id)) {
      throw new Error(`Case ${item.caseId} asserts unknown requirement record ${item.requirement.id}.`);
    }
    byRecord.set(item.requirement.id, [...(byRecord.get(item.requirement.id) ?? []), item]);
  }
  const reasons = notTestedReasons(notTested, records, byRecord);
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
    if (record.evidenceMethod === "signed-statement") {
      entries.push({ kind: "statement-slot", record });
    } else if (found?.length) {
      entries.push({ kind: "cases", record, cases: found });
    } else if (reasons.has(record.id)) {
      entries.push({ kind: "not-tested", record, reason: reasons.get(record.id) ?? "" });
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

/**
 * Check the not-tested table against the Core records and the cases. A listed record must state no
 * requirement, must have no case, and must give a reason. A violation fails the build, not the report.
 */
function notTestedReasons(
  notTested: readonly NotTestedRecord[],
  records: readonly RequirementRecord[],
  byRecord: ReadonlyMap<string, readonly AssertionPlanItem[]>
): ReadonlyMap<string, string> {
  const byId = new Map(records.map((record) => [record.id, record]));
  const reasons = new Map<string, string>();
  for (const { id, reason } of notTested) {
    const record = byId.get(id);
    if (!record) {
      throw new Error(`Not-tested entry ${id} names no Core record.`);
    }
    if (record.level !== "normative-statement" || REQUIREMENT_WORD.test(record.text)) {
      throw new Error(`Not-tested record ${id} states a requirement; it must have a test or stay a suite gap.`);
    }
    if (byRecord.has(id)) {
      throw new Error(`Not-tested record ${id} is asserted by a case; a record is either tested or not tested.`);
    }
    if (reason.trim().length === 0) {
      throw new Error(`Not-tested record ${id} has no reason.`);
    }
    reasons.set(id, reason);
  }
  return reasons;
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
