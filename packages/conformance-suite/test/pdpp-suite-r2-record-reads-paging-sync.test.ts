// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Acceptance for the record-reads, paging and sync group: each resource-server record below is planned to a case
// (not a suite gap), that case's judgement covers the record, the clean stand-in passes it, and the stand-in fault
// named for it fails it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

/** Each record this group closes, the case that judges it, and the stand-in fault that makes that case fail. */
const CLOSED: readonly { readonly record: string; readonly caseId: string; readonly fault: ResourceFault }[] = [
  { record: "8.L2230b", caseId: "RS-10/unknown-parameters-and-shapes-rejected", fault: "RS-10" },
  { record: "8.L2222a", caseId: "RS-10/unknown-parameters-and-shapes-rejected", fault: "RS-10" },
  { record: "8.L2247e", caseId: "RS-21a/tokens-bind-to-their-query-context", fault: "RS-21a" },
  { record: "8.L2253c", caseId: "RS-21a/tokens-bind-to-their-query-context", fault: "RS-21a" },
  { record: "8.L2253a", caseId: "RS-21a/tokens-bind-to-their-query-context", fault: "RS-21a" },
  { record: "8.L2336a", caseId: "RS-23a/instance-handles-on-records-and-reads", fault: "8.L2336a" },
  { record: "8.13-6", caseId: "RS-23a/instance-handles-on-records-and-reads", fault: "8.13-6" },
  { record: "8.L2245c", caseId: "RS-33a/list-order-follows-the-frozen-sort-field", fault: "8.L2245h" },
  { record: "8.L2245h", caseId: "RS-33a/list-order-follows-the-frozen-sort-field", fault: "8.L2245h" },
  { record: "RS-20a", caseId: "RS-20c/tombstones-for-removed-records-only", fault: "RS-20a" },
  { record: "8.L2251a", caseId: "RS-7b/session-returns-only-changes-in-the-projection", fault: "8.L2251a" },
  { record: "8.L2226a", caseId: "RS-7b/session-returns-only-changes-in-the-projection", fault: "8.L2251a" },
];

test("every record in the group is planned to a case, not a suite gap", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const { record, caseId } of CLOSED) {
    const entry = plan.entries.find((planned) => planned.record.id === record);
    assert.ok(entry, `${record} is in the resource-server plan`);
    assert.equal(entry.kind, "cases", `${record} is decided by cases, not a suite gap`);
    assert.ok(
      entry.cases.some((item) => item.caseId === `${caseId}@${record}`),
      `${record} is planned to ${caseId}`
    );
  }
});

async function outcomeOf(caseId: string, record: string, fault?: ResourceFault): Promise<string | undefined> {
  const testCase = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, `${caseId} is registered`);
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const results = await runFamilyAssertions(testCase, { families: { resources: peer } });
    return legacyOutcomeName(results.find((result) => result.caseId === `${caseId}@${record}`)?.outcome);
  } finally {
    await peer.close();
  }
}

/**
 * Records whose clean pass the suite cannot show: the view probe names a view the fixture does not declare, so a refusal
 * may come from the unknown view. They stay Not verified on the clean stand-in (named in case-judgements.ts) and fail
 * when the server accepts the view.
 */
const NOT_SHOWN_BY_A_PASS: ReadonlySet<string> = new Set(["8.L2222a"]);

for (const { record, caseId, fault } of CLOSED) {
  test(`${record} ${NOT_SHOWN_BY_A_PASS.has(record) ? "stays Not verified" : "passes"} on the clean stand-in through ${caseId}`, async () => {
    assert.equal(await outcomeOf(caseId, record), NOT_SHOWN_BY_A_PASS.has(record) ? "not-verified" : "pass");
  });

  test(`${record} fails through ${caseId} under the ${fault} fault`, async () => {
    assert.equal(await outcomeOf(caseId, record, fault), "fail");
  });
}
