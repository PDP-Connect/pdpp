// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Compare the entire pinned result, including evidence gaps. Only matching,
// reviewed fields may be published. The full local reports contain diagnostics.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RequirementsReport } from "../src/report/requirements.ts";
import type { CaseResult } from "../src/report/result.ts";
import type { shareableReport } from "../src/report/shareable.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { SUITE_SHA256 } from "../src/suite-identity.ts";

const [runDir, expectedPath, option] = process.argv.slice(2);
if (!(runDir && expectedPath) || (option && option !== "--update")) {
  throw new Error("usage: check-expectations.ts <run-dir> <expected.json> [--update]");
}

const requirements: RequirementsReport = JSON.parse(readFileSync(join(runDir, "requirements.json"), "utf8"));
const report: ReturnType<typeof shareableReport> = JSON.parse(readFileSync(join(runDir, "report.json"), "utf8"));
const { header } = requirements;
const safeIdentity = /^sha256:[a-f0-9]{64}$/u;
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

function results(entries: readonly (readonly [string, string])[]): Record<string, string> {
  const values = Object.fromEntries(entries.toSorted(([a], [b]) => a.localeCompare(b, "en")));
  if (Object.keys(values).length !== entries.length) {
    throw new Error("A case or clause occurs twice in the same scope.");
  }
  return values;
}
const byCase = (c: CaseResult): [string, string] => [c.caseId, c.outcome];
const clauses = [...requirements.must, ...requirements.should];
const actual = {
  identity: {
    target: header.targetId,
    targetVersion: header.targetVersion,
    roles: header.targetRoles.toSorted().join(","),
    specSha256: header.specSha256,
    suiteVersion: header.suiteVersion,
    suiteSha256: header.suiteSha256,
    reportVersion: header.reportVersion,
  },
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
};
if (!(Object.keys(actual.cases).length && Object.keys(actual.must).length && Object.keys(actual.byRole).length)) {
  throw new Error("The reference run produced empty case, MUST or role results.");
}
const json = `${JSON.stringify(actual, null, 2)}\n`;
if (option === "--update") {
  writeFileSync(expectedPath, json);
} else {
  const expected: Partial<typeof actual> = JSON.parse(readFileSync(expectedPath, "utf8"));
  let differences = 0;
  for (const key of Object.keys(actual) as (keyof typeof actual)[]) {
    const want: Record<string, string> = expected[key] ?? {};
    const got: Record<string, string> = actual[key];
    for (const id of new Set([...Object.keys(want), ...Object.keys(got)])) {
      if (want[id] !== got[id]) {
        console.error(`${key} ${id}: expected ${want[id] ?? "(absent)"}, got ${got[id] ?? "(absent)"}`);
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
