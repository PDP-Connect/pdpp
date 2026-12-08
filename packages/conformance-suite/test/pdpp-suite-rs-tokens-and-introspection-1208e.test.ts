// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { bearer, behind, json, parsed, rowsOf } from "./fixtures/resource-front.ts";

const ID = "8.L2014c";
const CASE = "8.L2014c/owner-list-follows-remaining-bindings";
const CAPTURED_OMISSION = /captured AS answer omitted the tested binding/u;
const HTTP_REPLY = /HTTP 200/u;

test("the resource plan judges omitted owner bindings on the list response", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const entry = plan.entries.find(({ record }) => record.id === ID);
  assert.ok(entry?.kind === "cases" && entry.cases.some(({ caseId }) => caseId === CASE));
});

for (const fault of [false, true]) {
  test(`the owner list follows the remaining binding (seeded fault: ${fault})`, async () => {
    const probe = FAMILY_CASES.resources?.find(({ caseId }) => caseId === CASE);
    const sibling = FAMILY_CASES.resources?.find(({ caseId }) =>
      caseId.endsWith("/separated-reads-need-introspected-bindings")
    );
    assert.ok(probe && sibling);
    let authorizedRow: Record<string, unknown> | undefined;
    let changed = 0;
    await behind(
      (peer) => ({
        edit: (exchange, answer) => {
          const { instances, records, streams } = peer.fixture.cast;
          if (
            !fault ||
            changed !== 0 ||
            answer.status !== 200 ||
            bearer(exchange) !== peer.ownerToken ||
            !exchange.url.pathname.endsWith(`/streams/${encodeURIComponent(streams.primary)}/records`)
          ) {
            return answer;
          }
          const body = parsed(answer);
          const rows = rowsOf(body);
          const target = rows.find(({ instance_id, id }) => instance_id === instances.first && id === records.shared);
          if (target) {
            authorizedRow = target;
          } else if (authorizedRow) {
            changed += 1;
            return json(answer, { ...body, data: [...rows, authorizedRow] });
          }
          return answer;
        },
      }),
      async (family) => {
        const [result] = await runFamilyAssertions(probe, { families: { resources: family } });
        assert.equal(result?.outcome, fault ? "fail" : "pass", JSON.stringify(result));
        assert.equal(changed, fault ? 1 : 0);
        if (result?.outcome === "pass") {
          const evidence = JSON.stringify(result.evidence);
          assert.match(evidence, CAPTURED_OMISSION);
          assert.match(evidence, HTTP_REPLY);
          assert.ok(!evidence.includes(family.fixture.cast.records.shared));
        }
        const [other] = await runFamilyAssertions(sibling, { families: { resources: family } });
        assert.equal(other?.outcome, "pass", JSON.stringify(other));
      }
    );
  });
}
