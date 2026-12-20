// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The co-located lifetime observation (harness/kit/local-lifetime.ts). Protected risk: S10-token-security-5 stopped for want of a
// record of whether a product used a bearer after its own `exp`; and a record that reads the product's answer wrongly.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { capturedLocalLifetime } from "../src/harness/kit/local-lifetime.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";

async function product(afterExp: number) {
  let clock = 1_000_000;
  const exp = clock / 1000 + 100;
  const server = createServer((req, res) => {
    // Only the query base answers as Core: a read sent beside it meets some other page.
    if (!req.url?.startsWith("/v1/")) {
      res.statusCode = 200;
      res.end("<html>");
      return;
    }
    res.setHeader("content-type", "application/json");
    // Core answers the version only to a request that names it.
    if (req.headers["pdpp-version"] === "0.1") res.setHeader("PDPP-Version", "0.1");
    res.statusCode = clock >= exp * 1000 ? afterExp : 200;
    res.end("{}");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const queryBase = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
  const family = {
    fixture: { cast: { instances: { first: "i1" }, streams: { primary: "s" } }, streams: [{ name: "s", requiredFields: ["id"] }] },
    grant: async () => ({ token: "tok" }),
  } as unknown as ResourcesFamily;
  const started: string[] = [];
  const observe = capturedLocalLifetime(() => family, {
    introspect: async () => ({ status: 200, body: { active: true, exp } }),
    queryBase,
    startShortLived: async () => void started.push("short"),
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
  });
  return { observe, started, close: () => new Promise<void>((done) => server.close(() => done())) };
}

describe("the co-located lifetime observation", () => {
  it("starts the product short-lived, reads in the window and past exp, and says what the product answered", async () => {
    const refused = await product(401);
    try {
      const seen = await refused.observe();
      assert.deepEqual(refused.started, ["short"]);
      assert.equal(seen?.lifetime?.use, "refused-expired-result");
      assert.equal(seen?.lifetime?.withinWindowControl, true);
      assert.equal(seen?.lifetime?.expiresAt, 1_100_000);
      assert.ok((seen?.lifetime?.decisionAt ?? 0) > (seen?.lifetime?.expiresAt ?? Number.POSITIVE_INFINITY));
    } finally {
      await refused.close();
    }
  });

  it("records a bearer served after its exp as the used original result (broken twin)", async () => {
    const served = await product(200);
    try {
      assert.equal((await served.observe())?.lifetime?.use, "used-original-result");
    } finally {
      await served.close();
    }
  });
});
