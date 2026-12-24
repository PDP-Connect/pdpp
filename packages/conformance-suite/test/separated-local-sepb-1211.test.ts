// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The co-located routes in tests/separated-local-sepb.ts judge each read from the product's own HTTP answer after a
// stored change the facet can make. This file runs the cases that take them against the resources stand-in, declared
// co-located, and shows each record decided by the route rather than left not run.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { SEPARATED_RESOURCE_CASES } from "../src/tests/resource-family-separated.ts";

const MANIFEST = {
  kind: "role-manifest",
  source: "synthetic AS/RS role inventory",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;
const APPLICABILITY = { topology: { state: "co-located", evidence: [MANIFEST] } } as const;
const VERSIONS = "7-1469-1/separated-grant-declaration-and-http-versions-are-independent";
const KINDS = "8.L1958a/separated-introspection-selects-token-kind";

async function results(
  caseId: string,
  options: {
    readonly fault?: ResourceFault;
    /** Leave out the owner bearer the suite may spoil, as a target that supplies none does. */
    readonly withoutSpoilableOwner?: true;
    /** The product has one owner bearer: a start after the stored change issues a new one, or (`kept`) does not. */
    readonly oneOwnerBearer?: "renewed" | "kept";
  } = {}
) {
  const probe = SEPARATED_RESOURCE_CASES.find((item) => item.caseId === caseId);
  assert.ok(probe, caseId);
  // The stored change is made while the throwaway server is stopped, and its restart empties whatever the resource server
  // had cached for the bearer; the stand-in models that by caching nothing.
  const resources = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 0 });
  try {
    resources.fault(options.fault);
    const facet = resources.introspection;
    assert.ok(facet);
    const spoilable = resources.fixture.ownerQuery?.pageCursor?.narrowerScope.token;
    let changed = false;
    const local = {
      ...resources,
      openSeparatedResources: undefined,
      introspection: { ...facet, localEquivalent: true as const, answer: (...asked: Parameters<typeof facet.answer>) => {
        changed ||= asked[0] === spoilable;
        return facet.answer(...asked);
      } },
      ...(options.oneOwnerBearer && { renewedOwnerToken: () => (changed && options.oneOwnerBearer === "renewed" ? "the-next-one" : spoilable) }),
      ...((options.withoutSpoilableOwner || options.oneOwnerBearer) && {
        fixture: { ...resources.fixture, ownerQuery: { ...resources.fixture.ownerQuery, pageCursor: undefined } },
      }),
    } as unknown as ResourcesFamily;
    return await runFamilyAssertions(probe, { families: { resources: local }, applicability: APPLICABILITY });
  } finally {
    await resources.close();
  }
}

async function outcomes(caseId: string) {
  const rows = await results(caseId);
  return Object.fromEntries(rows.map((row) => [row.caseId.slice(caseId.length + 1), row.outcome]));
}

test("an unsupported grant major and HTTP contract are refused while a new declaration revision is not (7-1469-1)", async () => {
  assert.deepEqual(Object.values(await outcomes(VERSIONS)), ["pass"]);
});

test("owner and client bearers, an unknown kind and a case-differing kind are told apart (8.L1958a, RS-4)", async () => {
  const detail = await results(KINDS);
  const rows = Object.fromEntries(detail.map((row) => [row.caseId.slice(KINDS.length + 1), row.outcome]));
  assert.equal(rows["8.L1958a"], "pass", JSON.stringify(detail));
  assert.equal(rows["RS-4"], "pass");
});

const ROW = (row: { readonly caseId: string }, id: string) => row.caseId.endsWith(`@${id}`) || row.caseId.endsWith(`/${id}`);

for (const { fault, failing, passing } of [
  { fault: "8.3-19", failing: "record read by a bearer of an unrecognized kind", passing: undefined },
  { fault: "8.L2016e", failing: "record read by a bearer whose kind is not exactly a Core kind", passing: undefined },
  { fault: "8.L1958a-owner", failing: "record read by an owner bearer of an unrecognized kind", passing: "client" },
  { fault: "8.L1958a-list", failing: "list read by a bearer of an unrecognized kind", passing: "record read by a bearer of an unrecognized kind" },
] as const) {
  test(`a resource server that takes an unrecognized token kind for a Core kind fails 8.L1958a and RS-4 (${fault})`, async () => {
    const rows = await results(KINDS, { fault });
    for (const id of ["8.L1958a", "RS-4"]) {
      const row = rows.find((candidate) => ROW(candidate, id));
      assert.ok(row, id);
      assert.equal(row.outcome, "fail", JSON.stringify(row));
      assert.ok(row.detail.includes(failing), `${fault}: ${row.detail}`);
      // The arms the fault does not touch still pass: only the one that sees it fails.
      if (passing) {
        assert.ok(!row.detail.includes(passing), `${fault}: ${row.detail}`);
      }
    }
  });
}

test("with no owner bearer to spoil, the owner half of 8.L1958a and RS-4 is not run, never passed", async () => {
  const rows = await results(KINDS, { withoutSpoilableOwner: true });
  for (const id of ["8.L1958a", "RS-4"]) {
    const row = rows.find((candidate) => ROW(candidate, id));
    assert.ok(row, id);
    assert.equal(row.outcome, "not-run", JSON.stringify(row));
  }
});

test("a product with one owner bearer is judged on it only when the next start issues a new one", async () => {
  const outcome = async (oneOwnerBearer: "renewed" | "kept", fault?: ResourceFault) =>
    (await results(KINDS, { oneOwnerBearer, ...(fault && { fault }) })).filter((row) => ROW(row, "8.L1958a") || ROW(row, "RS-4")).map((row) => row.outcome);
  assert.deepEqual(await outcome("renewed"), ["pass", "pass"]);
  assert.deepEqual(await outcome("renewed", "8.L1958a-owner"), ["fail", "fail"]);
  assert.deepEqual(await outcome("kept"), ["not-run", "not-run"]);
});

// RS-24c. The stand-in has no owner route that ends a connection, so a front stands between the case and it: it answers for
// the ended connection as a product would, or (a fault) in one place does not.
type Disconnected = "clean" | "list-still-shows-ended" | "never-issued-handle-served" | "ended-record-still-served";
const BINDINGS = "RS-24a/separated-resources-route-and-enforce-instance-bindings";

async function ownerBindings(behaviour: Disconnected): Promise<string> {
  const probe = SEPARATED_RESOURCE_CASES.find((item) => item.caseId === BINDINGS);
  assert.ok(probe);
  const resources = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 0 });
  const upstream = new URL(resources.queryBase);
  const ended = new Set<string>();
  const front = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", upstream);
      const instance = url.searchParams.get("instance_id");
      const isRecord = /\/records\/[^/]+$/u.test(url.pathname);
      const neverIssued = instance?.endsWith("-never-issued") === true;
      const refused =
        isRecord &&
        instance !== null &&
        ((ended.has(instance) && behaviour !== "ended-record-still-served") ||
          (neverIssued && behaviour !== "never-issued-handle-served"));
      if (refused) {
        response.writeHead(404, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { type: "not_found_error", code: "not_found" } }));
        return;
      }
      if (neverIssued) {
        url.searchParams.set("instance_id", [...ended][0] ?? resources.fixture.cast.instances.first);
      }
      const forwarded = await fetch(new URL(`${url.pathname}${url.search}`, upstream), {
        headers: { authorization: request.headers.authorization ?? "", "pdpp-version": String(request.headers["pdpp-version"] ?? "0.1") },
      });
      let text = await forwarded.text();
      if (!isRecord && forwarded.status === 200 && behaviour !== "list-still-shows-ended") {
        const list = JSON.parse(text) as { data: { instance_id?: string }[] };
        text = JSON.stringify({ ...list, data: list.data.filter((row) => !ended.has(String(row.instance_id))) });
      }
      response.writeHead(forwarded.status, { "content-type": "application/json" });
      response.end(text);
    })();
  });
  await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = front.address() as AddressInfo;
    const facet = resources.introspection;
    assert.ok(facet);
    const local = {
      ...resources,
      queryBase: `http://127.0.0.1:${port}${upstream.pathname}`,
      openSeparatedResources: undefined,
      introspection: { ...facet, localEquivalent: true as const },
      disconnectOwnerInstance: (instance: string) => {
        ended.add(instance);
        return Promise.resolve({ status: 204 });
      },
    } as unknown as ResourcesFamily;
    const rows = await runFamilyAssertions(probe, { families: { resources: local }, applicability: APPLICABILITY });
    const row = rows.find((candidate) => ROW(candidate, "RS-24c"));
    assert.ok(row, JSON.stringify(rows.map((candidate) => candidate.caseId)));
    return `${row.outcome}: ${"detail" in row ? row.detail : ""}`;
  } finally {
    front.close();
    await resources.close();
  }
}

test("an ended owner connection is outside the owner scope in a record read, a never-issued handle and the list (RS-24c)", async () => {
  assert.match(await ownerBindings("clean"), /^pass/u);
});

for (const [behaviour, shows] of [
  ["list-still-shows-ended", "showed a row of the ended connection"],
  ["never-issued-handle-served", "owner handle with no binding at all"],
  ["ended-record-still-served", "without a stored instance as outside the owner scope"],
] as const) {
  test(`a resource server that leaves the ended connection in reach fails RS-24c (${behaviour})`, async () => {
    const outcome = await ownerBindings(behaviour);
    assert.match(outcome, /^fail/u, outcome);
    assert.ok(outcome.includes(shows), outcome);
  });
}

// 8.L2028b. A credential that is not RFC 6750 b64token syntax cannot be a Bearer credential, even where the server serves it.
const BEARER = "8.L2028b/separated-owner-and-client-use-bearer-format";

async function bearerRows(ownerCredential?: string) {
  const probe = SEPARATED_RESOURCE_CASES.find((item) => item.caseId === BEARER);
  assert.ok(probe);
  const resources = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 0 });
  const upstream = new URL(resources.queryBase);
  const real = resources.ownerToken;
  assert.ok(real);
  // The front takes the odd credential for the real one, as a server that read it some other way would.
  const front = createServer((request, response) => {
    void (async () => {
      const presented = request.headers.authorization ?? "";
      const authorization = ownerCredential && presented === `Bearer ${ownerCredential}` ? `Bearer ${real}` : presented;
      const forwarded = await fetch(new URL(request.url ?? "/", upstream), {
        headers: { authorization, "pdpp-version": String(request.headers["pdpp-version"] ?? "0.1") },
      });
      response.writeHead(forwarded.status, { "content-type": "application/json" });
      response.end(await forwarded.text());
    })();
  });
  await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = front.address() as AddressInfo;
    const family = {
      ...resources,
      queryBase: `http://127.0.0.1:${port}${upstream.pathname}`,
      openSeparatedResources: undefined,
      ...(ownerCredential && { ownerToken: ownerCredential }),
    } as unknown as ResourcesFamily;
    return await runFamilyAssertions(probe, { families: { resources: family }, applicability: APPLICABILITY });
  } finally {
    front.close();
    await resources.close();
  }
}

test("owner and client credentials in RFC 6750 Bearer syntax pass 8.L2028b", async () => {
  const rows = await bearerRows();
  assert.deepEqual(rows.map((row) => row.outcome), ["pass"], JSON.stringify(rows));
});

test("an owner credential that is not RFC 6750 b64token syntax fails 8.L2028b although the read is served", async () => {
  const rows = await bearerRows("owner credential with spaces and a colon:");
  assert.deepEqual(rows.map((row) => row.outcome), ["fail"], JSON.stringify(rows));
  assert.ok(rows[0] && "detail" in rows[0] && rows[0].detail.includes("owner credential does not have RFC 6750"), JSON.stringify(rows));
});
