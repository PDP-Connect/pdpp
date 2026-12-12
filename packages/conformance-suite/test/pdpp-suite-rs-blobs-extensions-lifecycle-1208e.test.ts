// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import type { Answer } from "./fixtures/edit-proxy.ts";
import { bearer, behind } from "./fixtures/resource-front.ts";

const DETAIL = "8.3-17a";
const CASE = "8.3-17a/separated-reads-need-introspected-bindings";
const HTTP_REPLY = /HTTP 200/u;
const AS_OMISSION = /peer.s answer for this bearer omitted/u;

test("the plan registers a direct separated-resource handle decision", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  assert.ok(FAMILY_CASES.resources?.some(({ caseId }) => caseId === CASE));
  const entry = plan.entries.find(({ record }) => record.id === DETAIL);
  assert.equal(entry?.kind === "declared" ? entry.underlying.kind : entry?.kind, "cases");
});

for (const fault of [undefined, "client"]) {
  test(`an omitted binding limits client and owner reads (${fault ?? "clean"})`, async () => {
    const testCase = FAMILY_CASES.resources?.find(({ caseId }) => caseId === CASE);
    const sibling = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some(({ id }) => id === "8.3-17b"));
    assert.ok(testCase && sibling);
    let changed = 0;
    let authorizedClientList: Answer | undefined;
    await behind(
      (peer) => ({
        edit: (exchange, answer) => {
          const { streams } = peer.fixture.cast;
          const listPath = `/streams/${encodeURIComponent(streams.primary)}/records`;
          if (bearer(exchange) !== peer.ownerToken) {
            if (fault === "client" && changed === 0 && exchange.url.pathname.endsWith(listPath)) {
              if (answer.status === 200) {
                authorizedClientList = answer;
              } else if (answer.status === 403 && authorizedClientList) {
                changed += 1;
                return authorizedClientList;
              }
            }
            return answer;
          }
          return answer;
        },
      }),
      async (family) => {
        const results = await runFamilyAssertions(testCase, { families: { resources: family } });
        const client = results.find(({ caseId }) => caseId.endsWith(`@${DETAIL}`));
        // The client read decides 8.3-17a; 8.L2014c is decided by its own case.
        assert.equal(client?.outcome, fault === "client" ? "fail" : "pass", JSON.stringify(client));
        if (client?.outcome === "pass") {
          const evidence = JSON.stringify(client.evidence);
          assert.match(evidence, AS_OMISSION);
          assert.match(evidence, HTTP_REPLY);
          assert.ok(!evidence.includes(family.fixture.cast.records.shared));
        }
        assert.equal(changed, fault ? 1 : 0);
        const siblingResult = (await runFamilyAssertions(sibling, { families: { resources: family } })).find(
          ({ caseId }) => caseId.endsWith("@8.3-17b")
        );
        assert.equal(siblingResult?.outcome, "pass", JSON.stringify(siblingResult));
      }
    );
  });
}
