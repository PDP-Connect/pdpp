#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/performance/noAwaitInLoops: Arrangement steps against the product are ordered and must run one at a time.
// biome-ignore-all lint/style/useDestructuring: Indexed lookups read clearer than destructuring here.
//
// Run the case families against a booted data-connect, once, and write the four-outcome
// assessment (JSON and Markdown). Plans only the roles the target claims.
//
//   node --import tsx scripts/data-connect-assess.ts <target.json> <out-prefix>
//
// A resource case mutates its source, so each case starts on a fresh one (`beginCase`).

import { readFileSync, writeFileSync } from "node:fs";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { DATA_CONNECT_LIMITS } from "../src/targets/data-connect-families.ts";
import type { ReferenceAsConfig } from "../src/targets/reference-as-adapter.ts";
import { ReferenceAsAdapter } from "../src/targets/reference-as-adapter.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const [targetPath, outPrefix] = process.argv.slice(2);
if (!(targetPath && outPrefix)) {
  throw new Error("Usage: data-connect-assess <target.json> <out-prefix>");
}
const config = JSON.parse(readFileSync(targetPath, "utf8")) as ReferenceAsConfig;
const adapter = new ReferenceAsAdapter(config);
await adapter.setup();
try {
  const plan = buildAssessmentPlan({ roles: config.roles });
  const wanted = new Set(plan.cases.map(({ caseId }) => caseId.split("@")[0]));
  const results: AssertionResult[] = [];
  for (const testCase of registeredFamilyCaseList()) {
    if (!wanted.has(testCase.caseId)) {
      continue;
    }
    await adapter.beginCase();
    const ran = await runFamilyAssertions(testCase, adapter);
    results.push(...ran);
    const first = ran[0];
    process.stderr.write(
      `${testCase.caseId}: ${first?.outcome}${adapter.lastFamilyArrangementError ? ` (arrangement: ${adapter.lastFamilyArrangementError})` : ""}\n`
    );
  }
  const report = assessPlan({
    subject: { id: config.targetId, version: config.targetVersion, limits: DATA_CONNECT_LIMITS },
    plan,
    results,
  });
  writeFileSync(`${outPrefix}.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(`${outPrefix}.md`, renderAssessmentMarkdown(report));
} finally {
  await adapter.teardown();
}
