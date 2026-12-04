// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Assess a running UU API in the client role through the family cases and write the four-outcome report.
//
//   UU_BASE_URL=http://127.0.0.1:3101 UU_COMMIT=<sha> UU_ENC_KEY=<base64> UU_OUT=<dir> \
//     node --import tsx scripts/uu-api-assess.ts
//
// The database comes from the standard PG* environment (scripts/uu-api-target.sh sets it). One run, one app.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { createUuApiAdapter } from "../src/targets/uu-api-adapter.ts";
import { grantSeeder, runPsql, seedApp } from "../src/targets/uu-api-seed.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Set ${name}.`);
  }
  return value;
};

const baseUrl = need("UU_BASE_URL");
const commit = need("UU_COMMIT");
const encryptionKey = need("UU_ENC_KEY");
const out = need("UU_OUT");

const { appId, appKey } = await seedApp(runPsql, encryptionKey);
const adapter = createUuApiAdapter({
  appKey,
  baseUrl,
  commit,
  encryptionKey,
  seedGrant: grantSeeder(runPsql, appId),
});

const plan = buildAssessmentPlan({ roles: ["client"] });
const planned = new Set(plan.cases.map(({ caseId }) => caseId));
const results: AssertionResult[] = [];
// One case at a time: the service under test is a single dev server with one database.
await registeredFamilyCaseList().reduce(async (previous, testCase) => {
  await previous;
  const [first] = testCase.requirements;
  if (first && planned.has(assertionId(testCase, first))) {
    results.push(...(await runFamilyAssertions(testCase, adapter)).filter(({ caseId }) => planned.has(caseId)));
  }
}, Promise.resolve());

const limits = Object.values(adapter.families ?? {}).flatMap((family) => family?.limits ?? []);
const report = assessPlan({
  subject: { id: adapter.targetId, version: adapter.targetVersion, limits: [...new Set(limits)] },
  plan,
  results,
});
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "uu-api.report.json"), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(out, "uu-api.report.md"), renderAssessmentMarkdown(report));
process.stdout.write(`${JSON.stringify(report.counts)}\n`);
await adapter.teardown();
process.exit(0);
