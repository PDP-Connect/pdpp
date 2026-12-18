// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A target that refuses a valid exact owner filter does not offer owner filters (Core 2234). Kept apart from
// pdpp-suite-owner-query.test.ts, whose fault matrix runs for longer than a batch may wait.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { OWNER_QUERY_CASES } from "../src/tests/resource-family-owner-query.ts";
import { behind, json, resourceFront } from "./fixtures/resource-front.ts";

const NOT_OFFERED = /owner filters not offered \(measured\)/u;
const OWNER_FILTER_RECORDS = ["8.L2235a", "8.L2257a", "8.L2241a", "8.L2241b", "RS-22d"] as const;

async function run(testCase: FamilyCase<"resources">, fault?: ResourceFault) {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    return await runFamilyAssertions(testCase, { families: { resources: peer } });
  } finally {
    await peer.close();
  }
}

test("a target that refuses a valid exact owner filter is Not applicable on each owner-filter record", async () => {
  const outcomes: Record<string, unknown> = {};
  for (const testCase of OWNER_QUERY_CASES) {
    for (const result of await run(testCase, "owner-filters-not-offered")) {
      const id = result.caseId.split("@")[1] ?? result.caseId.split("/")[0] ?? result.caseId;
      outcomes[id] = result;
    }
  }
  for (const id of OWNER_FILTER_RECORDS) {
    const result = outcomes[id] as {
      outcome: string;
      condition?: { coreLine: number };
      evidence?: { observation: string }[];
    };
    assert.equal(result.outcome, "not-applicable", `${id}: ${JSON.stringify(result)}`);
    assert.equal(result.condition?.coreLine, 2234, id);
    assert.match(result.evidence?.at(-1)?.observation ?? "", NOT_OFFERED, id);
  }
  // The refusal says nothing about the duties that do not condition on owner filters.
  for (const [id, result] of Object.entries(outcomes)) {
    if (!(OWNER_FILTER_RECORDS as readonly string[]).includes(id)) {
      assert.equal((result as { outcome: string }).outcome, "pass", `${id}: ${JSON.stringify(result)}`);
    }
  }
});

test("a target that publishes a range filter in owner metadata and refuses it fails the range records", async () => {
  const outcomes: Record<string, { outcome: string }> = {};
  for (const testCase of OWNER_QUERY_CASES) {
    for (const result of await run(testCase, "owner-range-filters-advertised-not-served")) {
      outcomes[result.caseId.split("@")[1] ?? result.caseId.split("/")[0] ?? result.caseId] = result;
    }
  }
  // Exact owner filters are refused, but a range filter is declared: the capability is offered, so no record excuses itself.
  for (const id of ["8.L2241a", "8.L2241b", "RS-22d"]) {
    assert.equal(outcomes[id]?.outcome, "fail", `${id}: ${JSON.stringify(outcomes[id])}`);
  }
  for (const id of OWNER_FILTER_RECORDS) {
    assert.notEqual(outcomes[id]?.outcome, "not-applicable", id);
  }
});

test("a refusal of the owner read itself does not show owner filters are not offered", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2241a"));
  assert.ok(testCase);
  await behind(
    {
      edit: ({ url }, answer) =>
        url.searchParams.has("filter[title]")
          ? { ...json(answer, { error: { code: "invalid_cursor", type: "invalid_request_error" } }), status: 400 }
          : answer,
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.notEqual(results[0]?.outcome, "not-applicable");
    }
  );
});

test("a target that offers range filters and no exact filter is judged on the range shapes of an invalid filter", async () => {
  // The Personal Server refuses every exact `filter[x]` as an unsupported parameter and serves declared range filters.
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2257a"));
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  const front = await resourceFront(peer, {
    request: (url) =>
      [...url.searchParams.keys()].some((key) => /^filter\[[^\]]+\]$/u.test(key))
        ? Response.json(
            { error: { type: "invalid_request_error", code: "invalid_request", param: "filter", message: "Unsupported query parameter" } },
            { status: 400 }
          )
        : undefined,
  });
  try {
    const results = await runFamilyAssertions(testCase, { families: { resources: front.family } });
    for (const result of results) {
      assert.equal(result.outcome, "pass", `${result.caseId}: ${JSON.stringify(result).slice(0, 500)}`);
    }
  } finally {
    await front.close();
    await peer.close();
  }
});
