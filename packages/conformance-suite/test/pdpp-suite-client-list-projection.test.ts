// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

test("the client list applies both the grant and its explicit sparse fieldset", async () => {
  const probe = RESOURCE_CASES.find(
    ({ caseId }) => caseId === "8.L2212a/client-list-applies-grant-and-request-projection"
  );
  assert.ok(probe);
  const resources = await startResourceStandIn();
  try {
    const run = () => runFamilyCase(probe, { families: { resources } });
    const clean = await run();
    assert.ok(clean.outcome === "pass", JSON.stringify(clean));
    assert.ok(clean.evidence.some(({ observation }) => observation.includes("explicit fields present: true")));
    resources.fault("8.L2212a");
    const broken = await run();
    assert.equal(broken.outcome, "fail", JSON.stringify(broken));
  } finally {
    await resources.close();
  }
});

const BEARER_PREFIX = /^Bearer /u;

// A relay in front of the stand-in that rewrites list replies, so a case sees a product that drops a record.
async function relayThat(
  upstream: string,
  rewrite: (bearer: string, rows: Record<string, unknown>[]) => Record<string, unknown>[]
) {
  const server = createServer(async (req, res) => {
    const target = new URL(req.url ?? "/", upstream);
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string" && name !== "host") {
        headers[name] = value;
      }
    }
    const reply = await fetch(target, { method: req.method ?? "GET", headers });
    const text = await reply.text();
    const isList = target.pathname.endsWith("/records") && reply.status === 200;
    const bearer = (req.headers.authorization ?? "").replace(BEARER_PREFIX, "");
    let body = text.replaceAll(upstream, `http://${req.headers.host}`);
    if (isList) {
      const parsed = JSON.parse(text) as { data: Record<string, unknown>[] };
      body = JSON.stringify({ ...parsed, data: rewrite(bearer, parsed.data) });
    }
    res.writeHead(reply.status, { "content-type": reply.headers.get("content-type") ?? "application/json" });
    res.end(body);
  });
  await listenLoopback(server);
  return server;
}

async function runThrough(
  rewrite: (
    owner: boolean,
    ids: { deletable: string; secondOnly: string },
    rows: Record<string, unknown>[]
  ) => Record<string, unknown>[]
) {
  const probe = RESOURCE_CASES.find(
    ({ caseId }) => caseId === "8.L2212a/client-list-applies-grant-and-request-projection"
  );
  assert.ok(probe);
  const resources = await startResourceStandIn();
  const { origin } = new URL(resources.resource);
  const { records } = resources.fixture.cast;
  const relay = await relayThat(origin, (bearer, rows) => rewrite(bearer === resources.ownerToken, records, rows));
  try {
    const front = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
    const through = {
      ...resources,
      resource: resources.resource.replace(origin, front),
      queryBase: resources.queryBase.replace(origin, front),
    };
    return await runFamilyCase(probe, { families: { resources: through } });
  } finally {
    await closeLoopback(relay);
    await resources.close();
  }
}

test("two client lists that drop the same in-scope record do not pass", async () => {
  const result = await runThrough((owner, ids, rows) =>
    owner ? rows : rows.filter((row) => row.id !== ids.deletable)
  );
  assert.notEqual(result.outcome, "pass", JSON.stringify(result));
});

test("a store whose second-instance-only record is not read by the owner does not credit the exclusion", async () => {
  const result = await runThrough((owner, ids, rows) =>
    owner ? rows.filter((row) => row.id !== ids.secondOnly) : rows
  );
  assert.notEqual(result.outcome, "pass", JSON.stringify(result));
  assert.notEqual(result.outcome, "fail", JSON.stringify(result));
});
