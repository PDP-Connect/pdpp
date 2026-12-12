// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A target whose stream metadata declares no `query.expand` and that refuses an `expand[]` request does not offer owner
// expansion (Core 2239). Kept apart from pdpp-suite-owner-query.test.ts, whose fault matrix runs for longer than a batch
// may wait.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { OWNER_QUERY_CASES } from "../src/tests/resource-family-owner-query.ts";
import { behind, json } from "./fixtures/resource-front.ts";

const NOT_OFFERED = /owner expansion not offered \(measured\)/u;
const EXPANSION_RECORDS = ["8.L2243a", "8.L2243b", "8.L2243c", "8.L2259b", "8.L2259c"] as const;

async function run(testCase: FamilyCase<"resources">, fault?: ResourceFault) {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    return await runFamilyAssertions(testCase, { families: { resources: peer } });
  } finally {
    await peer.close();
  }
}

const idOf = (caseId: string) => caseId.split("@")[1] ?? caseId.split("/")[0] ?? caseId;

test("a target that declares and refuses owner expansion is Not applicable on each expansion record", async () => {
  const outcomes: Record<string, unknown> = {};
  for (const testCase of OWNER_QUERY_CASES) {
    for (const result of await run(testCase, "owner-expansions-not-offered")) {
      outcomes[idOf(result.caseId)] = result;
    }
  }
  for (const id of EXPANSION_RECORDS) {
    const result = outcomes[id] as {
      outcome: string;
      condition?: { coreLine: number };
      evidence?: { observation: string }[];
    };
    assert.equal(result.outcome, "not-applicable", `${id}: ${JSON.stringify(result)}`);
    assert.equal(result.condition?.coreLine, 2239, id);
    assert.match(result.evidence?.at(-1)?.observation ?? "", NOT_OFFERED, id);
  }
  // The absence says nothing about the duties that do not condition on owner expansion.
  const refusal = outcomes["8.L2415a"] as { outcome: string };
  assert.equal(refusal.outcome, "pass", JSON.stringify(refusal));
});

test("a target that offers owner expansion still gets a verdict, never Not applicable, on each expansion record", async () => {
  for (const testCase of OWNER_QUERY_CASES) {
    for (const result of await run(testCase)) {
      if ((EXPANSION_RECORDS as readonly string[]).includes(idOf(result.caseId))) {
        assert.equal(result.outcome, "pass", `${result.caseId}: ${JSON.stringify(result)}`);
      }
    }
  }
});

test("a refusal of expand[] beside metadata that still declares an expansion is no evidence of absence", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2259b"));
  assert.ok(testCase);
  await behind(
    {
      edit: ({ url }, answer) =>
        url.searchParams.has("expand[]")
          ? { ...json(answer, { error: { code: "invalid_expand", type: "invalid_request_error" } }), status: 400 }
          : answer,
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.notEqual(results[0]?.outcome, "not-applicable");
    }
  );
});
