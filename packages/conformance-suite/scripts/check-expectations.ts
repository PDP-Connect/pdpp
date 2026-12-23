// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Compare the entire pinned result, including evidence gaps. Only matching,
// reviewed fields may be published. The full local reports contain diagnostics.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RequirementsReport } from "../src/report/requirements.ts";
import type { AssessmentReport, CaseResult, RecordResult } from "../src/report/result.ts";
import type { shareableReport } from "../src/report/shareable.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { SUITE_SHA256 } from "../src/suite-identity.ts";

const [runDir, expectedPath, option] = process.argv.slice(2);
if (!(runDir && expectedPath) || (option && option !== "--update")) {
  throw new Error("usage: check-expectations.ts <run-dir> <expected.json> [--update]");
}

const requirements: RequirementsReport = JSON.parse(readFileSync(join(runDir, "requirements.json"), "utf8"));
const report: ReturnType<typeof shareableReport> = JSON.parse(readFileSync(join(runDir, "report.json"), "utf8"));
const assessment: AssessmentReport = JSON.parse(readFileSync(join(runDir, "assessment.json"), "utf8"));
const { header } = requirements;
const safeIdentity = /^sha256:[a-f0-9]{64}$/u;
const scopeDigest = /^[a-f0-9]{64}$/u;
// A deployed target's launcher records what ran in two manifests and states their digests as the
// review identity. A target with no deployment (the in-process self-test) states none, and then its run
// directory must hold no manifest either. The expected file pins whichever applies, so a run that loses
// or gains a review identity differs from its pinned result.
const targetReviewIdentity = report.target.reviewIdentity;
if (
  report.disclosure !== "shareable" ||
  header.disclosure !== "shareable" ||
  ![header.targetId, header.targetVersion, header.targetBaseUrl].every((value) => safeIdentity.test(value)) ||
  report.suite.sha256 !== SUITE_SHA256 ||
  report.spec.sha256 !== SPEC_SOURCE.sha256 ||
  report.run.startedAt !== header.runAt ||
  report.target.baseUrl !== header.targetBaseUrl ||
  report.target.id !== header.targetId ||
  report.target.version !== header.targetVersion ||
  report.suite.version !== header.suiteVersion ||
  report.suite.sha256 !== header.suiteSha256 ||
  report.spec.sha256 !== header.specSha256 ||
  !header.targetRoles.length ||
  JSON.stringify(report.target.roles) !== JSON.stringify(header.targetRoles)
) {
  throw new Error("The report and clause results identify different runs or empty role coverage.");
}
const MANIFESTS = ["deployment-manifest.json", "adapter-fixture-manifest.json"] as const;
const manifestSha256 = (name: string) =>
  createHash("sha256")
    .update(readFileSync(join(runDir, name)))
    .digest("hex");
if (targetReviewIdentity) {
  if (
    !(
      scopeDigest.test(targetReviewIdentity.deploymentSha256) &&
      scopeDigest.test(targetReviewIdentity.adapterFixtureSha256)
    ) ||
    targetReviewIdentity.deploymentSha256 !== header.targetReviewIdentity?.deploymentSha256 ||
    targetReviewIdentity.adapterFixtureSha256 !== header.targetReviewIdentity?.adapterFixtureSha256
  ) {
    throw new Error("The report and clause results identify different runs: their review identities differ.");
  }
  if (
    targetReviewIdentity.deploymentSha256 !== manifestSha256("deployment-manifest.json") ||
    targetReviewIdentity.adapterFixtureSha256 !== manifestSha256("adapter-fixture-manifest.json")
  ) {
    throw new Error("The report identity does not match the deployment and adapter fixture manifests.");
  }
} else if (header.targetReviewIdentity || MANIFESTS.some((name) => existsSync(join(runDir, name)))) {
  throw new Error("The report and clause results identify different runs: only one states a review identity.");
}

function results(entries: readonly (readonly [string, string])[]): Record<string, string> {
  const values = Object.fromEntries(entries.toSorted(([a], [b]) => a.localeCompare(b, "en")));
  if (Object.keys(values).length !== entries.length) {
    throw new Error("A case or clause occurs twice in the same scope.");
  }
  return values;
}
const byCase = (c: CaseResult): [string, string] => [c.caseId, c.outcome];
/** `<verdict>|<first reason code>`, `n/a|<basis code>` or `uncovered|<why>`: pinning the code catches a reason that changes class. */
function recordKey(row: RecordResult): [string, string] {
  switch (row.state) {
    case "selected":
      return [row.record.id, `${row.verdict}|${row.reasons[0]?.code ?? "-"}`];
    case "not-applicable":
      return [row.record.id, `n/a|${row.basis.code}`];
    case "uncovered":
      return [row.record.id, `uncovered|${row.why}`];
    default:
      throw new Error("Unknown record state.");
  }
}
const clauses = [...requirements.must, ...requirements.should];
// The suite's own digest is not pinned here. It covers every byte under src/ and test/fixtures, so a comment edit would move
// it and fail this comparison with no outcome changed. The run is still tied to this checkout: the check above refuses a
// report whose suite digest is not the one this checkout computes (SUITE_SHA256). The baseline pins what the suite decided.
const actual = {
  identity: {
    target: header.targetId,
    targetVersion: header.targetVersion,
    deploymentSha256: targetReviewIdentity?.deploymentSha256 ?? null,
    adapterFixtureSha256: targetReviewIdentity?.adapterFixtureSha256 ?? null,
    roles: header.targetRoles.toSorted().join(","),
    specSha256: header.specSha256,
    suiteVersion: header.suiteVersion,
    reportVersion: header.reportVersion,
    assessmentVersion: assessment.assessmentVersion,
  },
  numbered: results(report.requirements.map(({ requirement, outcome }) => [requirement.id, outcome])),
  numberedCaseEvidence: results(
    report.requirements.map(({ requirement, caseOutcome }) => [requirement.id, caseOutcome])
  ),
  governanceByRole: results(report.governanceReview.byRole.map(({ role, status }) => [role, status])),
  cases: results([...report.requirements.flatMap((row) => row.cases), ...report.clauseCases].map(byCase)),
  must: results(requirements.must.map((row) => [row.clauseId, row.result])),
  should: results(requirements.should.map((row) => [row.clauseId, row.result])),
  scenarios: results(
    report.section9Scenarios.flatMap((scenario) =>
      scenario.assertions.map((assertion) => [assertion.id, assertion.verdict] as const)
    )
  ),
  byRole: results(
    clauses.flatMap((row) => row.applicableByRole.map((r) => [`${r.role}/${row.clauseId}`, r.result] as const))
  ),
  records: results(assessment.records.map(recordKey)),
};
if (
  !(
    Object.keys(actual.cases).length &&
    Object.keys(actual.must).length &&
    Object.keys(actual.byRole).length &&
    Object.keys(actual.records).length
  )
) {
  throw new Error("The run produced empty case, MUST, role or record results.");
}
const json = `${JSON.stringify(actual, null, 2)}\n`;
if (option === "--update") {
  writeFileSync(expectedPath, json);
} else {
  const expected: Partial<typeof actual> = JSON.parse(readFileSync(expectedPath, "utf8"));
  const sections = Object.keys(actual) as (keyof typeof actual)[];
  const missing = sections.filter((key) => !Object.hasOwn(expected, key));
  const unexpected = Object.keys(expected).filter((key) => !Object.hasOwn(actual, key));
  if (missing.length || unexpected.length) {
    throw new Error(
      `Pinned result sections differ (missing sections: ${missing.join(", ") || "none"}; unexpected sections: ${unexpected.join(", ") || "none"}).`
    );
  }
  let differences = 0;
  for (const key of sections) {
    const want: Record<string, string | null> = expected[key] ?? {};
    const got: Record<string, string | null> = actual[key];
    for (const id of new Set([...Object.keys(want), ...Object.keys(got)])) {
      if (want[id] !== got[id]) {
        console.error(`${key} ${id}: expected ${want[id] ?? "(absent)"}, got ${got[id] ?? "(absent)"}`);
        if (key === "must" || key === "should") {
          // A shareable clause row carries no credential or record value; it says why the result changed.
          const row = clauses.find(({ clauseId }) => clauseId === id);
          console.error(`  clause row: ${JSON.stringify(row).slice(0, 4000)}`);
        }
        differences += 1;
      }
    }
  }
  if (differences) {
    throw new Error(`${differences} differences from the pinned results. Review each change before updating.`);
  }
  writeFileSync(join(runDir, "results.json"), json);
  console.log(`Matched ${Object.keys(actual.cases).length} case outcomes and ${clauses.length} clause results.`);
}
