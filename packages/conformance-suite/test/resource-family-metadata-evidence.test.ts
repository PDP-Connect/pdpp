// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { object, rows } from "../src/tests/resource-family-kit.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("matching omission alone does not exercise a present frozen sort field", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-15a/"));
  assert.ok(probe);
  await behind(
    (peer) => ({
      edit: ({ url }, answer) => {
        if (!url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) || answer.status !== 200) {
          return answer;
        }
        const { sort_field: _omitted, ...body } = parsed(answer);
        return json(answer, body);
      },
    }),
    async (family) => {
      const resources = {
        ...family,
        grant: async (selection: Parameters<typeof family.grant>[0]) => {
          const grant = await family.grant(selection);
          const raw = object(grant.issuedGrant);
          return {
            ...grant,
            issuedGrant: {
              ...raw,
              streams: rows(raw.streams).map((entry) => {
                const { sort_field: _omitted, ...stream } = object(entry);
                return stream;
              }),
            },
          };
        },
      };
      const results = await runLegacyFamilyAssertions(probe, { families: { resources } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2110b"))?.outcome, "not-verified");
    }
  );
});

test("the advertised Core query base may be a root-relative path", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
  assert.ok(probe);
  await behind(
    {
      edit: ({ url }, answer) =>
        url.pathname === "/.well-known/oauth-protected-resource"
          ? json(answer, { ...parsed(answer), pdpp_core_query_base: "/v1/" })
          : answer,
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2044a"))?.outcome, "pass");
    }
  );
});

test("a published issuer is verified independently of the missing Core query base", async () => {
  const peer = await startResourceStandIn();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/.well-known/oauth-protected-resource") {
      return Promise.resolve(
        request.headers.has("PDPP-Version")
          ? Response.json({ error: { code: "unsupported_version", type: "invalid_request_error" } }, { status: 400 })
          : Response.json({ authorization_servers: ["https://issuer.example"] })
      );
    }
    return nativeFetch(input, init);
  };
  try {
    const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
    assert.ok(probe);
    const resources = { ...peer, authorizationServerInventory: ["https://issuer.example"] };
    const result = await runLegacyFamilyAssertions(probe, { families: { resources } });
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2054a"))?.outcome, "pass");
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2044a"))?.outcome, "fail");
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});

test("protected metadata can publish a root-relative Core query base", async (t) => {
  const peer = await startResourceStandIn();
  const nativeFetch = globalThis.fetch;
  const paths: string[] = [];
  const send: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    paths.push(path);
    return path === "/.well-known/oauth-protected-resource"
      ? Promise.resolve(
          Response.json({ authorization_servers: ["https://issuer.example"], pdpp_core_query_base: "/v1" })
        )
      : nativeFetch(input, init);
  };
  t.mock.method(globalThis, "fetch", send);
  try {
    const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
    assert.ok(probe);
    const result = await runLegacyFamilyAssertions(probe, { families: { resources: peer } });
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2044a"))?.outcome, "pass");
    assert.ok(paths.includes("/v1/streams"));
  } finally {
    await peer.close();
  }
});

// Core 2484: version rules "do not override ... the authentication requirements of this section: an inactive
// token still produces the required HTTP 401 response and Bearer challenge."
test("a version refusal in place of the 401 challenge fails the challenge records", async () => {
  const peer = await startResourceStandIn();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    if (request.url === peer.protectedUrl && request.headers.get("PDPP-Version") === "0.1") {
      return Promise.resolve(Response.json({ error: { code: "unsupported_version" } }, { status: 400 }));
    }
    return nativeFetch(input, init);
  };
  try {
    const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/protected-resource-metadata-and-challenge"));
    assert.ok(probe);
    const result = await runLegacyFamilyAssertions(probe, { families: { resources: peer } });
    const identity = result.find(({ caseId }) => caseId.endsWith("@8.L2038a"));
    assert.equal(identity?.outcome, "pass");
    for (const record of ["8.L2036a", "8.L2036b", "8.L2036c", "RS-16c"]) {
      const challenge = result.find(({ caseId }) => caseId.endsWith(`@${record}`));
      assert.equal(challenge?.outcome, "fail", record);
      assert.ok(String(challenge.detail).includes("Core version rules do not override the 401 challenge"));
    }
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});

test("the protected metadata record rejects present members with wrong values", async (t) => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/protected-resource-metadata-and-challenge"));
  assert.ok(probe);
  const family = await startResourceStandIn();
  t.after(() => family.close());
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (resource: Parameters<typeof nativeFetch>[0], init?: RequestInit) => {
    const response = await nativeFetch(resource, init);
    const request = new Request(resource, init);
    if (new URL(request.url).pathname !== "/.well-known/oauth-protected-resource") {
      return response;
    }
    return Response.json({ ...object(await response.json()), pdpp_self_export_supported: "true" });
  });
  const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-16a"))?.outcome, "fail");
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2036a"))?.outcome, "pass");
});

test("unobservable issuer enumerability does not turn omission into a violation", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
  assert.ok(probe);
  await behind(
    {
      edit: ({ url }, answer) => {
        if (url.pathname !== "/.well-known/oauth-protected-resource") {
          return answer;
        }
        const { authorization_servers: _omitted, ...document } = parsed(answer);
        return json(answer, document);
      },
    },
    async (family) => {
      const { authorizationServerInventory: _unknown, ...resources } = family;
      const results = await runLegacyFamilyAssertions(probe, { families: { resources } });
      const issuer = results.find(({ caseId }) => caseId.endsWith("@8.L2054a"));
      assert.equal(issuer?.outcome, "not-verified");
      assert.ok(issuer.missingInput.includes("enumerable"));
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2044a"))?.outcome, "pass");
    }
  );
});

test("an authorization refusal alone cannot contradict advertised owner self-export", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("8.L2045a/"));
  assert.ok(probe);
  await behind(
    (peer) => ({
      edit: ({ url, headers }, answer) =>
        url.pathname.endsWith("/records") && headers.authorization === `Bearer ${peer.ownerToken}`
          ? { ...answer, status: 403 }
          : answer,
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2046a"))?.outcome, "not-verified");
    }
  );
});

test("a required metadata document answered with malformed JSON is a failed metadata duty", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) =>
    caseId.endsWith("/metadata-token-kinds-and-self-export-match-reads")
  );
  assert.ok(probe);
  await behind(
    {
      edit: ({ url }, answer) =>
        url.pathname === "/.well-known/oauth-protected-resource" ? { ...answer, body: "not a document" } : answer,
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2045a"))?.outcome, "fail");
    }
  );
});

test("owner metadata must retain the independently declared required fields", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-14/"));
  assert.ok(probe);
  await behind(
    (peer) => ({
      edit: ({ url }, answer) => {
        if (!url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) || answer.status !== 200) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, { ...body, schema: { ...object(body.schema), required: [] } });
      },
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2109a"))?.outcome, "fail");
    }
  );
});

test("client metadata must not advertise freshness for another instance", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-15a/"));
  assert.ok(probe);
  await behind(
    (peer) => ({
      edit: ({ url }, answer) =>
        url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) && answer.status === 200
          ? json(answer, {
              ...parsed(answer),
              freshness: [{ instance_id: peer.fixture.cast.instances.second, last_success_at: null }],
            })
          : answer,
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2110f"))?.outcome, "fail");
    }
  );
});

test("the unknown-query verdict names its actual tested examples", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-10/"));
  assert.ok(probe);
  await behind({}, async (family) => {
    const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
    const result = results.find(({ caseId }) => caseId.endsWith("@8.L2230b"));
    assert.equal(result?.outcome, "pass");
    assert.equal(result.testedOn?.flatMap(({ exchanges }) => exchanges).length, 8);
  });
});

test("an unavailable alternate-contract probe leaves cross-contract token binding undecided", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-11a/"));
  assert.ok(probe);
  await behind(
    {
      // The aliases still receive real version refusals. A 503 for the remaining identifier is not a refusal.
      answer: ({ headers }) =>
        headers["pdpp-version"] === "0.2"
          ? { status: 503, headers: { "content-type": "text/plain" }, body: "unavailable" }
          : undefined,
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      const result = results.find(({ caseId }) => caseId.endsWith("@8.17-18"));
      assert.equal(result?.outcome, "not-verified");
      assert.ok(result.missingInput.includes("second supported"));
    }
  );
});

test("a genuinely selected second contract cannot replay a Core 0.1 cursor or checkpoint", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-11a/"));
  assert.ok(probe);
  let wrongContractReplays = 0;
  await behind(
    {
      forward: (exchange) => {
        if (exchange.headers["pdpp-version"] !== "0.1.0") {
          return exchange;
        }
        wrongContractReplays += Number(
          exchange.url.searchParams.has("cursor") || exchange.url.searchParams.has("changes_since")
        );
        return { ...exchange, headers: { ...exchange.headers, "pdpp-version": "0.1" } };
      },
      edit: (exchange, answer) =>
        exchange.headers["pdpp-version"] === "0.1.0"
          ? { ...answer, headers: { ...answer.headers, "pdpp-version": "0.1.0" } }
          : answer,
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.17-18"))?.outcome, "fail");
      assert.equal(wrongContractReplays, 2);
    }
  );
});

test("an advertised query base outside the configured origin needs an approved probe destination", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
  assert.ok(probe);
  await behind(
    {
      edit: ({ url }, answer) =>
        url.pathname === "/.well-known/oauth-protected-resource"
          ? json(answer, { ...parsed(answer), pdpp_core_query_base: "https://query.example.invalid/core" })
          : answer,
    },
    async (family) => {
      const resources = {
        ...family,
        grant: () => assert.fail("The harness must not prepare a bearer for an unconfigured query origin"),
      };
      const results = await runLegacyFamilyAssertions(probe, { families: { resources } });
      const base = results.find(({ caseId }) => caseId.endsWith("@8.L2044a"));
      assert.equal(base?.outcome, "not-verified", JSON.stringify(base));
      assert.ok(base.missingInput?.includes("origin"));
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-16a"))?.outcome, "not-verified");
    }
  );
});

test("client metadata reflects the field set actually frozen into the grant", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-15a/"));
  assert.ok(probe);
  await behind({}, async (family) => {
    const resources = {
      ...family,
      grant: (selection: Parameters<typeof family.grant>[0]) =>
        family.grant(selection.map((row) => ({ ...row, fields: [...new Set([...row.fields, "body"])] }))),
    };
    const results = await runLegacyFamilyAssertions(probe, { families: { resources } });
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2110a"))?.outcome, "pass");
  });
});

test("client metadata may carry the grant's frozen facts and navigation members, and nothing that widens the grant", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-15a/"));
  assert.ok(probe);
  const withMembers = (extra: (peer: ResourcesFamily) => Record<string, unknown>) => (peer: ResourcesFamily) => ({
    edit: ({ url }: { url: URL }, answer: Parameters<typeof json>[0]) =>
      url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) && answer.status === 200
        ? json(answer, { ...parsed(answer), ...extra(peer) })
        : answer,
  });
  await behind(
    withMembers((peer) => ({
      instance_ids: [peer.fixture.cast.instances.first],
      links: { self: "/v1/streams/notes" },
      meta: { warnings: [] },
    })),
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2110a"))?.outcome, "pass");
    }
  );
  for (const extra of [{ primary_key: ["id"] }, { field_capabilities: {} }, { expand_capabilities: [] }]) {
    // biome-ignore lint/performance/noAwaitInLoops: one member at a time.
    await behind(withMembers(() => extra), async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2110a"))?.outcome, "fail", Object.keys(extra).join());
    });
  }
  await behind(withMembers(() => ({ meta: { fields: ["created_at"] } })), async (family) => {
    const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2110a"))?.outcome, "fail", "a withheld field named in meta");
  });
});

test("canonical 8.17-9 credits exact router evidence without changing outward RS-11a", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-11a/"));
  assert.ok(probe);
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const canonical = plan.cases.filter(({ requirement }) => requirement.id === "8.17-9");
  assert.deepEqual(canonical.map(({ caseId, legacy }) => ({ caseId, legacy })), [
    { caseId: `${probe.caseId}@8.17-9`, legacy: undefined },
  ]);
  const core = { version: "0.1", digest: "a".repeat(64), compatibleWithCore01: true };
  const next = { version: "1.0", digest: "b".repeat(64), compatibleWithCore01: false };
  const releaseDigest = "c".repeat(64);
  const approvedRoute = { requestAlias: "synthetic-exact", requestedVersion: core.version, originalContractDigest: core.digest };
  const inventory = {
    provenance: "independently-observed-release", releaseDigest, inventoryComplete: true, observationId: "inventory",
    served: [core, next],
    approved: {
      provenance: "release-owner-approved-inventory", releaseDigest, inventoryComplete: true, approvalId: "approval",
      contracts: [core, next], routes: [approvedRoute],
    },
  } as const;
  const run = async (kind: "missing" | "match" | "foreign" | "substituted" | "unapproved") => {
    let requestId: string | undefined;
    await behind({
      edit: (exchange, answer) => {
        if (requestId === undefined && exchange.headers["pdpp-version"] === "0.1" && answer.status === 200) {
          requestId = "synthetic-exact-wire-id";
          return { ...answer, headers: { ...answer.headers, "request-id": requestId } };
        }
        return answer;
      },
    }, async (family) => {
      const result = await runLegacyFamilyAssertions(probe, { families: { resources: {
        ...family,
        get reviewReceipts() {
          return { contractInventory: {
            ...inventory,
            ...(kind === "unapproved" && {
              approved: { ...inventory.approved, approvalId: inventory.observationId },
            }),
            ...(kind !== "missing" && { routing: [{
              ...approvedRoute, provenance: "independent-router-capture" as const, releaseDigest, complete: true,
              requestId: kind === "foreign" ? "foreign-wire-id" : requestId ?? "not-captured",
              observationId: "router",
              attempts: kind === "substituted" ? [core.digest, next.digest] : [core.digest],
            }] }),
          } };
        },
      } } });
      const outcome = (id: string) => result.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
      assert.equal(outcome("8.17-9"), { missing: "not-verified", match: "pass", foreign: "not-verified", substituted: "fail", unapproved: "not-verified" }[kind]);
      assert.equal(outcome("8.L2498c"), kind === "unapproved" ? "not-verified" : "pass");
      assert.equal(outcome("RS-11a"), "pass");
    });
  };
  for (const kind of ["missing", "match", "foreign", "substituted", "unapproved"] as const) {
    await run(kind);
  }
});
