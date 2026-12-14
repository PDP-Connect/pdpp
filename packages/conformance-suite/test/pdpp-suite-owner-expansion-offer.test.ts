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
import { requestCore } from "../src/harness/http.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { OWNER_QUERY_CASES } from "../src/tests/resource-family-owner-query.ts";
import { behind, json, resourceFront } from "./fixtures/resource-front.ts";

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

test("a target that answers a has-many expansion as a list envelope is judged like one that answers an array", async () => {
  // Core 2224 fixes only that expansions appear under `expanded`; the Personal Server answers `{ object: "list", data }`.
  const envelope = (value: unknown): unknown =>
    Array.isArray(value) ? { object: "list", data: value, has_more: false } : value;
  const relist = (record: Record<string, unknown>) =>
    typeof record.expanded === "object" && record.expanded !== null
      ? {
          ...record,
          expanded: Object.fromEntries(
            Object.entries(record.expanded as Record<string, unknown>).map(([name, value]) => [name, envelope(value)])
          ),
        }
      : record;
  const peer = await startResourceStandIn();
  const front = await resourceFront(peer, {
    reply: (body, url) => {
      if (!url.searchParams.has("expand[]")) {
        return body;
      }
      const parsed = JSON.parse(body) as { data?: Record<string, unknown>[] };
      return JSON.stringify({ ...parsed, data: parsed.data?.map(relist) });
    },
  });
  try {
    for (const testCase of OWNER_QUERY_CASES) {
      for (const result of await runFamilyAssertions(testCase, { families: { resources: front.family } })) {
        if ((EXPANSION_RECORDS as readonly string[]).includes(idOf(result.caseId))) {
          assert.equal(result.outcome, "pass", `${result.caseId}: ${JSON.stringify(result).slice(0, 600)}`);
        }
      }
    }
  } finally {
    await front.close();
    await peer.close();
  }
});

test("the expansion scope rule is judged on the axes a one-subject target arranges, citing the owner credential exchange for the subject", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2259c"));
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  try {
    const { ownerQuery } = peer.fixture;
    const scope = ownerQuery?.scope;
    assert.ok(ownerQuery && scope);
    const family = {
      ...peer,
      fixture: {
        ...peer.fixture,
        ownerQuery: {
          ...ownerQuery,
          scope: { ...scope, outside: scope.outside.filter(({ boundary }) => boundary !== "subject") },
          // The product's own owner-credential route, which names a source and returns one bearer.
          ownerSubjectExchange: async () => {
            await requestCore(peer.queryBase, `${peer.queryBase}/streams`, { token: peer.ownerToken ?? "" });
          },
        },
      },
    };
    const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
    assert.equal(result?.outcome, "pass", JSON.stringify(result).slice(0, 600));
  } finally {
    await peer.close();
  }
});
