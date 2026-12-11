// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { OWNER_QUERY_FAULTS } from "../src/harness/families/resources.ts";
import { compareCodePoints } from "../src/harness/record-order.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { ELAPSED_PAUSE } from "../src/tests/resource-family-cursor-privacy.ts";
import { object, rows } from "../src/tests/resource-family-kit.ts";
import { OWNER_QUERY_CASES } from "../src/tests/resource-family-owner-query.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

// The cursor case pauses in real time between samples. The unit run shortens it.
ELAPSED_PAUSE.ms = 20;

test("owner fields preserve additional required members declared in the stream schema", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2223e"));
  assert.ok(testCase);
  await behind(
    (peer) => ({
      edit: ({ headers, url }, answer) => {
        if (headers.authorization !== `Bearer ${peer.ownerToken}` || answer.status !== 200) {
          return answer;
        }
        const body = parsed(answer);
        const schema = object(body.schema);
        if (url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`)) {
          return json(answer, { ...body, schema: { ...schema, required: [...rows(schema.required), "title"] } });
        }
        if (url.searchParams.get("fields") === "body") {
          return json(answer, {
            ...body,
            data: rows(body.data).map((row) => ({
              ...object(row),
              data: { ...object(object(row).data), title: peer.fixture.cast.titles.sharedFirst },
            })),
          });
        }
        return answer;
      },
    }),
    async (family) => {
      // The required floor comes from the metadata the product publishes (edited above), not the fixture inventory.
      const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(result?.outcome, "pass");
    }
  );
});

test("an owner expansion must preserve the parent instance on joined rows", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2243c"));
  assert.ok(testCase);
  await behind(
    (peer) => ({
      edit: ({ url }, answer) => {
        const relation = url.searchParams.get("expand[]");
        if (!relation || answer.status !== 200) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, {
          ...body,
          data: rows(body.data).map((value) => {
            const row = object(value);
            const expanded = object(row.expanded);
            const joined = rows(expanded[relation]).map((item) => ({
              ...object(item),
              instance_id: peer.fixture.cast.instances.absent,
            }));
            return { ...row, expanded: { ...expanded, [relation]: joined } };
          }),
        });
      },
    }),
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(results[0]?.outcome, "fail");
    }
  );
});

// Core 2257 asks for HTTP 400 with `invalid_request` or `unknown_field`; it names no type (Core 2402 to 2403).
test("owner filter status and error code are judged independently of an error type", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2257a"));
  assert.ok(testCase);
  await behind(
    {
      edit: ({ url }, answer) => {
        if (!url.searchParams.has("filter[pdpp_probe_missing]")) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, { ...body, error: { ...object(body.error), type: "permission_error" } });
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.deepEqual(
        results.map(({ outcome }) => outcome),
        ["pass", "pass"]
      );
    }
  );
});

test("a declared owner range that serves excluded rows fails its range record", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2241a"));
  assert.ok(testCase);
  await behind(
    {
      forward: (exchange) => {
        const url = new URL(exchange.url);
        url.searchParams.delete("filter[created_at][gte]");
        return { ...exchange, url };
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(results[0]?.outcome, "fail");
    }
  );
});

test("a typed owner range must exclude invalid stored values even when the bound is valid", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2241b"));
  assert.ok(testCase);
  await behind(
    (peer) => ({
      forward: (exchange) => {
        const url = new URL(exchange.url);
        const sample = peer.fixture.cast.time.constrained.find(({ stream }) =>
          url.pathname.endsWith(`/${stream}/records`)
        );
        if (sample && url.searchParams.get(`filter[${sample.field}][gte]`) === sample.range.since) {
          url.searchParams.delete(`filter[${sample.field}][gte]`);
        }
        return { ...exchange, url };
      },
    }),
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2241b"))?.outcome, "fail");
    }
  );
});

test("owner metadata publishes a view that the owner can use to read records", async () => {
  const peer = await startResourceStandIn();
  try {
    const path = `${peer.queryBase}/streams/${peer.fixture.cast.streams.primary}`;
    const headers = { Authorization: `Bearer ${peer.ownerToken}`, "PDPP-Version": "0.1" };
    const metadata = await (await fetch(path, { headers })).json();
    assert.ok(rows(object(metadata).views).some((view) => object(view).id === "basic"));
    const listing = await fetch(`${path}/records?view=basic`, { headers });
    assert.equal(listing.status, 200);
    assert.ok(rows(object(await listing.json()).data).length > 0);
  } finally {
    await peer.close();
  }
});

const ALSO_FAILS: Readonly<Partial<Record<ResourceFault, readonly string[]>>> = {
  "8.L2222b": ["8.L2223d"],
  "8.L2235a": ["8.L2257a"],
  "8.L2241b": ["RS-22d"],
  "8.L2243a": ["8.L2415a"],
  "RS-22d": ["8.L2241b"],
};

async function run(testCase: FamilyCase<"resources">, fault?: ResourceFault) {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    return await runFamilyAssertions(testCase, { families: { resources: peer } });
  } finally {
    await peer.close();
  }
}

test("the clean stand-in passes all 19 owner-query records registered in the resource-server plan", async () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const records = OWNER_QUERY_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id));
  assert.equal(new Set(records).size, 19);
  for (const id of records) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry);
    const planned = entry.kind === "declared" ? entry.underlying : entry;
    assert.equal(planned.kind, "cases", id);
  }
  for (const testCase of OWNER_QUERY_CASES) {
    for (const result of await run(testCase)) {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  }
});

const existingCases = (FAMILY_CASES.resources ?? []).filter((item) => !OWNER_QUERY_CASES.includes(item));

async function existingOutcomes(fault?: ResourceFault) {
  const results: Record<string, string> = {};
  for (const testCase of existingCases) {
    // biome-ignore lint/performance/noAwaitInLoops: keep stand-in server creation bounded through the fault matrix.
    const assertions = await run(testCase, fault);
    for (const { caseId, outcome } of assertions) {
      results[caseId] = legacyOutcomeName(outcome) ?? outcome;
    }
  }
  return results;
}

let baseline: ReturnType<typeof existingOutcomes> | undefined;

function cleanExistingOutcomes() {
  baseline ??= existingOutcomes();
  return baseline;
}

for (const fault of OWNER_QUERY_FAULTS) {
  test(`the owner fault ${fault} fails exactly its records`, async () => {
    const ownerOutcomes = (await Promise.all(OWNER_QUERY_CASES.map((testCase) => run(testCase, fault)))).flat();
    const failed = ownerOutcomes.filter(({ outcome }) => outcome === "fail");
    assert.deepEqual(
      failed.map(({ caseId }) => caseId.split("@")[1] ?? caseId.split("/")[0] ?? caseId).sort(compareCodePoints),
      [fault, ...(ALSO_FAILS[fault] ?? [])].sort(compareCodePoints),
      JSON.stringify(ownerOutcomes.filter(({ outcome }) => outcome !== "pass"))
    );
    assert.deepEqual(
      ownerOutcomes.filter(({ outcome }) => legacyOutcomeName(outcome) === "not-verified"),
      []
    );
    const clean = await cleanExistingOutcomes();
    const counts = "8.L2071a/stream-list-counts-match-token-scope";
    assert.equal(clean[counts], "pass");
    // Scope leakage also changes the inventoried sync. Projection mistakes affect the
    // client/owner comparison, and a nonempty hidden-change session cannot test cursor privacy.
    const expected = { ...clean };
    const syncInventory = "RS-7a/complete-sync-walk-and-expiry-on-every-stream";
    const syncProjection = "RS-7c/sync-uses-client-grant-and-owner-projections";
    const cursorPrivacy = "RS-21c/opaque-cursors-dont-signal-hidden-changes";
    if (fault === "8.L2236a") {
      expected[counts] = "fail";
      expected[syncInventory] = "fail";
    }
    if (fault === "8.L2236b" || fault === "8.L2251c") {
      expected[syncProjection] = "fail";
    }
    if (fault === "8.L2251c") {
      expected[cursorPrivacy] = "not-verified";
    }
    assert.deepEqual(await existingOutcomes(fault), expected);
  });
}

test("owner expansion witnesses are associated with their scope regardless of fixture order", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2259c"));
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  try {
    const { ownerQuery } = peer.fixture;
    assert.ok(ownerQuery?.scope);
    const { scope } = ownerQuery;
    const family = {
      ...peer,
      fixture: {
        ...peer.fixture,
        ownerQuery: {
          ...ownerQuery,
          scope: { ...scope, outside: [...scope.outside].reverse() },
        },
      },
    };
    const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
    assert.equal(result?.outcome, "pass");
  } finally {
    await peer.close();
  }
});

test("owner scope needs independently matched subject, source, and connection", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2236a"));
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  try {
    const { ownerQuery } = peer.fixture;
    assert.ok(ownerQuery?.scope);
    const { scope } = ownerQuery;
    const family = {
      ...peer,
      fixture: {
        ...peer.fixture,
        ownerQuery: {
          ...ownerQuery,
          scope: {
            ...scope,
            outside: scope.outside.map(({ boundary, id, token }) => ({ boundary, id, token })),
          },
        },
      },
    };
    const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
    assert.equal(legacyOutcomeName(result?.outcome), "not-verified");
  } finally {
    await peer.close();
  }
});

test("the default owner cursor sort is observed independently of explicit asc and desc", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2245a"));
  assert.ok(testCase);
  await behind(
    (peer) => ({
      forward: (exchange) => {
        const url = new URL(exchange.url);
        if (
          url.pathname.endsWith(`/${peer.fixture.ownerQuery?.order?.stream}/records`) &&
          !url.searchParams.has("order")
        ) {
          url.searchParams.set("order", "asc");
        }
        return { ...exchange, url };
      },
    }),
    async (family) => {
      const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(result?.outcome, "fail");
    }
  );
});

test("a target supplying only view, changeView and order gets verdicts for sort and view binding and a named not-run for expansion", async () => {
  const peer = await startResourceStandIn();
  try {
    const { ownerQuery } = peer.fixture;
    assert.ok(ownerQuery?.order && ownerQuery.view);
    const { order, view, changeView } = ownerQuery;
    const family = {
      ...peer,
      fixture: {
        ...peer.fixture,
        ownerQuery: { view, order, ...(changeView ? { changeView } : {}) },
      },
    };
    const observe = async (id: string) => {
      const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some((item) => item.id === id));
      assert.ok(testCase);
      const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
      return result;
    };
    assert.equal((await observe("8.L2245a"))?.outcome, "pass");
    assert.equal((await observe("8.L2253b"))?.outcome, "pass");
    const expansion = await observe("8.L2243a");
    assert.equal(expansion?.outcome, "not-run");
    assert.ok(JSON.stringify(expansion?.reason).includes("owner-query-expansion-fixture"));
  } finally {
    await peer.close();
  }
});

test("an owner sync token that survives a view change fails view binding, and the refusal is judged on an unused token", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2253b"));
  assert.ok(testCase);
  await behind(
    {
      edit: ({ url }, answer) => {
        const since = url.searchParams.get("changes_since");
        if (!(since && since !== "beginning" && url.searchParams.has("view")) || answer.status === 200) {
          return answer;
        }
        // The product resumes every token, spent or not, whatever the view now resolves to.
        return {
          ...json(answer, { object: "list", data: [], has_more: false, next_changes_since: "resumed" }),
          status: 200,
        };
      },
    },
    async (family) => {
      const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(result?.outcome, "fail");
    }
  );
});

test("owner view binding is Not run when owner metadata shows the view did not resolve to a different field set", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2253b"));
  assert.ok(testCase);
  await behind(
    (peer) => ({
      edit: ({ headers, url }, answer) => {
        const isMetadata = url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`);
        if (headers.authorization !== `Bearer ${peer.ownerToken}` || answer.status !== 200 || !isMetadata) {
          return answer;
        }
        // The product keeps publishing the original field set after the republish.
        const body = parsed(answer);
        return json(answer, {
          ...body,
          views: rows(body.views).map((view) => ({ ...object(view), fields: ["id", "title"] })),
        });
      },
    }),
    async (family) => {
      const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(result?.outcome, "not-run", JSON.stringify(result));
      assert.ok(JSON.stringify(result).includes("view-resolves-to-different-field-set"));
    }
  );
});

const OWNER_FILTER_RECORDS = ["8.L2235a", "8.L2257a", "8.L2241a", "8.L2241b", "RS-22d"] as const;

test("a target that refuses a valid exact owner filter is Not applicable on each owner-filter record", async () => {
  const outcomes: Record<string, unknown> = {};
  for (const testCase of OWNER_QUERY_CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: each case starts its own stand-in.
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
    assert.equal(result?.outcome, "not-applicable", `${id}: ${JSON.stringify(result)}`);
    assert.equal(result.condition?.coreLine, 2234, id);
    assert.match(result.evidence?.at(-1)?.observation ?? "", /owner filters not offered \(measured\)/u, id);
  }
  // The refusal says nothing about the duties that do not condition on owner filters.
  for (const [id, result] of Object.entries(outcomes)) {
    if (!(OWNER_FILTER_RECORDS as readonly string[]).includes(id)) {
      assert.equal((result as { outcome: string }).outcome, "pass", `${id}: ${JSON.stringify(result)}`);
    }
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
