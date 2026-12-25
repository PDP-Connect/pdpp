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
import { ENCODED_RECORD_KEY, LONG_RECORD_KEY, PERCENT_RECORD_KEY } from "../src/tests/resource-family-record-keys.ts";

const PAIRWISE = "pwi_client-pairwise-handle";
const CASE_ID = "4.6-5b/record-keys-used-exactly-as-stored";

type FormFault = {
  key: string;
  stage: "list" | "single" | "tombstone" | "too-long";
};

async function pairwiseRun(fault: boolean, formFault?: FormFault, noWrite = false) {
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
    if (formFault?.stage === "too-long" && url.pathname.endsWith(`/records/${encodeURIComponent(formFault.key)}`)) {
      return new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "uri_too_long" } }), {
        status: 414,
        headers: { "content-type": "application/json" },
      });
    }
    const response = await original(new Request(url, request));
    if (!response.headers.get("content-type")?.includes("json")) {
      return response;
    }
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    let body = (await response.text()).replaceAll(first, PAIRWISE);
    // Simulate only a synthetic record identity formatting defect. All other fixture records and responses remain intact.
    if (formFault) {
      const parsed = JSON.parse(body);
      const row = (value: Record<string, unknown>) => {
        if (value.id !== formFault.key) return value;
        return { ...value, id: "altered-fixture-key" };
      };
      if (formFault.stage === "single" && parsed.object === "record") {
        body = JSON.stringify(row(parsed));
      } else if (parsed.object === "list" && Array.isArray(parsed.data)) {
        if (formFault.stage === "list" && !url.searchParams.has("changes_since")) {
          parsed.data = parsed.data.map(row);
          body = JSON.stringify(parsed);
        } else if (formFault.stage === "tombstone") {
          parsed.data = parsed.data.map((value: Record<string, unknown>) => (value.deleted === true ? row(value) : value));
          body = JSON.stringify(parsed);
        }
      }
    }
    return new Response(body, { status: response.status, headers });
  };
  const family: ResourcesFamily = new Proxy(peer, {
    get: (target, key) => {
      if (key === "controls" && noWrite) return undefined;
      return key === "grant"
        ? async (selections: Parameters<ResourcesFamily["grant"]>[0]) => ({
            ...(await target.grant(selections)),
            handles: { [first]: PAIRWISE },
          })
        : Reflect.get(target, key);
    },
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

for (const [label, key] of [
  ["long record key", LONG_RECORD_KEY],
  ["percent-encoded record key", ENCODED_RECORD_KEY],
  ["record key with a percent sign", PERCENT_RECORD_KEY],
] as const) {
  for (const stage of ["list", "single", "tombstone"] as const) {
    test(`4.6-5b fails only the ${label} altered in the ${stage}`, async () => {
      const result = await pairwiseRun(false, { key, stage });
      assert.equal(result?.outcome, "fail", JSON.stringify(result));
      assert.match(JSON.stringify(result), new RegExp(label));
    });
  }
}

test("4.6-5b cannot pass without a fixture-control write", async () => {
  const result = await pairwiseRun(false, undefined, true);
  assert.equal(result?.outcome, "not-run", JSON.stringify(result));
  assert.match(JSON.stringify(result), /resources\.controls\.write/);
});

test("4.6-5b fails a server whose list serves a long key that it refuses to read by that key", async () => {
  const result = await pairwiseRun(false, { key: LONG_RECORD_KEY, stage: "too-long" });
  assert.equal(result?.outcome, "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), /single-record read omitted or changed the long record key/u);
});
