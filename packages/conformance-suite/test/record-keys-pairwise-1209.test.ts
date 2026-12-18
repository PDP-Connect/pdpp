// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 4.6-5b reads each seeded key back under the handle the client's grant serves (Core 1429), not the cast id.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

const PAIRWISE = "pwi_client-pairwise-handle";
const CASE_ID = "4.6-5b/record-keys-used-exactly-as-stored";

async function pairwiseRun(fault: boolean) {
  const testCase = FAMILY_CASES.resources?.find((candidate) => candidate.caseId === CASE_ID);
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  const { first } = peer.fixture.cast.instances;
  if (fault) {
    peer.fault("4.6-5b");
  }
  const { origin } = new URL(peer.queryBase);
  const owner = peer.ownerToken ?? "";
  const original = globalThis.fetch;
  // A pairwise server: the client names its handle; only the stored (cast) id reaches the stand-in.
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const bearer = request.headers.get("authorization");
    const url = new URL(request.url);
    if (url.origin !== origin || bearer === null || bearer === `Bearer ${owner}`) {
      return original(request);
    }
    const asked = url.searchParams.get("instance_id");
    if (asked === PAIRWISE) {
      url.searchParams.set("instance_id", first);
    } else if (asked === first) {
      // The cast id is not this client's handle: a pairwise server matches no record.
      return new Response(JSON.stringify({ error: { code: "not_found" } }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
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
        ? async (selections: Parameters<ResourcesFamily["grant"]>[0]) => ({
            ...(await target.grant(selections)),
            handles: { [first]: PAIRWISE },
          })
        : Reflect.get(target, key),
  });
  try {
    const [result] = await runFamilyAssertions(testCase, { families: { resources: family } });
    return result;
  } finally {
    globalThis.fetch = original;
    await peer.close();
  }
}

test("4.6-5b passes on a pairwise server that serves every seeded key under the grant's handle", async () => {
  const result = await pairwiseRun(false);
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});

test("4.6-5b still fails a pairwise server that alters a seeded key", async () => {
  const result = await pairwiseRun(true);
  assert.equal(result?.outcome, "fail", JSON.stringify(result));
});
