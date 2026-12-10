// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import type { Answer } from "./fixtures/edit-proxy.ts";
import { bearer, behind } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const DETAIL = "8.3-17a";
const OWNER_DETAIL = "8.L2014c";
const CASE = "8.3-17a/separated-reads-need-introspected-bindings";
const HTTP_REPLY = /HTTP 200/u;
const AS_OMISSION = /peer.s answer for this bearer omitted/u;

test("the plan registers a direct separated-resource handle decision", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  assert.ok(FAMILY_CASES.resources?.some(({ caseId }) => caseId === CASE));
  const entry = plan.entries.find(({ record }) => record.id === DETAIL);
  assert.equal(entry?.kind === "declared" ? entry.underlying.kind : entry?.kind, "cases");
});

for (const fault of [undefined, "client", DETAIL]) {
  test(`an omitted binding limits client and owner reads (${fault ?? "clean"})`, async () => {
    const testCase = FAMILY_CASES.resources?.find(({ caseId }) => caseId === CASE);
    const sibling = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some(({ id }) => id === "8.3-17b"));
    assert.ok(testCase && sibling);
    let changed = 0;
    let authorizedClientList: Answer | undefined;
    let authorizedDetail: Answer | undefined;
    await behind(
      (peer) => ({
        edit: (exchange, answer) => {
          const { streams, records } = peer.fixture.cast;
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
          if (exchange.url.pathname.endsWith(`${listPath}/${encodeURIComponent(records.shared)}`)) {
            if (answer.status === 200) {
              authorizedDetail = answer;
            } else if (fault === DETAIL && answer.status === 404 && authorizedDetail) {
              changed += 1;
              return authorizedDetail;
            }
          }
          return answer;
        },
      }),
      async (family) => {
        const results = await runFamilyAssertions(testCase, { families: { resources: family } });
        const client = results.find(({ caseId }) => caseId.endsWith(`@${DETAIL}`));
        const owner = results.find(({ caseId }) => caseId.endsWith(`@${OWNER_DETAIL}`));
        // The client read decides 8.3-17a and the owner detail read decides 8.L2014c, each on its own.
        assert.equal(client?.outcome, fault === "client" ? "fail" : "pass", JSON.stringify(client));
        assert.equal(owner?.outcome, fault === DETAIL ? "fail" : "pass", JSON.stringify(owner));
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

test("an owner-binding change without a matching captured answer cannot decide the handle record", async () => {
  const testCase = FAMILY_CASES.resources?.find(({ caseId }) => caseId === CASE);
  assert.ok(testCase);
  await behind({}, async (family) => {
    const facet = family.introspection;
    assert.ok(facet && family.ownerToken);
    const observed: ResourcesFamily = {
      ...family,
      introspection: {
        ...facet,
        answer(token, change, selector) {
          return token === family.ownerToken ? undefined : facet.answer(token, change, selector);
        },
      },
    };
    const results = await runFamilyAssertions(testCase, { families: { resources: observed } });
    const owner = results.find(({ caseId }) => caseId.endsWith(`@${OWNER_DETAIL}`));
    const client = results.find(({ caseId }) => caseId.endsWith(`@${DETAIL}`));
    assert.equal(legacyOutcomeName(owner?.outcome), "not-verified", JSON.stringify(owner));
    // A missing owner fixture does not erase the observed client result.
    assert.equal(client?.outcome, "pass", JSON.stringify(client));
  });
});
