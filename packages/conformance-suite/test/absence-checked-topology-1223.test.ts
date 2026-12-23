// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { decideAbsence, type ProbeWorld } from "../src/run/absence-3.ts";

const declaration = {
  roles: ["authorization-server", "resource-server"],
  items: { "separated-topology": { answer: false, source: "repo:src/topology.ts#L1" } },
};
const readRepoFile = () => "configured topology";
function world(state?: "separated" | "co-located"): ProbeWorld {
  return {
    addresses: {},
    async send() { throw new Error("this procedure uses the discovery pair already captured"); },
    ...(state && { procedures: {
      checkedDiscoveryTopology: async () => ({
        request: { method: "GET", url: "https://fixture.invalid/.well-known/oauth-authorization-server", credential: "none" },
        answer: { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ topology: state, metadataSha256: "a".repeat(64) }) },
      }),
    } }),
  };
}

test("D10 topology does not excuse local, cache, or unconditional duties", async () => {
  const result = await decideAbsence(declaration, { world: world("co-located"), readRepoFile });
  const ids = result.inapplicable.map(({ recordId }) => recordId);
  for (const id of ["8.3-17a", "AS-18a", "RS-24a", "RS-24b"]) assert.ok(ids.includes(id), id);
  for (const id of ["AS-18b", "RS-24c", "RS-3b", "7.23-8"]) assert.ok(!ids.includes(id), id);
  assert.equal(result.contradictions.length, 0);
  assert.equal(result.rows[0]?.kind, "request");
});

test("a separated discovery pair contradicts false, whereas an unobserved pair decides nothing", async () => {
  const contradicted = await decideAbsence(declaration, { world: world("separated"), readRepoFile });
  assert.equal(contradicted.contradictions.length, 1);
  assert.equal(contradicted.inapplicable.length, 0);
  const unobserved = await decideAbsence(declaration, { world: world(), readRepoFile });
  assert.equal(unobserved.notRun.length, 1);
  assert.equal(unobserved.inapplicable.length, 0);
});
