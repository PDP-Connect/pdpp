// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One pinned run of the case families against the Vana Personal Server, written
// as the four-outcome assessment report (JSON and Markdown).
//
//   eval "$(scripts/vana-target.sh env)"
//   node --import tsx scripts/vana-assess.ts <out-prefix>

import { writeFileSync } from "node:fs";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import vanaPersonalServer from "../src/targets/vana-personal-server.ts";
import { VANA_SERVER_LIMITS } from "../src/targets/vana-ps-families.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const [prefix] = process.argv.slice(2);
if (!prefix) {
  throw new Error("Usage: vana-assess.ts <output-prefix>");
}
const adapter = vanaPersonalServer();
await adapter.setup();
try {
  // The server's declaration is supplied, so the source-declaration records are assessed against it.
  const declared = adapter.families?.sourceArtifacts ? (["source-declaration"] as const) : [];
  const plan = buildAssessmentPlan({ roles: [...adapter.roles, ...declared], artifacts: declared });
  const planned = new Set(plan.cases.map(({ caseId }) => caseId));
  const results: AssertionResult[] = [];
  for (const testCase of registeredFamilyCaseList()) {
    // Sequential on purpose: the declaration cases share the server's retained state.
    // biome-ignore lint/performance/noAwaitInLoops: cases must not interleave against one server
    const assertions = await runFamilyAssertions(testCase, adapter);
    results.push(...assertions.filter(({ caseId }) => planned.has(caseId)));
  }
  const report = assessPlan({
    subject: { id: adapter.targetId, version: adapter.targetVersion, limits: VANA_SERVER_LIMITS },
    plan,
    results,
  });
  writeFileSync(`${prefix}.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(`${prefix}.md`, renderAssessmentMarkdown(report));
  process.stdout.write(`${JSON.stringify(report.counts)}\n`);
  process.exitCode = report.exitCode;
} finally {
  await adapter.teardown();
}
