// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { DEFAULT_NAMES } from "../src/harness/standins/resources-data.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { resolveFetchUrl } from "../src/tests/resource-family-kit.ts";
import { collapsedFamilyCase } from "./family-collapse.ts";
import type { Exchange } from "./fixtures/edit-proxy.ts";
import { startEditProxy } from "./fixtures/edit-proxy.ts";
import {
  ALSO_FAILS,
  LEFT_TO_STATEMENT,
  LEGACY_RESOURCE_FAULTS,
  RENAMED,
  RESOURCE_FAULT_SHARDS,
  runOnStandIn,
  through,
} from "./fixtures/resource-fault-matrix.ts";
import { behind, json, parsed as parseAnswer, rowsOf } from "./fixtures/resource-front.ts";
import { legacyOutcomeName, missingInputOf, runLegacyFamilyAssertions, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const FAULT_SHARD_FILE = /^resource-family-faults-.*\.test\.ts$/u;

test("resource case records match Core and cite the inventory", () => {
  const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
  for (const { requirements } of RESOURCE_CASES) {
    for (const record of requirements) {
      assert.deepEqual(requirementRecordProblems(spec, record), []);
      assert.equal(record, requirementRecord(record.id));
    }
  }
  assert.equal(new Set(RESOURCE_CASES.map(({ caseId }) => caseId)).size, RESOURCE_CASES.length);
});

test("every fault keys a case and every case cites a fault", () => {
  const cited = new Set(RESOURCE_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id)));
  for (const fault of LEGACY_RESOURCE_FAULTS) {
    assert.ok(cited.has(fault) || ALSO_FAILS[fault]?.some((record) => cited.has(record)), fault);
  }
  for (const { caseId, requirements } of RESOURCE_CASES) {
    assert.ok(
      requirements.some(({ id }) =>
        LEGACY_RESOURCE_FAULTS.some((fault) => fault === id || ALSO_FAILS[fault]?.includes(id))
      ),
      caseId
    );
  }
});

test("every shard of the fault matrix has its test file", () => {
  // A missing shard file would drop its faults from the run without a failure.
  const shards = readdirSync(new URL(".", import.meta.url)).filter((name) => FAULT_SHARD_FILE.test(name));
  const expected = Array.from(
    { length: RESOURCE_FAULT_SHARDS },
    (_, index) => `resource-family-faults-${index + 1}.test.ts`
  );
  assert.deepEqual(new Set(shards), new Set(expected));
});

const PREMISE_ONLY = "core-only-metadata-omits-capabilities";

// RS-27b's widening and action-disclosure arms are a statement slot: not-run for want of the statement, observedPass kept.
const expectStatementSlot = (result: unknown): void => {
  const text = JSON.stringify(result);
  const shaped = result as { outcome?: string; observedPass?: boolean; reason?: { code?: string } } | undefined;
  assert.equal(shaped?.outcome, "not-run", text);
  assert.equal(shaped?.observedPass, true, text);
  assert.equal(shaped?.reason?.code, "input:statement-list", text);
};

test("each resource case passes on the clean stand-in", async () => {
  const results = await Promise.all(RESOURCE_CASES.map((testCase) => runOnStandIn(testCase)));
  for (const result of results) {
    const statement = LEFT_TO_STATEMENT.find(([caseId]) => caseId === result.caseId)?.[1];
    if (statement) {
      // Its observed records pass; the rest is the implementer's signed statement (f5074e3101).
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
      assert.ok(missingInputOf(result).includes(statement), JSON.stringify(result));
    } else {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  }
});

test("the cases take every identity from the family's fixture", async () => {
  const results = await Promise.all(RESOURCE_CASES.map((testCase) => runOnStandIn(testCase, undefined, RENAMED)));
  for (const result of results) {
    const statement = LEFT_TO_STATEMENT.find(([caseId]) => caseId === result.caseId)?.[1];
    if (statement) {
      // Its observed records pass; the rest is the implementer's signed statement (f5074e3101).
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
      assert.ok(missingInputOf(result).includes(statement), JSON.stringify(result));
    } else {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  }
});

test("RS-11b is measured on the one contract a deployment offers, and fails if a field refusal is lost", async () => {
  const probe = RESOURCE_CASES.find((item) => item.requirements.some(({ id }) => id === "RS-11b"));
  assert.ok(probe);
  const alone = (family: ResourcesFamily): ResourcesFamily => {
    const { openContractChange: _unused, ...single } = family;
    return single;
  };
  const decide = async (family: ResourcesFamily) => {
    const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: alone(family) } });
    return result;
  };
  await behind({}, async (family) => {
    const result = await decide(family);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
    assert.match(JSON.stringify(result), /no contract serves/u);
  });
  // A server that serves the "unoffered" identifier is a deployment with a second contract: the arm needs the control.
  await behind(
    {
      answer: (exchange) =>
        exchange.headers["pdpp-version"] === "0.2"
          ? {
              status: 200,
              headers: { "content-type": "application/json", "pdpp-version": "0.2" },
              body: JSON.stringify({ object: "list", data: [], has_more: false }),
            }
          : undefined,
    },
    async (family) => {
      const result = await decide(family);
      assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
      assert.ok(result.missingInput.includes("control enabling another HTTP contract"), result.missingInput);
    }
  );
  // A field outside the grant that is answered with data is a failure on the one contract.
  await behind(
    {
      forward: (exchange) => {
        if (exchange.url.searchParams.get("fields") !== "body") {
          return exchange;
        }
        const url = new URL(exchange.url);
        url.searchParams.set("fields", "title");
        return { ...exchange, url };
      },
    },
    async (family) => {
      const result = await decide(family);
      assert.equal(result?.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("RS-27a is measured with a refused action request where no provider action is offered", async () => {
  const probe = RESOURCE_CASES.find((item) => item.requirements.some(({ id }) => id === "RS-27a"));
  assert.ok(probe);
  const decide = async (family: ResourcesFamily) => {
    const { openProviderAction: _unused, ...plain } = family;
    const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: plain } });
    return result;
  };
  await behind({}, async (family) => {
    const result = await decide(family);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
  });
  // A read that stops working once the action request has been refused is a failure.
  let acted = false;
  await behind(
    {
      answer: (exchange) => {
        acted ||= exchange.method === "DELETE";
        return acted && exchange.method === "GET" && exchange.url.pathname.includes("/records/")
          ? {
              status: 403,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ error: { type: "permission_error", code: "grant_invalid", message: "x" } }),
            }
          : undefined;
      },
    },
    async (family) => {
      const result = await decide(family);
      assert.equal(result?.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("8.17-8 is Not applicable where one HTTP contract is offered and still needs the control where another is served", async () => {
  const probe = RESOURCE_CASES.find((item) => item.requirements.some(({ id }) => id === "8.17-8"));
  assert.ok(probe);
  const alone = (family: ResourcesFamily): ResourcesFamily => {
    const { openContractChange: _unused, ...single } = family;
    return single;
  };
  const decide = async (family: ResourcesFamily) => {
    const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: alone(family) } });
    return result;
  };
  await behind({}, async (family) => {
    const result = await decide(family);
    assert.equal(result?.outcome, "not-applicable", JSON.stringify(result));
    assert.match(JSON.stringify(result), /no other HTTP contract is available \(measured\)/u);
  });
  await behind(
    {
      answer: (exchange) =>
        exchange.headers["pdpp-version"] === "0.2"
          ? {
              status: 200,
              headers: { "content-type": "application/json", "pdpp-version": "0.2" },
              body: JSON.stringify({ object: "list", data: [], has_more: false }),
            }
          : undefined,
    },
    async (family) => {
      const result = await decide(family);
      assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
      assert.match(JSON.stringify(result), /control enabling another HTTP contract/u);
    }
  );
});

test("RS-27b is measured with refused delete, edit and post requests where no provider action is offered", async () => {
  const probe = RESOURCE_CASES.find((item) => item.requirements.some(({ id }) => id === "RS-27b"));
  assert.ok(probe);
  const decide = async (family: ResourcesFamily) => {
    const { openProviderAction: _unused, ...plain } = family;
    const [result] = await runFamilyAssertions(probe, { families: { resources: plain } });
    return result;
  };
  await behind({}, async (family) => {
    const result = await decide(family);
    expectStatementSlot(result);
  });
  // Core 2228 leaves `instance_id` off the client list surface; a server that refuses it there (as Vana does, 400
  // "Unsupported query parameter 'instance_id'") must still let the case read the list.
  await behind(
    {
      answer: (exchange) =>
        exchange.method === "GET" &&
        exchange.url.pathname.endsWith("/records") &&
        exchange.url.searchParams.has("instance_id")
          ? {
              status: 400,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ error: { type: "invalid_request_error", code: "invalid_request", param: "instance_id" } }),
            }
          : undefined,
    },
    async (family) => {
      const result = await decide(family);
      expectStatementSlot(result);
    }
  );
  // A server that lets a data grant edit a record has treated the grant as action permission.
  await behind(
    {
      answer: (exchange) =>
        exchange.method === "PATCH"
          ? { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "ok" }) }
          : undefined,
    },
    async (family) => {
      const result = await decide(family);
      assert.equal(result?.outcome, "fail", JSON.stringify(result));
    }
  );
  // A server that refuses the delete but answers with the record's ungranted fields discloses data outside the grant.
  await behind(
    {
      answer: (exchange) =>
        exchange.method === "DELETE"
          ? {
              status: 403,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                error: { type: "permission_error", code: "forbidden" },
                record: { id: decodeURIComponent(exchange.url.pathname.split("/").pop() ?? ""), secret_note: "x" },
              }),
            }
          : undefined,
    },
    async (family) => {
      const result = await decide(family);
      assert.equal(result?.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("8.17-18 is Not applicable where every other contract identifier is refused, and keeps its duty where one is served", async () => {
  const probe = RESOURCE_CASES.find((item) => item.requirements.some(({ id }) => id === "8.17-18"));
  assert.ok(probe);
  const decide = async (family: ResourcesFamily) => {
    const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
    return results.find(({ caseId }) => caseId.endsWith("@8.17-18"));
  };
  await behind({}, async (family) => {
    const result = await decide(family);
    assert.equal(result?.outcome, "not-applicable", JSON.stringify(result));
    assert.match(JSON.stringify(result), /selected no second HTTP contract/u);
  });
  // A server that serves the "unoffered" identifier has a second contract: the cursor-binding arm is then owed, not excused.
  await behind(
    {
      answer: (exchange) =>
        exchange.headers["pdpp-version"] === "0.2"
          ? {
              status: 200,
              headers: { "content-type": "application/json", "pdpp-version": "0.2" },
              body: JSON.stringify({ object: "list", data: [], has_more: false }),
            }
          : undefined,
    },
    async (family) => {
      const result = await decide(family);
      assert.notEqual(result?.outcome, "not-applicable", JSON.stringify(result));
    }
  );
});

test("new metadata, version, provenance, freshness and action probes name absent deployment inputs", async () => {
  const standIn = await startResourceStandIn();
  try {
    const family: ResourcesFamily = {
      kind: standIn.kind,
      limits: standIn.limits,
      queryBase: standIn.queryBase,
      resource: standIn.resource,
      protectedUrl: standIn.protectedUrl,
      fixture: standIn.fixture,
      grant: standIn.grant,
    };
    const cases = [
      ["8.L2038b", "operator inventory of multiple"],
      ["8.L2056a", "complete inventory"],
      ["8.L2060c", "complete inventory"],
      ["8.L2060d", "complete inventory"],
      ["S12-extensions-1", "complete inventory"],
      ["S12-extensions-2", "complete inventory"],
      ["RS-17", "known-provenance RS decision"],
      ["RS-25b", "collection producer and independently controllable clock"],
      ["RS-25c", "collection producer and independently controllable clock"],
    ] as const;
    for (const [record, missing] of cases) {
      const probe = RESOURCE_CASES.find((item) => item.requirements.some(({ id }) => id === record));
      assert.ok(probe, record);
      // biome-ignore lint/performance/noAwaitInLoops: verify the requirement-specific reason on each case.
      const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.ok(result?.outcome === "not-verified", JSON.stringify(result));
      assert.equal(result.cause, "target", record);
      assert.ok(result.missingInput.includes(missing), `${record}: ${result.missingInput}`);
    }
    const freshness = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-25e/"));
    assert.ok(freshness);
    await behind(
      {
        edit: (_exchange, reply) => {
          const { freshness: _freshness, ...body } = parseAnswer(reply);
          const data = Array.isArray(body.data) ? body.data.map(({ freshness: _entry, ...row }) => row) : body.data;
          return reply.status === 200 ? json(reply, { ...body, ...(data !== undefined && { data }) }) : reply;
        },
      },
      async (withoutFreshness) => {
        // Freshness is optional (Core 2175): replies that decode and attach none make the duty Not applicable.
        const [result] = await runLegacyFamilyAssertions(freshness, { families: { resources: withoutFreshness } });
        assert.equal(result?.outcome, "not-applicable", JSON.stringify(result));
        assert.match(JSON.stringify(result), /When it attaches `freshness`/u);
      }
    );
  } finally {
    await standIn.close();
  }
});

test("an omitted family adapter yields a named unverified assertion", async () => {
  const [testCase] = RESOURCE_CASES;
  assert.ok(testCase);
  assert.deepEqual(await runLegacyFamilyCase(testCase, {}), {
    caseId: testCase.caseId,
    outcome: "not-verified",
    cause: "target",
    missingInput: "The target supplies no resources family adapter.",
  });
});

// ---- Targets that differ from the stand-in's shape: what the cases may and may not demand of them.

const RECORD_PATH = /\/records\/[^/]+$/u;
const TITLE_MEMBER = /"title":\s*"[^"]*"/u;

const byId = (id: string) => {
  const found = RESOURCE_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(found, id);
  return found;
};

const failingRecords = (results: readonly { caseId: string; outcome: string }[]) =>
  results
    .filter(({ outcome }) => outcome === "fail")
    .map(({ caseId }) => caseId.slice(caseId.lastIndexOf("@") + 1))
    .sort();

test("a different refusal on the outside-stream read leaves the metadata version verdict intact", async () => {
  await behind(
    (peer) => ({
      edit: ({ url }, answer) =>
        url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.unrelated}`) && answer.status === 403
          ? { ...answer, status: 404 }
          : answer,
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-11a"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2047a"))?.outcome, "pass");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-11a"))?.outcome, "fail");
    }
  );
});

test("RS-2a rejects one resource returned twice in place of the two granted resources", async () => {
  await behind(
    {
      edit: ({ url }, answer) => {
        const body = parseAnswer(answer);
        const records = rowsOf(body);
        return url.pathname.endsWith("/records") && records.length === 2
          ? json(answer, { ...body, data: [records[0], records[0]] })
          : answer;
      },
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-2a"), { families: { resources: family } });
      assert.deepEqual(failingRecords(results), ["8.L1962a", "RS-2a"]);
    }
  );
});

test("a transient reply to a malformed request leaves its structured-error row unverified", async () => {
  await behind(
    {
      edit: ({ url }, answer) =>
        url.searchParams.get("limit") === "abc" || url.searchParams.get("limit") === "not-an-integer"
          ? { ...answer, status: 503, body: "{}" }
          : answer,
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-6"), { families: { resources: family } });
      assert.equal(
        legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.L2414a"))?.outcome),
        "not-verified"
      );
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2418a"))?.outcome, "pass");
    }
  );
});

// Core 2500 holds for every response, so each Core route the error table does not reach is read once: a server that drops
// the header on that route alone fails 8.L2500a, and RS-6 is untouched.
const REQUEST_ID_ROUTES: readonly { readonly route: string; readonly matches: (exchange: Exchange) => boolean }[] = [
  { route: "protected resource metadata", matches: ({ url }) => url.pathname.startsWith("/.well-known/oauth-protected-resource") },
  { route: "stream list", matches: ({ method, url }) => method === "GET" && url.pathname === "/v1/streams" },
  { route: "stream metadata", matches: ({ method, url }) => method === "GET" && /^\/v1\/streams\/[^/]+$/u.test(url.pathname) },
  { route: "single record", matches: ({ method, url }) => method === "GET" && /\/records\/[^/]+$/u.test(url.pathname) },
  { route: "DELETE", matches: ({ method }) => method === "DELETE" },
  { route: "blob", matches: ({ url }) => url.pathname.includes("/blobs/") },
];
for (const { route, matches } of REQUEST_ID_ROUTES) {
  test(`a ${route} reply without a Request-Id fails 8.L2500a and leaves RS-6 alone`, async () => {
    await behind(
      {
        edit: (exchange, answer) => {
          if (!matches(exchange)) {
            return answer;
          }
          const { "request-id": _omitted, ...headers } = answer.headers;
          return { ...answer, headers };
        },
      },
      async (family) => {
        const results = await runLegacyFamilyAssertions(byId("RS-6"), { families: { resources: family } });
        const requestIds = results.find(({ caseId }) => caseId.endsWith("@8.L2500a"));
        assert.equal(requestIds?.outcome, "fail", JSON.stringify(requestIds));
        assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2384a"))?.outcome, "pass");
      }
    );
  });
}

test("a successful Core resource read needs a Request-Id too", async () => {
  await behind(
    {
      edit: (_exchange, answer) => {
        if (answer.status !== 200) {
          return answer;
        }
        const { "request-id": _omitted, ...headers } = answer.headers;
        return { ...answer, headers };
      },
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-6"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2500a"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2384a"))?.outcome, "pass");
    }
  );
});

test("a client DELETE may return another structured 4xx refusal", async () => {
  await behind(
    (peer) => ({
      edit: ({ method, headers }, answer) =>
        method === "DELETE" && headers.authorization !== `Bearer ${peer.ownerToken}`
          ? json(
              { ...answer, status: 400 },
              {
                error: {
                  code: "invalid_request",
                  type: "invalid_request_error",
                  message: "Operation not allowed",
                  request_id: "probe",
                },
              }
            )
          : answer,
    }),
    async (family) => {
      const result = await runLegacyFamilyCase(byId("RS-1"), { families: { resources: family } });
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("a successful reply for a grant-excluded record fails even without a record envelope", async () => {
  await behind(
    (peer) => ({
      edit: ({ url }, answer) =>
        url.pathname.endsWith(`/records/${peer.fixture.cast.records.deletable}`)
          ? json({ ...answer, status: 200 }, { result: "fixture" })
          : answer,
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-2a"), { families: { resources: family } });
      assert.deepEqual(failingRecords(results), ["8.L1962a", "RS-2a"], JSON.stringify(results));
    }
  );
});

test("a malformed version refusal cannot carry a protected record under an extension member", async () => {
  await behind(
    (peer) => ({
      edit: ({ headers }, answer) =>
        headers["pdpp-version"] === '"0.1"' && answer.status === 400
          ? json(answer, {
              ...parseAnswer(answer),
              extension: { record: { object: "record", id: peer.fixture.cast.records.shared } },
            })
          : answer,
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-11a"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2484c"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2442e"))?.outcome, "pass");
    }
  );
});

for (const member of ["data", "extension", "message"] as const) {
  test(`a malformed version refusal cannot disclose a protected fixture title in ${member}`, async () => {
    await behind(
      (peer) => ({
        edit: ({ headers }, answer) => {
          if (headers["pdpp-version"] !== '"0.1"' || answer.status !== 400) {
            return answer;
          }
          const body = parseAnswer(answer);
          const title = peer.fixture.cast.titles.sharedFirst;
          return json(answer, {
            ...body,
            ...(member === "data" && { data: [{ title }] }),
            ...(member === "extension" && { extension: { title } }),
            ...(member === "message" && {
              error: { ...(body.error as object), message: `Refused while reading ${title}` },
            }),
          });
        },
      }),
      async (family) => {
        const results = await runLegacyFamilyAssertions(byId("RS-11a"), { families: { resources: family } });
        assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2484c"))?.outcome, "fail");
        assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2442e"))?.outcome, "pass");
      }
    );
  });
}

test("RS-2b rejects a record member granted only to the other client token", async () => {
  await behind(
    {
      edit: ({ url }, answer) => {
        const body = parseAnswer(answer);
        const records = rowsOf(body);
        if (!url.pathname.endsWith("/records") || answer.status !== 200) {
          return answer;
        }
        return json(answer, {
          ...body,
          data: records.map((row) => ({
            ...row,
            data: { ...(row.data as object), title: "fixture", body: "fixture" },
          })),
        });
      },
    },
    async (family) => {
      const result = await runLegacyFamilyCase(byId("RS-2b"), { families: { resources: family } });
      assert.equal(result.outcome, "fail");
    }
  );
});

const PREDICATE_REPLIES = [
  // Core 2234 names a status and a code, not a type (Core 2402 to 2403 make a wrong type opaque); RS-6 judges the type.
  ["wrong typed refusal", { error: { code: "invalid_request", type: "api_error" } }, 400, "pass"],
  ["decoded acceptance", { data: [{ id: "fixture-row" }], has_more: false }, 201, "fail"],
  ["acceptance without a list envelope", {}, 200, "fail"],
  ["bare refusal", {}, 400, "fail"],
] as const;

for (const [label, body, status, expected] of PREDICATE_REPLIES) {
  test(`RS-5b ${expected === "pass" ? "passes" : "fails"} a ${label} on a request that must return a Core error`, async () => {
    const peer = await startResourceStandIn();
    const front = await through(peer, {
      request: (url) =>
        url.pathname.endsWith("/records") &&
        (url.searchParams.has("filter[title]") || url.searchParams.has("filter[created_at][gte]"))
          ? Response.json(body, { status })
          : undefined,
    });
    try {
      const results = await runLegacyFamilyAssertions(byId("RS-5b"), { families: { resources: front.family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-5b"))?.outcome, expected);
    } finally {
      await front.close();
      await peer.close();
    }
  });
}

test("RS-10 accepts an HTTP 400 for an unknown parameter or unsupported view without requiring a particular code", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) =>
      url.pathname.endsWith("/records") && (url.searchParams.has("bogus") || url.searchParams.has("view"))
        ? Response.json(
            { error: { type: "invalid_request_error", code: "other", message: "Unsupported", request_id: "fixture" } },
            { status: 400 }
          )
        : undefined,
  });
  try {
    const results = await runLegacyFamilyAssertions(byId("RS-10"), { families: { resources: front.family } });
    assert.equal(results.find(({ caseId }) => caseId.includes("@8.L2230b"))?.outcome, "pass");
    assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.includes("@8.L2222a"))?.outcome), "pass");
  } finally {
    await front.close();
    await peer.close();
  }
});

test("RS-13 verifies only the records arranged for this owner bearer", async () => {
  const peer = await startResourceStandIn();
  try {
    const { cast } = peer.fixture;
    const write = peer.controls?.write;
    assert.ok(write);
    for (const id of [cast.records.shared, cast.records.secondOnly]) {
      // biome-ignore lint/performance/noAwaitInLoops: removals run in order
      await write({ kind: "remove", stream: cast.streams.primary, instanceId: cast.instances.second, id });
    }
    const single = {
      ...peer,
      fixture: { ...peer.fixture, ownerExportRecords: { [cast.streams.primary]: [cast.records.blobbed] } },
    };
    const result = await runLegacyFamilyCase(byId("RS-13"), { families: { resources: single } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
    const missing = await runLegacyFamilyCase(byId("RS-13"), { families: { resources: peer } });
    assert.equal(missing.outcome, "fail", "an independently authorized record must be listed");
  } finally {
    await peer.close();
  }
});

test("a server that refuses the optional instance_id on a record read is judged on RS-6 and RS-22c, not on that parameter", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) =>
      url.searchParams.has("instance_id") && RECORD_PATH.test(url.pathname)
        ? Response.json(
            {
              error: { type: "invalid_request_error", code: "invalid_request", message: "Unsupported query parameter" },
            },
            { status: 400 }
          )
        : undefined,
  });
  try {
    const single = {
      ...front.family,
      fixture: { ...peer.fixture, storedInstances: [peer.fixture.cast.instances.first] },
    };
    for (const id of ["RS-6", "RS-22c"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time
      const result = await collapsedFamilyCase(byId(id), { families: { resources: single } });
      assert.equal(result.outcome, "pass", `${id}: ${JSON.stringify(result)}`);
    }
  } finally {
    await front.close();
    await peer.close();
  }
});

test("a bare 404 fails the time and instance exclusion probes with issued grants", async () => {
  const peer = await startResourceStandIn();
  const { cast } = peer.fixture;
  const invalid = new Set(cast.time.constrained.flatMap((entry) => entry.invalid.map(({ id }) => id)));
  const front = await through(peer, {
    request: (url) => {
      const id = url.pathname.split("/").at(-1) ?? "";
      return RECORD_PATH.test(url.pathname) &&
        (invalid.has(id) || url.searchParams.get("instance_id") === cast.instances.absent)
        ? new Response(null, { status: 404 })
        : undefined;
    },
  });
  try {
    for (const id of ["RS-22c", "RS-23a"]) {
      // biome-ignore lint/performance/noAwaitInLoops: exercise each negative oracle in sequence.
      const result = await collapsedFamilyCase(byId(id), { families: { resources: front.family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  } finally {
    await front.close();
    await peer.close();
  }
});

test("continuation without a structured changed-context refusal is not verified", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) =>
      url.searchParams.get("order") === "asc" && url.searchParams.has("cursor")
        ? new Response(null, { status: 400 })
        : undefined,
  });
  try {
    const outcome = await runLegacyFamilyCase(byId("RS-21a"), { families: { resources: front.family } });
    assert.equal(legacyOutcomeName(outcome.outcome), "not-verified", JSON.stringify(outcome));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("a missing-instance blob response without a structured error cannot verify refusal", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) =>
      url.pathname.includes("/blobs/") && !url.searchParams.has("instance_id")
        ? new Response(null, { status: 400 })
        : undefined,
  });
  try {
    const outcome = await runLegacyFamilyCase(byId("RS-23e"), { families: { resources: front.family } });
    assert.equal(legacyOutcomeName(outcome.outcome), "not-verified", JSON.stringify(outcome));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("an unstructured session expansion 400 fails the required refusal body", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) =>
      url.searchParams.has("changes_since") && url.searchParams.has("expand[]")
        ? new Response(null, { status: 400 })
        : undefined,
  });
  try {
    const outcome = await collapsedFamilyCase(byId("RS-21b"), { families: { resources: front.family } });
    assert.equal(outcome.outcome, "fail", JSON.stringify(outcome));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("a bare resumed sync 200 contradicts the change session contract after a valid opening", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) => {
      const since = url.searchParams.get("changes_since");
      return since && since !== "beginning" ? new Response(null, { status: 200 }) : undefined;
    },
  });
  try {
    const candidate = RESOURCE_CASES.find(({ caseId }) =>
      caseId.endsWith("/session-returns-only-changes-in-the-projection")
    );
    assert.ok(candidate);
    const outcomes = await runLegacyFamilyAssertions(candidate, { families: { resources: front.family } });
    assert.equal(outcomes.find(({ caseId }) => caseId.endsWith("@RS-7b"))?.outcome, "fail", JSON.stringify(outcomes));
  } finally {
    await front.close();
    await peer.close();
  }
});

const CURSOR_MEMBER = /"(?<name>next_changes_since|next_cursor)":"[^"]+"/gu;

/** The stand-in behind a front that replaces every continuation token with the one given. */
async function withTokens(
  token: string,
  judge: (family: Awaited<ReturnType<typeof through>>["family"]) => Promise<void>
) {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    reply: (body) => body.replace(CURSOR_MEMBER, `"$<name>":"${token}"`),
  });
  try {
    await judge(front.family);
  } finally {
    await front.close();
    await peer.close();
  }
}

test("an opaque continuation token that holds the digits 2026 by chance is not a disclosure", async () => {
  await withTokens("4c2026f1-9ab3-4e0d-8b7a-0d5e6f7a8b9c", async (family) => {
    const result = await collapsedFamilyCase(byId("RS-21b"), { families: { resources: family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });
});

test("a continuation token that carries a stored timestamp fails opacity, raw or encoded", async () => {
  for (const token of [
    "pos-2026-01-10T00:00:00Z",
    Buffer.from("2026-02-10T00:00:00Z").toString("base64url"),
    Buffer.from("2026-03-10T00:00:00Z").toString("hex"),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: one front at a time
    await withTokens(token, async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-21b"), { families: { resources: family } });
      const result = results.find(({ caseId }) => caseId.endsWith("@4.4-1"));
      assert.equal(result?.outcome, "fail", `${token}: ${JSON.stringify(result)}`);
    });
  }
});

test("a relative blob fetch_url is resolved against the response that carried it", async () => {
  assert.equal(
    resolveFetchUrl("/v1/blobs/b1?instance_id=i1", "http://rs.test/v1/streams/s/records/r?x=1"),
    "http://rs.test/v1/blobs/b1?instance_id=i1"
  );
  assert.equal(
    resolveFetchUrl("../../../blobs/b1?instance_id=i1", "http://rs.test/v1/streams/s/records/r"),
    "http://rs.test/v1/blobs/b1?instance_id=i1"
  );
  assert.equal(resolveFetchUrl("http://cdn.test/b1", "http://rs.test/v1/x"), "http://cdn.test/b1");
  for (const id of ["RS-23e", "RS-18a", "RS-1"]) {
    // biome-ignore lint/performance/noAwaitInLoops: a fresh store per case, one at a time
    const peer = await startResourceStandIn();
    const front = await through(peer, {
      reply: (body) => body.replace(/"fetch_url":"https?:\/\/[^/"]+(?<path>[^"]*)"/gu, '"fetch_url":"$<path>"'),
    });
    try {
      const result = await collapsedFamilyCase(byId(id), { families: { resources: front.family } });
      assert.equal(result.outcome, "pass", `${id}: ${JSON.stringify(result)}`);
    } finally {
      await front.close();
      await peer.close();
    }
  }
});

test("RS-13 lists owner records and reuses their owner-scoped handles in the detail read", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    url: (url) => {
      const request = new URL(url);
      const ownerHandle = request.searchParams.get("instance_id");
      if (ownerHandle?.startsWith("owner-")) {
        request.searchParams.set("instance_id", ownerHandle.slice("owner-".length));
      }
      return request;
    },
    reply: (body) => body.replace(/"instance_id":"(?<handle>[^"]+)"/gu, '"instance_id":"owner-$<handle>"'),
  });
  try {
    const result = await runLegacyFamilyCase(byId("RS-13"), { families: { resources: front.family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

// ---- A refusal or an empty body is not an observation of the surface a privacy case judges.

const LIST_PATH = /\/streams\/[^/]+\/records$/u;
const unavailable = () => Response.json({ error: "unavailable" }, { status: 503 });

test("RS-12b does not pass when the record list was never served", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, { request: (url) => (LIST_PATH.test(url.pathname) ? unavailable() : undefined) });
  try {
    const result = await runLegacyFamilyCase(byId("RS-12b"), { families: { resources: front.family } });
    assert.notEqual(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("RS-12b does not pass on an empty record list", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) => (LIST_PATH.test(url.pathname) ? Response.json({ object: "list", data: [] }) : undefined),
  });
  try {
    const result = await runLegacyFamilyCase(byId("RS-12b"), { families: { resources: front.family } });
    assert.notEqual(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("8.3-2b does not pass when the present record read is an empty 200", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) => {
      const isRecordRead = RECORD_PATH.test(url.pathname);
      const isAbsent = url.pathname.endsWith(`/${peer.fixture.cast.records.absent}`);
      return isRecordRead ? Response.json({}, { status: isAbsent ? 404 : 200 }) : undefined;
    },
  });
  try {
    const result = await runLegacyFamilyCase(byId("8.3-2b"), { families: { resources: front.family } });
    assert.notEqual(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("8.L2368a uses the server's same-grant blob size with no bytes in fixture metadata", async () => {
  const peer = await startResourceStandIn();
  try {
    const family = {
      ...peer,
      fixture: { ...peer.fixture, blobs: peer.fixture.blobs.map(({ bytes: _bytes, ...rest }) => rest) },
    };
    const result = await collapsedFamilyCase(byId("8.L2368a"), { families: { resources: family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await peer.close();
  }
});

const SAME_GRANT_RECORD = /same-grant record/u;

async function withRecordReply(
  rewrite: (record: Record<string, unknown>) => Record<string, unknown>,
  judge: (family: Awaited<ReturnType<typeof through>>["family"]) => Promise<void>
) {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    reply: (body) => {
      try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        return parsed.object === "record" && parsed.id === DEFAULT_NAMES.records.blobbed
          ? JSON.stringify(rewrite(parsed))
          : body;
      } catch {
        return body;
      }
    },
  });
  try {
    await judge(front.family);
  } finally {
    await front.close();
    await peer.close();
  }
}

test("8.L2368a cannot use a reported blob size from a different instance", async () => {
  await withRecordReply(
    (record) => ({ ...record, instance_id: "unrelated-instance" }),
    async (family) => {
      const result = await runLegacyFamilyCase(byId("8.L2368a"), { families: { resources: family } });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
      assert.match(JSON.stringify(result), SAME_GRANT_RECORD);
    }
  );
});

test("8.L2368a does not require a length the server never stated", async () => {
  await withRecordReply(
    (record) => {
      const data = record.data as Record<string, unknown>;
      const { size_bytes: _size, ...ref } = data.blob_ref as Record<string, unknown>;
      return { ...record, data: { ...data, blob_ref: ref } };
    },
    async (family) => {
      const result = await runLegacyFamilyCase(byId("8.L2368a"), { families: { resources: family } });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
    }
  );
});

test("8.L2368a fails a direct reply whose length differs from the size the server stated", async () => {
  await withRecordReply(
    (record) => {
      const data = record.data as Record<string, unknown>;
      const ref = data.blob_ref as Record<string, unknown>;
      return { ...record, data: { ...data, blob_ref: { ...ref, size_bytes: Number(ref.size_bytes) + 1 } } };
    },
    async (family) => {
      const result = await collapsedFamilyCase(byId("8.L2368a"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

// ---- RS-1: a blob URL that answers 200 must serve the known bytes.

const BLOB_TEXT = "PDPP resource blob\n";
const BYTES_WITNESS = /bytes/u;
const OWNER_WITNESS = /Owner token/u;

for (const served of ["wrong bytes\n", ""]) {
  test(`RS-1 fails a blob URL that returns 200 with ${served === "" ? "no" : "different"} bytes`, async () => {
    const peer = await startResourceStandIn();
    const front = await through(peer, { reply: (body) => (body === BLOB_TEXT ? served : body) });
    try {
      const result = await collapsedFamilyCase(byId("RS-1"), { families: { resources: front.family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    } finally {
      await front.close();
      await peer.close();
    }
  });
}

test("RS-1 is not verified when the fixture holds no known bytes to compare, and names that witness", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {});
  try {
    const blind = {
      ...front.family,
      fixture: { ...peer.fixture, blobs: peer.fixture.blobs.map(({ bytes: _bytes, ...rest }) => rest) },
    };
    const result = await collapsedFamilyCase(byId("RS-1"), { families: { resources: blind } });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
    assert.match(JSON.stringify(result), BYTES_WITNESS);
  } finally {
    await front.close();
    await peer.close();
  }
});

test("RS-1 keeps a recorded failure when the blob read has no declared bytes to compare", async () => {
  const peer = await startResourceStandIn();
  const metadata = new RegExp(`/streams/${peer.fixture.cast.streams.primary}$`, "u");
  const front = await through(peer, {
    request: (url) => (metadata.test(url.pathname) ? Response.json({}, { status: 404 }) : undefined),
  });
  try {
    const blind = {
      ...front.family,
      fixture: { ...peer.fixture, blobs: peer.fixture.blobs.map(({ bytes: _bytes, ...rest }) => rest) },
    };
    const result = await collapsedFamilyCase(byId("RS-1"), { families: { resources: blind } });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("RS-1 fetches the blob of the seeded record, not the first row that carries a blob_ref", async () => {
  const peer = await startResourceStandIn();
  const { blobbed } = peer.fixture.cast.records;
  const front = await through(peer, {
    reply: (body) => {
      const parsed: unknown = URL.canParse(body) ? undefined : JSON.parse(body.startsWith("{") ? body : "{}");
      const list = parsed as { data?: { id?: string }[] };
      const seeded = Array.isArray(list.data) ? list.data.find((row) => row.id === blobbed) : undefined;
      if (!(list.data && seeded)) {
        return body;
      }
      const blobId = peer.fixture.blobs[0]?.id ?? "";
      const decoy = JSON.parse(JSON.stringify(seeded).replaceAll(blobId, "decoy-blob"));
      decoy.id = "decoy-record";
      decoy.data.id = "decoy-record";
      return JSON.stringify({ ...list, data: [decoy, ...list.data] });
    },
  });
  try {
    const result = await collapsedFamilyCase(byId("RS-1"), { families: { resources: front.family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

// ---- 8.3-2b: non-disclosure is judged without demanding the optional selector, and on the protected property.

test("8.3-2b is judged on a target that rejects a supplied instance_id selector", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) =>
      RECORD_PATH.test(url.pathname) && url.searchParams.has("instance_id")
        ? Response.json({ error: { code: "invalid_request" } }, { status: 400 })
        : undefined,
  });
  try {
    const result = await runLegacyFamilyCase(byId("8.3-2b"), { families: { resources: front.family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

// ---- RS-1: a failure observed before the owner token is checked must still be reported.

test("RS-1 keeps a recorded failure when the adapter has no owner token", async () => {
  const peer = await startResourceStandIn();
  const metadata = new RegExp(`/streams/${peer.fixture.cast.streams.primary}$`, "u");
  const front = await through(peer, {
    request: (url) => (metadata.test(url.pathname) ? Response.json({}, { status: 404 }) : undefined),
  });
  try {
    const { ownerToken: _ownerToken, ...withoutOwner } = front.family;
    const result = await collapsedFamilyCase(byId("RS-1"), { families: { resources: withoutOwner } });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("8.3-2b does not fail ordinary field text that mentions subject_id", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    reply: (body) => body.replace(TITLE_MEMBER, '"title":"how subject_id is described in prose"'),
  });
  try {
    const result = await runLegacyFamilyCase(byId("8.3-2b"), { families: { resources: front.family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("RS-1 is not verified, naming the owner token, when nothing failed and the adapter has no owner token", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {});
  try {
    const { ownerToken: _ownerToken, ...withoutOwner } = front.family;
    const result = await collapsedFamilyCase(byId("RS-1"), { families: { resources: withoutOwner } });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
    assert.match(JSON.stringify(result), OWNER_WITNESS);
  } finally {
    await front.close();
    await peer.close();
  }
});

// ---- RS-23a: every served record and tombstone carries the grant's handle, not just some handle.

type Rewrite = (row: Record<string, unknown>) => Record<string, unknown>;

/** The stand-in behind a front that rewrites each JSON list row it serves. */
async function withRows(
  rewrite: Rewrite,
  judge: (family: Awaited<ReturnType<typeof through>>["family"]) => Promise<void>
) {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    reply: (body) => {
      try {
        const parsed = JSON.parse(body) as { data?: unknown };
        return Array.isArray(parsed.data)
          ? JSON.stringify({ ...parsed, data: parsed.data.map((row) => rewrite(row as Record<string, unknown>)) })
          : body;
      } catch {
        return body;
      }
    },
  });
  try {
    await judge(front.family);
  } finally {
    await front.close();
    await peer.close();
  }
}

test("RS-23a fails a record served with a handle the grant does not list", async () => {
  await withRows(
    (row) => (row.deleted === true ? row : { ...row, instance_id: "someone-elses-handle" }),
    async (family) => {
      const result = await collapsedFamilyCase(byId("RS-23a"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("RS-23a fails a record served under the other listed instance's handle", async () => {
  const { first, second } = DEFAULT_NAMES.instances;
  await withRows(
    (row) => (row.deleted === true ? row : { ...row, instance_id: row.instance_id === first ? second : first }),
    async (family) => {
      const result = await collapsedFamilyCase(byId("RS-23a"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("RS-23a fails a tombstone served with another handle, and a tombstone with none", async () => {
  for (const handle of ["someone-elses-handle", undefined]) {
    // biome-ignore lint/performance/noAwaitInLoops: one front at a time
    await withRows(
      (row) => {
        if (row.deleted !== true) {
          return row;
        }
        const { instance_id: _handle, ...rest } = row;
        return handle === undefined ? rest : { ...rest, instance_id: handle };
      },
      async (family) => {
        const result = await collapsedFamilyCase(byId("RS-23a"), { families: { resources: family } });
        assert.equal(result.outcome, "fail", `${String(handle)}: ${JSON.stringify(result)}`);
      }
    );
  }
});

// ---- RS-20c beside RS-20d: the client's tombstone and the owner's are judged apart.

const outcomes = async (family: { readonly resources: ResourcesFamily }) => {
  const results = await runLegacyFamilyAssertions(byId("RS-20d"), { families: family });
  return Object.fromEntries(results.map((result) => [result.caseId.split("@")[1], result.outcome]));
};

test("the owner-tombstone case judges a clean store's client tombstone and owner tombstone as passes", async () => {
  const peer = await startResourceStandIn();
  try {
    assert.deepEqual(await outcomes({ resources: peer }), { "RS-20d": "pass", "RS-20c": "pass" });
  } finally {
    await peer.close();
  }
});

test("a client tombstone that carries an owner-only member fails RS-20c and leaves RS-20d standing", async () => {
  await withRows(
    (row) => (row.deleted === true && !("removal" in row) ? { ...row, removal: "deleted" } : row),
    async (family) => {
      assert.deepEqual(await outcomes({ resources: family }), { "RS-20d": "pass", "RS-20c": "fail" });
    }
  );
});

test("an owner tombstone without its reason fails RS-20d and leaves the client's RS-20c standing", async () => {
  await withRows(
    (row) => {
      const { removal: _removal, ...rest } = row;
      return row.deleted === true ? rest : row;
    },
    async (family) => {
      assert.deepEqual(await outcomes({ resources: family }), { "RS-20d": "fail", "RS-20c": "pass" });
    }
  );
});

// ---- RS-21a: one binding dimension at a time, beside a control that the same context continues.

const rejectsEveryContinuation = (url: URL) =>
  url.searchParams.has("cursor") || (url.searchParams.get("changes_since") ?? "beginning") !== "beginning"
    ? Response.json(
        { error: { type: "invalid_request_error", code: "invalid_cursor", message: "no" } },
        { status: 400 }
      )
    : undefined;

test("RS-21a needs a working continuation to judge context mismatch", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, { request: (url) => rejectsEveryContinuation(url) });
  try {
    const result = await collapsedFamilyCase(byId("RS-21a"), { families: { resources: front.family } });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

for (const dimension of ["fields"]) {
  test(`RS-21a fails a server that does not bind a page cursor to its ${dimension}`, async () => {
    const peer = await startResourceStandIn();
    const front = await through(peer, {
      url: (url) => {
        const edited = new URL(url);
        if (edited.searchParams.has("cursor")) {
          edited.searchParams.delete(dimension);
        }
        return edited;
      },
    });
    try {
      const result = await collapsedFamilyCase(byId("RS-21a"), { families: { resources: front.family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    } finally {
      await front.close();
      await peer.close();
    }
  });
}

// ---- The blob cases judge each record on the observation that decides it, not on one verdict for all of them.

async function perRecordResults(caseId: string, fault?: ResourceFault) {
  const testCase = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const results = await runLegacyFamilyAssertions(testCase, { families: { resources: peer } });
    return new Map(results.map((result) => [result.caseId, result]));
  } finally {
    await peer.close();
  }
}

const BLOB_INSTANCE = "RS-23e/blob-fetch-requires-instance-id";
const BLOB_READABLE = "RS-18a/blob-served-only-through-a-readable-reference";

test("both blob cases pass every record they decide on the clean stand-in", async () => {
  for (const caseId of [BLOB_INSTANCE, BLOB_READABLE]) {
    for (const [id, result] of await perRecordResults(caseId)) {
      assert.equal(result.outcome, "pass", `${id}: ${JSON.stringify(result)}`);
    }
  }
});

test("the instance-selector fault fails the records its bare blob refusal decides, and only those", async () => {
  const results = await perRecordResults(BLOB_INSTANCE, "RS-23e");
  const failing = [...results].filter(([, result]) => result.outcome === "fail").map(([id]) => id);
  assert.deepEqual(
    failing.sort((a, b) => a.localeCompare(b)),
    [`${BLOB_INSTANCE}@8.15-1`, `${BLOB_INSTANCE}@8.15-2`, `${BLOB_INSTANCE}@RS-23e`]
  );
});

test("the readable-reference fault fails each blob record that a served refusal violates", async () => {
  const results = await perRecordResults(BLOB_READABLE, "RS-18a");
  const failing = [...results].filter(([, result]) => result.outcome === "fail").map(([id]) => id);
  assert.deepEqual(
    failing.sort((a, b) => a.localeCompare(b)),
    [
      `${BLOB_READABLE}@8.15-4`,
      `${BLOB_READABLE}@8.L2358a`,
      `${BLOB_READABLE}@8.L2360a`,
      `${BLOB_READABLE}@8.L2364a`,
      `${BLOB_READABLE}@8.L2364b`,
      `${BLOB_READABLE}@8.L2428a`,
      `${BLOB_READABLE}@RS-18a`,
      `${BLOB_READABLE}@RS-18b`,
    ]
  );
});

test("a fault in one blob exchange leaves the other blob case's records passing", async () => {
  for (const [id, result] of await perRecordResults(BLOB_INSTANCE, "RS-18a")) {
    assert.equal(result.outcome, "pass", `${id}: ${JSON.stringify(result)}`);
  }
});

// Core 2400-2403: the status is authoritative and a malformed or status-incompatible error type or code is opaque, so
// RS-1 (209a07a8ba) judges the client DELETE by its settled 4xx status. The type and code pair is judged by RS-6 and
// 8.L2429a on the error-table probes.
test("a client DELETE refused with an error whose type and code do not fit the status still passes RS-1 on the status", async () => {
  await behind(
    (peer) => ({
      edit: ({ method, headers }, answer) =>
        method === "DELETE" && headers.authorization !== `Bearer ${peer.ownerToken}`
          ? json(
              { ...answer, status: 400 },
              {
                error: {
                  code: "not_found",
                  type: "permission_error",
                  message: "Refused",
                  request_id: "probe",
                },
              }
            )
          : answer,
    }),
    async (family) => {
      const result = await runLegacyFamilyCase(byId("RS-1"), { families: { resources: family } });
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("a client DELETE that succeeds fails RS-1", async () => {
  await behind(
    (peer) => ({
      edit: ({ method, headers }, answer) =>
        method === "DELETE" && headers.authorization !== `Bearer ${peer.ownerToken}`
          ? { ...answer, status: 204, body: "" }
          : answer,
    }),
    async (family) => {
      const result = await runLegacyFamilyCase(byId("RS-1"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
      assert.ok(result.detail.includes("client DELETE"), result.detail);
    }
  );
});

// Core 2429 types not_found, but RS-2a's sentence (Core 2580) is about enforcing the grant: a refusal that names the right
// status and code enforces it. The type is judged by RS-6 and 8.L2429a on the error-table probes.
test("a grant-excluded record needs a structured not_found status and code, not a type", async () => {
  await behind(
    (peer) => ({
      edit: ({ url }, answer) =>
        answer.status === 404 && url.pathname.endsWith(`/records/${peer.fixture.cast.records.deletable}`)
          ? json(answer, {
              error: { code: "not_found", type: "permission_error", message: "Not found", request_id: "probe" },
            })
          : answer,
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-2a"), { families: { resources: family } });
      assert.deepEqual(failingRecords(results), [], JSON.stringify(results));
    }
  );
});

test("an owner read rejects a wrongly typed unknown-field error after the title control succeeds", async () => {
  await behind(
    {
      edit: ({ url }, answer) =>
        answer.status === 400 && url.searchParams.get("fields")?.startsWith("title,")
          ? json(answer, {
              error: { code: "unknown_field", type: "permission_error", message: "Unknown", request_id: "probe" },
            })
          : answer,
    },
    async (family) => {
      const candidate = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/owner-current-field-error"));
      assert.ok(candidate);
      const result = await runLegacyFamilyCase(candidate, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("RS-2b accepts a projected field frozen by the issued grant's required floor", async () => {
  await behind({}, async (family) => {
    const resources = {
      ...family,
      grant: (selection: Parameters<typeof family.grant>[0]) =>
        family.grant(
          selection.map((row) => ({
            ...row,
            fields: [...new Set([...row.fields, "created_at"])],
          }))
        ),
    };
    const results = await runLegacyFamilyAssertions(byId("RS-2b"), { families: { resources } });
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-2b"))?.outcome, "pass");
  });
});

// Core Errors: every 4xx with a body "returns a structured error" of { type, code, message, param?, request_id }.
test("the bundled stand-in refuses a client DELETE with a complete structured error", async () => {
  await behind({}, async (family) => {
    const result = await runLegacyFamilyCase(byId("RS-1"), { families: { resources: family } });
    assert.equal(result.outcome, "pass");
  });
});

test("a client DELETE refusal passes RS-1 without body request_id, because Core makes the Request-Id header the identifier (2500)", async () => {
  await behind(
    {
      edit: ({ method }, answer) => {
        if (method !== "DELETE" || answer.status !== 403) {
          return answer;
        }
        const { request_id: _omitted, ...error } = parseAnswer(answer).error as Record<string, unknown>;
        return json(answer, { error });
      },
    },
    async (family) => {
      const result = await runLegacyFamilyCase(byId("RS-1"), { families: { resources: family } });
      assert.equal(result.outcome, "pass");
    }
  );
});

test("a client DELETE refusal with a wrong error code still passes RS-1, because the status decides (Core 2400-2403)", async () => {
  await behind(
    {
      edit: ({ method }, answer) => {
        if (method !== "DELETE" || answer.status !== 403) {
          return answer;
        }
        const { code: _code, ...error } = parseAnswer(answer).error as Record<string, unknown>;
        return json(answer, { error: { ...error, code: "invalid_request" } });
      },
    },
    async (family) => {
      const result = await runLegacyFamilyCase(byId("RS-1"), { families: { resources: family } });
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("the Core-only case decides from the published metadata, and withholds the pass when it disagrees with the declaration", async () => {
  const testCase = RESOURCE_CASES.find(({ caseId }) => caseId.includes(PREMISE_ONLY));
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  const open = peer.openExtensionDeployment;
  assert.ok(open);
  const fronts: { close: () => Promise<void> }[] = [];
  const asMetadata = (answer: { body: string; status: number }) => answer.status === 200;
  /** The resource metadata (and optionally the authorization server's) as the product answers it, edited. */
  const publishing = (edits: {
    readonly status?: number;
    readonly resource?: (body: Record<string, unknown>) => Record<string, unknown>;
    readonly authorizationServer?: (body: Record<string, unknown>) => Record<string, unknown>;
  }): ResourcesFamily => ({
    ...peer,
    openExtensionDeployment: async (configuration) => {
      const opened = await open(configuration);
      const asFront = await startEditProxy(peer.authorizationServerInventory?.[0] ?? "", {
        edit: (exchange, answer) =>
          exchange.url.pathname.includes("oauth-authorization-server") &&
          asMetadata(answer) &&
          edits.authorizationServer
            ? json(answer, edits.authorizationServer(parseAnswer(answer)))
            : answer,
      });
      const front = await startEditProxy(opened.family.queryBase, {
        ...(edits.status !== undefined && {
          answer: ({ url }) =>
            url.pathname.includes("oauth-protected-resource")
              ? {
                  status: edits.status as number,
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ error: "unavailable" }),
                }
              : undefined,
        }),
        edit: (exchange, answer) => {
          if (!exchange.url.pathname.includes("oauth-protected-resource") || answer.status !== 200) {
            return answer;
          }
          const body = parseAnswer(answer);
          return json(answer, { ...(edits.resource?.(body) ?? body), authorization_servers: [asFront.origin] });
        },
      });
      fronts.push(asFront, front);
      return { ...opened, family: { ...opened.family, queryBase: `${front.origin}/v1`, resource: front.origin } };
    },
  });
  const run = async (family: ResourcesFamily) => collapsedFamilyCase(testCase, { families: { resources: family } });
  try {
    // Core 2034: a missing or throttled metadata document.
    assert.equal((await run(publishing({ status: 404 }))).outcome, "fail");
    assert.equal((await run(publishing({ status: 503 }))).outcome, "inconclusive");
    // A 200 document that does not name this resource breaks the same MUST.
    assert.equal(
      (await run(publishing({ resource: (body) => ({ ...body, resource: "https://elsewhere.example" }) }))).outcome,
      "fail"
    );
    // Both published documents show no extension, and the declaration says Core-only.
    const clean = await run(peer);
    assert.equal(clean.outcome, "pass", JSON.stringify(clean));
    // A `capabilities` member in a deployment that publishes no extension is the Core 2056 breach.
    const empty = await run(publishing({ resource: (body) => ({ ...body, capabilities: {} }) }));
    assert.equal(empty.outcome, "fail", JSON.stringify(empty));
    // A deployment that implements an extension but omits `capabilities` differs from the Core-only declaration.
    for (const edits of [
      {
        authorizationServer: (body: Record<string, unknown>) => ({
          ...body,
          pdpp_processing_permissions_supported: ["https://pdpp.dev/processing/ai_training"],
        }),
      },
      {
        authorizationServer: (body: Record<string, unknown>) => ({
          ...body,
          authorization_details_types_supported: [
            ...((body.authorization_details_types_supported as string[] | undefined) ?? []),
            "https://example.test/profile/search",
          ],
        }),
      },
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one front at a time
      const mismatch = await run(publishing(edits));
      assert.equal(mismatch.outcome, "not-run", JSON.stringify(mismatch));
      assert.equal(mismatch.reason.code, "fixture:installed-profile-mismatch", JSON.stringify(mismatch));
      assert.ok(mismatch.reason.text.includes("[]"), mismatch.reason.text);
    }
    // A `capabilities` member on a deployment whose inventory independently shows no extension is the Core 2056 breach
    // whatever it lists (d92e2b4e3c): the field under test does not redefine the declared configuration.
    const listed = await run(
      publishing({
        resource: (body) => ({ ...body, capabilities: { "https://example.test/profile/search": true } }),
      })
    );
    assert.equal(listed.outcome, "fail", JSON.stringify(listed));
    assert.ok(listed.detail.includes("Core 2056"), listed.detail);
    // An authorization server that publishes no metadata leaves the installed set underivable.
    const unreadable = await run(publishing({ authorizationServer: () => ({}) }));
    assert.equal(unreadable.outcome, "not-run", JSON.stringify(unreadable));
    assert.equal(unreadable.reason.code, "fixture:installed-profile-not-derivable");
  } finally {
    await Promise.all(fronts.map((front) => front.close()));
    await peer.close();
  }
});

test("S12-extensions-2 is a measured pass where no extension profile exists to provision, and never Not applicable", async () => {
  const probe = RESOURCE_CASES.find((item) => item.requirements.some(({ id }) => id === "S12-extensions-2"));
  assert.ok(probe);
  const peer = await startResourceStandIn();
  const open = peer.openExtensionDeployment;
  assert.ok(open);
  const decide = async (family: ResourcesFamily) => {
    const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
    return result;
  };
  const coreOnly: ResourcesFamily = {
    ...peer,
    openExtensionDeployment: async (configuration) => {
      if (configuration === "registered-evidence") {
        throw stop.control("openExtensionDeployment.registered-evidence", "No extension profile can be provisioned.");
      }
      return open(configuration);
    },
  };
  try {
    const result = await decide(coreOnly);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
    assert.match(JSON.stringify(result), /declare no optional capability/u);
  } finally {
    await peer.close();
  }
});

test("S12-extensions-1 is Not applicable where no extension profile exists to provision, and keeps its duty otherwise", async () => {
  const probe = RESOURCE_CASES.find((item) => item.requirements.some(({ id }) => id === "S12-extensions-1"));
  assert.ok(probe);
  const peer = await startResourceStandIn();
  const open = peer.openExtensionDeployment;
  assert.ok(open);
  const decide = async (family: ResourcesFamily) => {
    const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
    return result;
  };
  // The one configuration the Vana kit opens: Core-only. The registered one stops with a named control.
  const coreOnly = (installed: readonly string[]): ResourcesFamily => ({
    ...peer,
    openExtensionDeployment: async (configuration) => {
      if (configuration === "registered-evidence") {
        throw stop.control("openExtensionDeployment.registered-evidence", "No extension profile can be provisioned.");
      }
      return { ...(await open(configuration)), installedProfiles: installed };
    },
  });
  try {
    const absent = await decide(coreOnly([]));
    assert.equal(absent?.outcome, "not-applicable", JSON.stringify(absent));
    assert.match(JSON.stringify(absent), /no extension profile is implemented \(measured\)/u);
    // An operator inventory that names an installed profile is no absence: the duty stays, and the missing control is named.
    const installed = await decide(coreOnly(["registered-evidence"]));
    assert.equal(installed?.outcome, "not-verified", JSON.stringify(installed));
  } finally {
    await peer.close();
  }
});
