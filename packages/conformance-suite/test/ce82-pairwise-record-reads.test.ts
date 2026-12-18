// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-20b reads a client's sync rows, and RS-25c its freshness entry, against the handle its grant serves (Core 1429),
// not the owner's spelling. Each case runs on a disposable stand-in its family hands out, so this run translates the
// first instance's handle for that server as well as for the one the case is given.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

const PAIRWISE = "pwi_client-pairwise-handle";
const CASES = [
  ["RS-20b/unexpired-sync-horizons-and-controlled-history-loss", "openRecordReads"],
  ["RS-25c/client-freshness-opens-only-at-the-declared-boundary", "openCollectionTimeline"],
  // The bearer-format case reads as the client on the case's own family, so the grant's handle is named there.
  ["8.L2028b/separated-owner-and-client-use-bearer-format", "grant"],
] as const;

async function pairwiseRun(caseId: string, opener: (typeof CASES)[number][1], granted: boolean) {
  const testCase = FAMILY_CASES.resources?.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startResourceStandIn();
  const { first } = peer.fixture.cast.instances;
  const origins = new Set<string>([new URL(peer.queryBase).origin]);
  const owners = new Set<string>([peer.ownerToken ?? ""]);
  const clients = new Set<string>();
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const bearer = request.headers.get("authorization");
    if (
      !origins.has(new URL(request.url).origin) ||
      bearer === null ||
      [...owners].some((owner) => bearer === `Bearer ${owner}`)
    ) {
      return original(request);
    }
    const url = new URL(request.url);
    // A pairwise server does not know the owner's spelling to a client token (Core 2183).
    if (opener === "grant" && granted && clients.has(bearer) && url.searchParams.get("instance_id") === first) {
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
  const named = (served: ResourcesFamily): ResourcesFamily =>
    new Proxy(served, {
      get: (target, key) =>
        key === "grant"
          ? async (selections: Parameters<ResourcesFamily["grant"]>[0]) => {
              const issued = await target.grant(selections);
              clients.add(`Bearer ${issued.token}`);
              return { ...issued, ...(granted ? { handles: { [first]: PAIRWISE } } : {}) };
            }
          : Reflect.get(target, key),
    });
  const family = new Proxy(opener === "grant" ? named(peer) : peer, {
    get: (target, key) =>
      key === opener && opener !== "grant"
        ? async () => {
            const fixture = await target[opener]?.();
            assert.ok(fixture);
            origins.add(new URL(fixture.family.queryBase).origin);
            owners.add(fixture.family.ownerToken ?? "");
            return { ...fixture, family: named(fixture.family) };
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

for (const [caseId, opener] of CASES) {
  const [record] = caseId.split("/");
  test(`${record} passes on a pairwise server whose grant names the client's handle`, async () => {
    const result = await pairwiseRun(caseId, opener, true);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
  });

  // A grant that names no handle serves the owner's spelling, so the bearer case rightly passes on it: the check
  // applies to the two cases that read the client's handle, and is not registered (not skipped) for the bearer case.
  if (opener !== "grant") {
    test(`${record} is not a pass on the owner's spelling when the grant names no handle`, async () => {
      const result = await pairwiseRun(caseId, opener, false);
      assert.notEqual(result?.outcome, "pass", JSON.stringify(result));
    });
  }
}
