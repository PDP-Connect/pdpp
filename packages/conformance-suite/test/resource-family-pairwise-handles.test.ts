// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A server that gives each client pairwise instance handles (Core 1429) serves a client read the grant's
// handle (Core 439, 2183), not the owner's handle the cast names. These cases compare a client read with the
// handle the grant's client is served, so a pairwise server is judged on its records, not on the spelling of
// its handles. The pairwise server here is the stand-in seen through a client-side handle translation, with
// the grant's `handles` naming the client's handle, as an adapter would from the server's own bindings.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const PAIRWISE = "pwi_client-pairwise-handle";

/** Every record whose verdict compares a client read with the instance it was granted, with its case. */
const JUDGED = [
  ["7-1403-6/omitting-resource-selector-serves-all-records", "7-1403-6"],
  ["RS-7b/session-returns-only-changes-in-the-projection", "RS-7b"],
  ["RS-7b/session-returns-only-changes-in-the-projection", "8.L2226a"],
  ["RS-7b/session-returns-only-changes-in-the-projection", "8.L2251a"],
  ["RS-20c/tombstones-for-removed-records-only", "RS-20c"],
  ["8.L2255b/mid-session-insert-waits-for-terminal-checkpoint", "8.L2255b"],
  ["RS-23e/blob-fetch-requires-instance-id", "RS-23e"],
  ["RS-2a/grant-constraints-bound-every-read", "RS-2a"],
  ["RS-23a/instance-handles-on-records-and-reads", "RS-23a"],
  ["RS-23a/instance-handles-on-records-and-reads", "RS-23d"],
  ["8.L2212a/client-list-applies-grant-and-request-projection", "8.L2212a"],
  ["8.L2334a/single-read-returns-the-chosen-key", "8.L2334a"],
  ["8.L2334b/single-read-decodes-canonical-key-once", "8.L2334b"],
  ["8.L2356b/blob-authorization-is-rechecked-after-removal", "8.L2356b"],
  ["8.L2359a/blob-reference-respects-frozen-record-filter", "8.L2359a"],
  ["8.L2368a/direct-blob-replies-name-known-byte-length", "8.L2368a"],
  ["8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions", "8.L2255a"],
  ["8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions", "8.L2255d"],
  ["8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions", "8.L2249a"],
] as const;

/** The stand-in as a pairwise server: a client token is served PAIRWISE for the cast's first instance. */
async function pairwiseRun(caseId: string, granted: boolean) {
  const testCase = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startResourceStandIn();
  const { first } = peer.fixture.cast.instances;
  const { origin } = new URL(peer.queryBase);
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const bearer = request.headers.get("authorization");
    if (!request.url.startsWith(origin) || bearer === null || bearer === `Bearer ${peer.ownerToken}`) {
      return original(request);
    }
    const url = new URL(request.url);
    if (url.searchParams.get("instance_id") === first) {
      // The owner's spelling names no instance this client is served (Core 2336): not found, as a pairwise server answers.
      return Response.json(
        {
          error: {
            type: "not_found_error",
            code: "not_found",
            message: "Unknown instance",
            request_id: "req_pairwise",
          },
        },
        { status: 404 }
      );
    }
    if (url.searchParams.get("instance_id") === PAIRWISE) {
      url.searchParams.set("instance_id", first);
    }
    const response = await original(new Request(url, request));
    if (!response.headers.get("content-type")?.includes("json")) {
      return response;
    }
    const body = (await response.text()).replaceAll(first, PAIRWISE);
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response(body, { status: response.status, headers });
  };
  const grant: ResourcesFamily["grant"] = async (selections) => {
    const issued = await peer.grant(selections);
    if (!granted) {
      return issued;
    }
    // A pairwise server's issued grant lists the handle it serves this client (Core 439, 2183, 2602), and the
    // case judges record handles against that grant (599f6aa70), so the fixture's grant must name PAIRWISE too.
    const issuedGrant = issued.issuedGrant as { streams?: readonly Record<string, unknown>[] };
    return {
      ...issued,
      handles: { [first]: PAIRWISE },
      issuedGrant: {
        ...issuedGrant,
        streams: issuedGrant.streams?.map((stream) => ({
          ...stream,
          instance_ids: Array.isArray(stream.instance_ids)
            ? stream.instance_ids.map((handle) => (handle === first ? PAIRWISE : handle))
            : stream.instance_ids,
        })),
      },
    };
  };
  const family = new Proxy(peer, {
    get: (target, key) => (key === "grant" ? grant : Reflect.get(target, key)),
  });
  try {
    return await runFamilyAssertions(testCase, { families: { resources: family } });
  } finally {
    globalThis.fetch = original;
    await peer.close();
  }
}

for (const [caseId, record] of JUDGED) {
  test(`${record} passes on a pairwise server whose grant names the client's handle`, async () => {
    const results = await pairwiseRun(caseId, true);
    const result = results.find((item) => item.caseId === caseId || item.caseId === `${caseId}@${record}`);
    // RS-2a keeps its observed pass and leaves the limits no exchange shows to a statement (Not run, observedPass).
    const kept = result?.outcome === "not-run" && "observedPass" in result && result.observedPass === true;
    assert.ok(result?.outcome === "pass" || kept, JSON.stringify(result));
  });
}

test("RS-1 reaches the same verdict on a pairwise server as on the owner-spelled stand-in", async () => {
  // The stand-in's client DELETE refusal carries no request_id, so RS-1 does not pass there; the pairwise server must
  // be judged on that same leg, not stop earlier at a list that "lacks" the owner-spelled record.
  const caseId = "RS-1/query-endpoints-and-owner-delete";
  const testCase = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  let plain: Awaited<ReturnType<typeof runFamilyAssertions>>;
  try {
    plain = await runFamilyAssertions(testCase, { families: { resources: peer } });
  } finally {
    await peer.close();
  }
  const pairwise = await pairwiseRun(caseId, true);
  // Every leg, the blob delivery included, reads the same on both servers.
  const verdict = ([result]: typeof plain) => ({
    outcome: result?.outcome,
    detail: result?.outcome === "fail" ? result.detail : undefined,
    observations: result?.outcome === "fail" ? result.evidence.map(({ observation }) => observation) : undefined,
  });
  assert.deepEqual(verdict(pairwise), verdict(plain), JSON.stringify(pairwise));
});

test("without the grant's handle the same pairwise server is not judged a pass on the owner's spelling", async () => {
  const results = await pairwiseRun("7-1403-6/omitting-resource-selector-serves-all-records", false);
  assert.notEqual(results[0]?.outcome, "pass", JSON.stringify(results));
});
