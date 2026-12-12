// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { expansionBeforeDeclaration } from "../src/tests/resource-family-access.ts";

const STREAM = "proof_items";

/** A resource server that answers a client expansion request first or, with `declarationFirst`, only after the declaration. */
async function serve(declarationFirst: boolean) {
  let declared = true;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json", "pdpp-version": "0.1" });
      response.end(JSON.stringify(body));
    };
    const expands = url.searchParams.has("expand[]");
    if (expands && !(declarationFirst && !declared)) {
      send(400, { error: { code: "invalid_request", message: "expand is not accepted", request_id: String(Math.random()) } });
    } else if (!declared) {
      send(404, { error: { code: "not_found", message: "no such stream" } });
    } else if (url.pathname.endsWith("/records")) {
      send(200, { object: "list", data: [{ object: "record", id: "r1", instance_id: "i1", stream: STREAM, data: {} }] });
    } else {
      send(200, { object: "record", id: "r1", instance_id: "i1", stream: STREAM, data: {} });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  let restored = 0;
  const family = {
    queryBase: `http://127.0.0.1:${port}`,
    requireCoreVersion: undefined,
    fixture: {
      cast: { streams: { primary: STREAM }, instances: { first: "i1", second: "i2" } },
      storedInstances: ["i1"],
    },
    withdrawStream: (_stream: string, withdrawn: boolean) => {
      declared = !withdrawn;
      restored += withdrawn ? 0 : 1;
      return Promise.resolve(withdrawn ? [] : [STREAM]);
    },
  } as unknown as ResourcesFamily;
  return { family, restored: () => restored, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function observe(declarationFirst: boolean, withWithdrawal = true) {
  const peer = await serve(declarationFirst);
  try {
    if (!withWithdrawal) {
      (peer.family as { withdrawStream?: unknown }).withdrawStream = undefined;
    }
    const ordinary = await fetch(`${peer.family.queryBase}/streams/${STREAM}/records`).then(async (reply) => ({
      status: reply.status,
      json: await reply.json(),
    }));
    const result = await expansionBeforeDeclaration(peer.family, "token", ordinary as never);
    return { result, restored: peer.restored() };
  } finally {
    await peer.close();
  }
}

test("a client expansion refusal that does not change when the declaration is withdrawn passes, and the declaration is restored", async () => {
  const { result, restored } = await observe(false);
  assert.equal(result.list.outcome, "pass");
  assert.equal(result.single.outcome, "pass");
  assert.equal(restored, 1);
});

test("an expansion refusal that turns into a not-found once the declaration is withdrawn fails", async () => {
  const { result } = await observe(true);
  assert.equal(result.list.outcome, "fail");
  assert.equal(result.single.outcome, "fail");
});

test("without a declaration withdrawal control the order stays not run", async () => {
  const { result } = await observe(false, false);
  assert.equal(result.list.outcome, "not-run");
  assert.equal(result.single.outcome, "not-run");
});
