// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { clauseById, isPartialFor } from "../src/requirements/matrix.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const caseId = "8.L2071a/stream-list-counts-match-token-scope";

test("the exact stream-count record has a direct case and the legacy link stays partial", () => {
  const clause = clauseById("8.8-1");
  assert.ok(clause);
  assert.equal(isPartialFor(clause, "resource-server"), true);
  assert.deepEqual(clause.caseIds, ["RS-1/list-streams-envelope"]);
  const entry = buildAssessmentPlan({ roles: ["resource-server"] }).entries.find(
    ({ record }) => record.id === "8.L2071a"
  );
  assert.equal(entry?.kind, "cases");
  assert.deepEqual(
    entry.cases.map((item) => item.caseId),
    [caseId]
  );
});

test("the stand-in's count and membership pass in both token scopes and fail with a seeded lie", async () => {
  const probe = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(probe);
  const peer = await startResourceStandIn();
  try {
    const clean = await probe.run(peer);
    assert.ok("outcome" in clean && clean.outcome === "pass", JSON.stringify(clean));
    assert.ok(clean.evidence.some(({ observation }) => observation.startsWith("GET /(query-base)/streams → HTTP 200")));
    assert.ok(
      clean.evidence.some(({ observation }) =>
        observation.startsWith("GET /(query-base)/streams/(stream)/records → HTTP 200")
      )
    );
    peer.fault("8.L2071a");
    const faulty = await probe.run(peer);
    assert.ok("outcome" in faulty && faulty.outcome === "fail");
    assert.ok(faulty.detail?.includes("client listing disagrees with the authorized stream set"));
    assert.ok(faulty.detail?.includes("owner stream count does not match the accessible records"));
  } finally {
    await peer.close();
  }
});
