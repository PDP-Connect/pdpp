// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 8.L1959c judges a client's frozen read scope against the handle its grant serves (Core 439, 1429, 2183), not the
// cast's own spelling. The stand-in here returns a handle that differs from the cast id, as a pairwise target does.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

const PAIRWISE = "pwi_client-pairwise-handle";
const CASE_ID = "8.L1959c/separated-client-frozen-read-scope";

async function run(granted: boolean) {
  const testCase = FAMILY_CASES.resources?.find((candidate) => candidate.caseId === CASE_ID);
  assert.ok(testCase, CASE_ID);
  const peer = await startResourceStandIn();
  const { first } = peer.fixture.cast.instances;
  const origin = new URL(peer.queryBase).origin;
  const clients = new Set<string>();
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const bearer = request.headers.get("authorization");
    if (new URL(request.url).origin !== origin || bearer === null || !clients.has(bearer)) {
      return original(request);
    }
    const url = new URL(request.url);
    // A pairwise server does not know the owner's spelling to a client token.
    if (url.searchParams.get("instance_id") === first) {
      return new Response(JSON.stringify({ error: { type: "not_found_error" } }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.searchParams.get("instance_id") === PAIRWISE) {
      url.searchParams.set("instance_id", first);
    }
    const response = await original(new Request(url, request));
    if (!response.headers.get("content-type")?.includes("json")) {
      return response;
    }
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response((await response.text()).replaceAll(first, PAIRWISE), { status: response.status, headers });
  };
  const family: ResourcesFamily = new Proxy(peer, {
    get: (target, key) =>
      key === "grant"
        ? async (selections: Parameters<ResourcesFamily["grant"]>[0]) => {
            const issued = await target.grant(selections);
            clients.add(`Bearer ${issued.token}`);
            return { ...issued, ...(granted ? { handles: { [first]: PAIRWISE } } : {}) };
          }
        : Reflect.get(target, key),
  });
  try {
    const results = await runFamilyAssertions(testCase, { families: { resources: family } });
    const [record] = testCase.requirements;
    assert.ok(record);
    return results.find((result) => result.caseId === assertionId(testCase, record));
  } finally {
    globalThis.fetch = original;
    await peer.close();
  }
}

test("8.L1959c passes on a pairwise server whose grant names the client's handle", async () => {
  const result = await run(true);
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});

test("8.L1959c is not a pass when the grant names no handle for the served pairwise one", async () => {
  const result = await run(false);
  assert.notEqual(result?.outcome, "pass", JSON.stringify(result));
});
