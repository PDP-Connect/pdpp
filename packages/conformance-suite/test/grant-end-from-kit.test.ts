// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's ending of one grant through the product's own route.
//
// Protected risk: an ending the product refused read as done (a case then judged a token that was never revoked), an
// ending that asked for erasure went out as a plain ending, or the owner's credential went anywhere but the product.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { kitEndGrant } from "../src/harness/seed/grant-end.ts";
import { OWNER_TOKEN, runFor } from "./fixtures/kit-stand-in.ts";

async function product(status: number) {
  const seen: { method: string | undefined; url: string | undefined; authorization: string | undefined }[] = [];
  const server = createServer((request, response) => {
    seen.push({ method: request.method, url: request.url, authorization: request.headers.authorization });
    response.writeHead(status, { "content-type": "application/json" }).end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const origin = `http://127.0.0.1:${port}`;
  const base = runFor(origin);
  const run = {
    ...base,
    parameters: {
      ...base.parameters,
      routes: { ...base.parameters.routes, grantEnd: { method: "POST", url: "{as}/grants/{grantId}/revoke", as: "owner" as const } },
    },
  };
  return { run, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("ending a grant through the product's route", () => {
  it("sends the owner's credential and the grant id to the product, once", async () => {
    const p = await product(204);
    try {
      await kitEndGrant(p.run)?.("grt_1", "keep");
      assert.deepEqual(p.seen, [{ method: "POST", url: "/grants/grt_1/revoke", authorization: `Bearer ${OWNER_TOKEN}` }]);
    } finally {
      await p.close();
    }
  });

  it("treats a refused ending as the product's answer, never as an ending", async () => {
    const p = await product(409);
    try {
      await assert.rejects(Promise.resolve(kitEndGrant(p.run)?.("grt_1", "keep")), (error: unknown) => error instanceof ProductAnswer);
    } finally {
      await p.close();
    }
  });

  it("does not send an ending that asks for erasure, which the product has no route for", async () => {
    const p = await product(204);
    try {
      await assert.rejects(Promise.resolve(kitEndGrant(p.run)?.("grt_1", "delete")), (error: unknown) => error instanceof CaseStop);
      assert.equal(p.seen.length, 0);
    } finally {
      await p.close();
    }
  });

  it("offers no control when the kit declares no route", () => {
    assert.equal(kitEndGrant(runFor("http://127.0.0.1:1")), undefined);
  });
});
