// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resource server's side of introspection on the resources stand-in (Core 8.L1957a to 8.L2018a). The RS
// calls its authorization server over real HTTP and the call is captured shape-only, so the records about the
// call, its cache and enforcing the answer are judged. The clean stand-in passes every one; each seeded fault
// fails its own record, and only records that judge the same read beside it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import { RESOURCE_FAULTS } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { INTROSPECTION_CASES } from "../src/tests/resource-family-introspection.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

test("an issuer-authenticated form POST can return inactive without failing request form", async () => {
  const testCase = cases().find(({ requirements }) => requirements.some(({ id }) => id === "8.L1957a"));
  assert.ok(testCase);
  const peer = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 3 });
  try {
    assert.ok(peer.introspection);
    const facet = peer.introspection;
    const { grant } = peer;
    const family: ResourcesFamily = {
      ...peer,
      grant: async (selection) => {
        const issued = await grant(selection);
        await facet.answer(issued.token, "inactive");
        return issued;
      },
      introspection: {
        ...facet,
        calls: () =>
          facet.calls().map((call) => ({
            ...call,
            requestMedia: "application/x-www-form-urlencoded; charset=UTF-8",
            request: { ...call.request, headerNames: ["content-type"] },
          })),
      },
    };
    const results = await runFamilyAssertions(testCase, { families: { resources: family } });
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.3-1"))?.outcome, "pass");
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L1957a"))?.outcome, "pass");
  } finally {
    await peer.close();
  }
});

test("header presence alone cannot verify issuer authentication", async () => {
  const testCase = cases().find(({ requirements }) => requirements.some(({ id }) => id === "8.L1957a"));
  assert.ok(testCase);
  const peer = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 3 });
  try {
    assert.ok(peer.introspection);
    const facet = peer.introspection;
    const family: ResourcesFamily = {
      ...peer,
      introspection: {
        ...facet,
        calls: () => facet.calls().map(({ authenticated: _auth, ...call }) => call),
      },
    };
    const results = await runFamilyAssertions(testCase, { families: { resources: family } });
    assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.3-1"))?.outcome), "not-verified");
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2006c"))?.outcome, "pass");
  } finally {
    await peer.close();
  }
});

test("an inactive-token read fails if the resource server returns a bare success", async () => {
  const testCase = cases().find(({ requirements }) => requirements.some(({ id }) => id === "8.1-4"));
  assert.ok(testCase);
  await behind(
    {
      edit: (_exchange, answer) => (answer.status === 401 ? { ...answer, status: 200, body: "{}" } : answer),
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.1-4"))?.outcome, "fail");
    }
  );
});

test("a missing instance binding must return grant_invalid", async () => {
  const testCase = cases().find(({ requirements }) => requirements.some(({ id }) => id === "8.3-17b"));
  assert.ok(testCase);
  await behind(
    {
      edit: (_exchange, answer) => {
        const body = parsed(answer);
        return answer.status === 403
          ? json(answer, { ...body, error: { ...(body.error as object), code: "insufficient_scope" } })
          : answer;
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.3-17b"))?.outcome, "fail");
    }
  );
});

test("a correct refusal still fails the complete-context row after a second lookup", async () => {
  const actual = await outcomes("8.L2006c");
  assert.equal(actual["8.L2006b"], "fail");
});

/** Every record the introspection cases judge; each has a seeded fault of the same id. */
const JUDGED = [
  "8.L1957a",
  "8.3-1",
  "8.L2006c",
  "8.L1957b",
  "8.L2018a",
  "8.1-4",
  "8.L1959a",
  "8.3-19",
  "8.L1961a",
  "8.L2016e",
  "8.L2006b",
  "8.L2002d",
  "8.3-7",
  "8.3-17b",
  "8.L2014b",
  "8.3-12",
  "8.3-13",
  "8.3-14",
  "8.3-15",
] as const;

/** A fault whose read another record judges too, so that record fails beside it. */
const ALSO_FAILS: Readonly<Partial<Record<string, readonly string[]>>> = {
  // 8.L1961a joins the unrecognized-kind reads: the companion URI and the case-differing kind among them.
  "8.3-19": ["8.L1961a"],
  "8.L2016e": ["8.L1961a"],
  // 8.3-14 judges the exact refusal of the two malformed-floor reads.
  "8.L2006c": ["8.L2006b"],
  "8.L1957b": ["8.L2018a", "RS-3c", "S10-token-security-4"],
  "8.L2018a": ["8.L1957b", "RS-3c", "S10-token-security-4"],
  "8.3-12": ["8.3-14", "8.L2426a", "RS-30a", "RS-30b"],
  "8.3-13": ["8.3-14", "8.L2426a", "RS-30a", "RS-30b"],
  "8.3-14": ["8.3-15", "8.L2426a", "RS-30a", "RS-30b"],
  "8.3-15": ["RS-30a", "RS-30b"],
};

function cases(): readonly FamilyCase<"resources">[] {
  return INTROSPECTION_CASES.map(({ caseId }) => {
    const found = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(found, `${caseId} is a registered resource case`);
    return found;
  });
}

/** Each cited record's outcome across the introspection cases, on the clean stand-in or under one seeded fault. */
async function outcomes(fault?: ResourceFault): Promise<Readonly<Record<string, string>>> {
  const peer = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 3 });
  try {
    peer.fault(fault);
    const families: { readonly resources: ResourcesFamily } = { resources: peer };
    const seen: Record<string, string> = {};
    for (const familyCase of cases()) {
      for (const result of await runFamilyAssertions(familyCase, { families })) {
        seen[result.caseId.split("@").at(-1) ?? ""] = result.outcome;
      }
    }
    return seen;
  } finally {
    await peer.close();
  }
}

test("the clean stand-in passes every judged introspection record", async () => {
  const seen = await outcomes();
  for (const record of JUDGED) {
    assert.equal(seen[record], "pass", record);
  }
});

test("the stand-in captures one authenticated form POST per uncached protected request, shape only", async () => {
  const peer = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 3 });
  try {
    const facet = peer.introspection;
    assert.ok(facet, "the stand-in hands back the introspection capture");
    const { instances, streams } = peer.fixture.cast;
    const { token } = await peer.grant([
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const read = () =>
      fetch(`${peer.queryBase}/streams/${streams.primary}/records?limit=1`, {
        headers: { Authorization: `Bearer ${token}`, "PDPP-Version": "0.1" },
      });
    assert.equal((await read()).status, 200);
    assert.equal((await read()).status, 200);
    const calls = facet.calls();
    const requests = facet.requests();
    assert.equal(requests.length, 2);
    // The second read is served from the cached positive answer.
    assert.equal(calls.filter(({ inbound }) => inbound === requests[0]?.inbound).length, 1);
    assert.equal(calls.filter(({ inbound }) => inbound === requests[1]?.inbound).length, 0);
    const [call] = calls;
    assert.ok(call);
    assert.equal(call.request.method, "POST");
    assert.equal(call.requestMedia, "application/x-www-form-urlencoded");
    assert.ok(call.request.headerNames?.includes("authorization"));
    assert.equal(call.kind, "client");
    assert.equal(call.active, true);
    // Nothing in the capture carries the bearer.
    assert.ok(!JSON.stringify(calls).includes(token), "the capture never holds the token");
  } finally {
    await peer.close();
  }
});

/**
 * 8.L2018a (a cache that outlives `exp`) is not separable by the real-time cache case: it moves no clock to put `exp`
 * inside the cache window, so its record shares the 60-second outcome and a short access-token lifetime is a separate
 * deployment input.
 */
const NOT_SEPARABLE = new Set<string>(["8.L2018a"]);

for (const fault of JUDGED.filter((record) => !NOT_SEPARABLE.has(record))) {
  test(`the ${fault} fault fails ${fault} and no record that judges another read`, async () => {
    assert.ok((RESOURCE_FAULTS as readonly string[]).includes(fault), `${fault} is a seeded fault`);
    const seen = await outcomes(fault as ResourceFault);
    assert.equal(seen[fault], "fail", fault);
    const allowed = new Set<string>([fault, ...(ALSO_FAILS[fault] ?? [])]);
    for (const [record, outcome] of Object.entries(seen)) {
      if (outcome === "fail") {
        assert.ok(allowed.has(record), `the ${fault} fault also failed ${record}`);
      }
      assert.notEqual(legacyOutcomeName(outcome), "not-verified", `the ${fault} fault left ${record} Not verified`);
    }
  });
}

test("the assessment plan no longer leaves a judged introspection record as a gap", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of JUDGED) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry, `${id} is in the resource server's scope`);
    const planned = entry.kind === "declared" ? entry.underlying : entry;
    assert.notEqual(planned.kind, "gap", id);
    if (planned.kind === "cases") {
      assert.ok(
        planned.cases.some((item) => item.legacy === undefined),
        `${id} is decided by a family case`
      );
    }
  }
});

test("duplicate required fields on an unused stream invalidate the entire grant", async () => {
  const testCase = cases().find(({ requirements }) => requirements.some(({ id }) => id === "8.3-12"));
  assert.ok(testCase);
  let duplicate = false;
  await behind(
    {
      edit: (_exchange, answer) => {
        if (!duplicate || answer.status !== 403) {
          return answer;
        }
        duplicate = false;
        return json({ ...answer, status: 200 }, { object: "list", has_more: false, data: [] });
      },
    },
    async (family) => {
      const facet = family.introspection;
      assert.ok(facet);
      const instrumented: ResourcesFamily = {
        ...family,
        introspection: {
          ...facet,
          async answer(token, change, stream) {
            await facet.answer(token, change, stream);
            duplicate = String(change) === "floor-duplicate" && stream === family.fixture.cast.streams.related;
          },
        },
      };
      const results = await runFamilyAssertions(testCase, { families: { resources: instrumented } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.3-12"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.3-13"))?.outcome, "pass");
    }
  );
});

test("an inactive-token 401 needs the invalid_token Bearer challenge", async () => {
  const testCase = cases().find(({ requirements }) => requirements.some(({ id }) => id === "8.1-4"));
  assert.ok(testCase);
  await behind(
    {
      edit: (_exchange, answer) => {
        if (answer.status !== 401) {
          return answer;
        }
        const { "www-authenticate": _challenge, ...headers } = answer.headers;
        return { ...answer, headers };
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.1-4"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L1959a"))?.outcome, "pass");
    }
  );
});

test("a cache replay without a deciding resource response cannot pass the cache bounds", async () => {
  const testCase = cases().find(({ requirements }) => requirements.some(({ id }) => id === "8.L1957b"));
  assert.ok(testCase);
  const seen = new Set<string>();
  await behind(
    {
      edit: ({ headers }, answer) => {
        const bearer = headers.authorization ?? "";
        if (seen.has(bearer)) {
          return { ...answer, status: 500, body: "{}" };
        }
        seen.add(bearer);
        return answer;
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.equal(
        legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.L1957b"))?.outcome),
        "not-verified"
      );
      assert.equal(
        legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.L2018a"))?.outcome),
        "not-verified"
      );
    }
  );
});

test("an answered introspection error counts before a repeated lookup", async () => {
  const peer = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 3 });
  try {
    peer.fault("8.L2006c");
    const facet = peer.introspection;
    assert.ok(facet);
    const probe = cases().find(({ requirements }) => requirements.some(({ id }) => id === "8.L2006b"));
    assert.ok(probe);
    const family = {
      ...peer,
      introspection: {
        ...facet,
        calls: () => {
          const captured = facet.calls();
          return captured.map((call, index) =>
            call.inbound === captured[index + 1]?.inbound ? { ...call, status: 500 } : call
          );
        },
      },
    };
    const results = await runFamilyAssertions(probe, { families: { resources: family } });
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2006b"))?.outcome, "fail");
  } finally {
    await peer.close();
  }
});
