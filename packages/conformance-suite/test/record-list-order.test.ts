// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { MULTI_INSTANCE_CASES } from "../src/tests/multi-instance.ts";

// Frozen Core §8.12 gives these four rows their order. Each loopback response
// is a fixed permutation, independent of the case's expected identity list.
const rows = [
  { instance_id: "b", id: "z", event_at: "2026-01-02T00:00:00.0001Z" },
  { instance_id: "a", id: "\uE000", event_at: "2026-01-02T01:00:00.0002+01:00" },
  { instance_id: "a", id: "\u{10000}", event_at: "2026-01-02T00:00:00.00020Z" },
  { instance_id: "b", id: "a", event_at: "2026-01-01T23:00:00.0002-01:00" },
] as const;

for (const [name, order, outcome] of [
  ["exact instants and both tie breakers are in order", [0, 1, 2, 3], "pass"],
  ["timestamp text determines the order", [3, 0, 2, 1], "fail"],
  ["a millisecond tie uses key order too early", [1, 2, 3, 0], "fail"],
  ["canonical key takes precedence over instance", [0, 3, 1, 2], "fail"],
  ["canonical keys compare by UTF-16 code unit", [0, 2, 1, 3], "fail"],
  ["the adapter does not supply the fixture", [], "skip"],
] as const) {
  it(name, async (t) => {
    const conformanceCase = MULTI_INSTANCE_CASES.find((entry) => entry.caseId === "RS-33/list-orders-exact-instants");
    assert.ok(conformanceCase);
    const requests: (string | undefined)[] = [];
    const server = createServer((req, res) => {
      requests.push(req.url);
      res.writeHead(200, { "Content-Type": "application/json", "PDPP-Version": "0.1" });
      res.end(
        JSON.stringify({
          object: "list",
          has_more: false,
          data: order.map((index) => {
            const { id, instance_id, event_at } = rows[index];
            return { object: "record", stream: "events", id, instance_id, data: { id, event_at } };
          }),
        })
      );
    });
    server.listen(0, "127.0.0.1");
    t.after(() => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));
    await once(server, "listening");
    const adapter: TargetAdapter = {
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      targetId: "exact-instant-list-fixture",
      targetVersion: "1",
      roles: ["resource-server"],
      capabilities: {
        blobs: false,
        incrementalSync: false,
        ownerTokens: false,
        refreshTokens: false,
        selfExport: false,
        separatedDeployment: false,
        singleUseGrants: false,
        views: false,
      },
      setup: () => Promise.resolve({ streams: [] }),
      teardown: () => Promise.resolve(),
      ownerToken: () => Promise.resolve(null),
      issueGrant: () => Promise.resolve(null),
      revokeGrant: () => Promise.resolve(),
    };
    if (outcome !== "skip") {
      adapter.exactInstantListFixture = (seed) => {
        assert.deepEqual(
          seed.map(({ instance, id, event_at }) => ({ instance_id: instance === 0 ? "a" : "b", id, event_at })),
          [rows[3], rows[2], rows[1], rows[0]]
        );
        return Promise.resolve({
          stream: "events",
          instanceIds: ["a", "b"],
          sortField: "event_at",
          grant: {
            accessToken: "synthetic-token",
            grantId: "synthetic-grant",
            streams: [{ name: "events", fields: ["id", "event_at"] }],
          },
        });
      };
    }
    const result = await runCase(conformanceCase, makeContext(adapter, []));
    assert.equal(result.outcome, outcome, result.detail ?? "");
    assert.deepEqual(requests, outcome === "skip" ? [] : ["/v1/streams/events/records?limit=4&order=asc"]);
  });
}
