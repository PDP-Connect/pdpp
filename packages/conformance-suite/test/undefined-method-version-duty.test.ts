// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A request with a method Core defines nothing for on a route is answered by the product's framework (often a bare
// 404 with no PDPP-Version header). Core 2486 puts the version duty on a response "for that operation", so that answer
// must not stop the case or count against the version rule; a Core operation answered without the header still does.
//
// Protected risk: a product was marked as violating the version rule because the suite sent it a PATCH on a record route.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { Observation } from "../src/tests/resource-family-kit.ts";

async function withProduct<T>(run: (family: ResourcesFamily) => Promise<T>): Promise<T> {
  const server = createServer((request, response) => {
    // GET is a Core operation and carries the header; anything else gets the framework's bare 404.
    if (request.method === "GET") {
      response.writeHead(200, { "content-type": "application/json", "pdpp-version": "0.1" });
      response.end('{"data":[]}');
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end('{"error":"Not Found"}');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  try {
    return await run({ queryBase: `http://127.0.0.1:${port}/v1`, requireCoreVersion: true } as unknown as ResourcesFamily);
  } finally {
    server.close();
  }
}

test("a method Core defines nothing for is judged by its refusal, not stopped on a missing version header", async () => {
  await withProduct(async (family) => {
    const seen = new Observation("undefined method");
    const answer = await seen.get(family, "/streams/notes/records/n1", { method: "PATCH", token: "t", observeVersion: true });
    assert.equal(answer.status, 404);
  });
});

test("the same answer to a method Core does define is still a stop on the version rule", async () => {
  await withProduct(async (family) => {
    const seen = new Observation("defined method");
    await assert.rejects(
      seen.get(family, "/streams/notes/records/n1", { method: "DELETE", token: "t" }),
      (error: unknown) => error instanceof CaseStop
    );
  });
});
