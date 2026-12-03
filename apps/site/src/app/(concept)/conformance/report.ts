// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

const HASH = /^[a-f0-9]{64}$/u;
const OUTCOMES = ["pass", "fail", "skip", "unsupported", "advisory", "not-tested"] as const;
type Outcome = (typeof OUTCOMES)[number];

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("This file is missing a required report field.");
  }
  return value as Record<string, unknown>;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("This file is missing a required report list.");
  }
  return value;
}

export function parseReport(
  value: unknown,
  suiteSha: string,
  specSha: string,
  plans: Record<string, { cases: Record<string, string> }>
) {
  const report = object(value);
  if (report.disclosure !== "shareable" || report.reportVersion !== "2") {
    throw new Error("Choose the shareable report written by --json. Private diagnostics stay in your terminal.");
  }
  if (object(report.suite).sha256 !== suiteSha || object(report.spec).sha256 !== specSha) {
    throw new Error("This report uses a different suite or Core revision. Use the preview that generated it.");
  }

  const target = object(report.target);
  const run = object(report.run);
  if (typeof target.id !== "string" || !target.id.startsWith("sha256:") || !HASH.test(target.id.slice(7))) {
    throw new Error("This report is missing the shareable target identifier.");
  }
  const targetVersion = target.version;
  if (typeof targetVersion !== "string" || !targetVersion.startsWith("sha256:") || !HASH.test(targetVersion.slice(7))) {
    throw new Error("This report is missing a valid reported target version digest.");
  }
  let reviewIdentity: { deploymentSha256: string; adapterFixtureSha256: string } | undefined;
  if (target.reviewIdentity !== undefined) {
    const { deploymentSha256, adapterFixtureSha256 } = object(target.reviewIdentity);
    if (
      typeof deploymentSha256 !== "string" ||
      !HASH.test(deploymentSha256) ||
      typeof adapterFixtureSha256 !== "string" ||
      !HASH.test(adapterFixtureSha256)
    ) {
      throw new Error("This report is missing valid reported deployment and adapter fixture digests.");
    }
    reviewIdentity = { deploymentSha256, adapterFixtureSha256 };
  }
  const roles = array(target.roles);
  if (roles.length === 0 || roles.some((role) => typeof role !== "string" || !Object.hasOwn(plans, role))) {
    throw new Error("This report names an unknown Core role.");
  }
  if (new Set(roles).size !== roles.length) {
    throw new Error("This report lists a duplicate Core role.");
  }
  const typedRoles = roles as string[];
  const known = new Map(typedRoles.flatMap((role) => Object.entries(plans[role]?.cases ?? {})));
  const rows = array(report.requirements).flatMap((item) => array(object(item).cases));
  rows.push(...array(report.clauseCases));
  const seen = new Set<string>();
  const cases = rows.map((item) => {
    const { caseId, outcome, httpStatuses } = object(item);
    if (
      typeof caseId !== "string" ||
      !known.has(caseId) ||
      seen.has(caseId) ||
      !OUTCOMES.includes(outcome as Outcome)
    ) {
      throw new Error("This report contains a case or verdict outside its declared plan.");
    }
    seen.add(caseId);
    const statuses = Array.isArray(httpStatuses)
      ? httpStatuses.filter((code): code is number => Number.isInteger(code) && code >= 100 && code <= 599)
      : [];
    return { id: caseId, assertion: known.get(caseId), outcome: outcome as Outcome, statuses };
  });
  const selected = run.selectedCaseId;
  if (selected !== undefined && (typeof selected !== "string" || cases.length !== 1 || cases[0]?.id !== selected)) {
    throw new Error("The report’s selected case does not match its observations.");
  }
  const pending = array(object(report.summary).incompleteMustClauses).map((entry) => object(entry).result);
  const review = array(report.evidenceReadiness).map(object);
  return {
    target: target.id,
    targetVersion,
    ...(reviewIdentity ? { reviewIdentity } : {}),
    roles: typedRoles,
    cases,
    missing: known.size - seen.size,
    selected,
    pending,
    review: review.length,
  };
}
