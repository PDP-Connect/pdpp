// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const ID = "8.L1960b";

/** A server for the owner's grant list: each answer is the next of `lists`, the last one repeating. */
async function grantListServer(lists: readonly (readonly string[])[], status = 200) {
  let calls = 0;
  const server = createServer((_request, response) => {
    const ids = lists[Math.min(calls, lists.length - 1)] ?? [];
    calls += 1;
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify({ grants: ids.map((grant_id) => ({ grant_id })) }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/pdpp/v1/grants`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    calls: () => calls,
  };
}

const idsOf = (body: unknown) => {
  const grants = (body as { grants?: { grant_id?: unknown }[] } | undefined)?.grants;
  return Array.isArray(grants) ? grants.map(({ grant_id }) => String(grant_id)) : undefined;
};

async function observe(lists: readonly (readonly string[])[], status = 200) {
  const peer = await startResourceStandIn();
  const grants = await grantListServer(lists, status);
  try {
    const { openSeparatedResources: _open, ...family } = peer;
    const probe = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some((record) => record.id === ID));
    assert.ok(probe);
    const outcomes = await runLegacyFamilyAssertions(probe, {
      families: {
        resources: { ...family, resourceTopology: "co-located", ownerGrantList: { url: grants.url, idsOf } },
      },
    });
    const result = outcomes.find(({ caseId }) => caseId === `${probe.caseId}@${ID}` || caseId === probe.caseId);
    assert.ok(result);
    return { result, calls: grants.calls() };
  } finally {
    await grants.close();
    await peer.close();
  }
}

test("8.L1960b on a co-located target passes when the owner's grant list is the same before and after the read", async () => {
  const { result, calls } = await observe([["g1"]]);
  assert.equal(calls, 2);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("8.L1960b on a co-located target fails when the owner read leaves a new grant in the owner's list", async () => {
  const { result } = await observe([["g1"], ["g1", "g2"]]);
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("8.L1960b on a co-located target is not decided when the grant list cannot be read", async () => {
  const { result } = await observe([[]], 404);
  assert.notEqual(result.outcome, "pass", JSON.stringify(result));
  assert.notEqual(result.outcome, "fail", JSON.stringify(result));
});
