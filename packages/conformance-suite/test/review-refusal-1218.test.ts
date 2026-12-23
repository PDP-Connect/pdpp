// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A consent page maps a request the product refused by name to one generic message. When the owner's pages stop on a request
// that lists several accounts of one stream, the suite reads the review through the kit's route and takes the product's own
// registered error code. Protected risk: a product that does not offer a grant over two accounts (Core does not oblige it)
// is judged on a page failure of the kit's, not on its own typed refusal, so the case is never decided.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { listsSeveralAccounts, reviewRefusalAfterPage, sessionIdOfPage, sessionOfRequestUrl } from "../src/harness/journey/review-refusal.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";

const pick = (instanceIds: readonly string[]) => [{ name: "notes", fields: ["id"], instanceIds }];

async function withProduct(reply: { status: number; body: unknown }, then: (run: KitRun) => Promise<void>) {
  const requested: string[] = [];
  const server = createServer((request, response) => {
    requested.push(request.url ?? "");
    response.writeHead(reply.status, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const run = {
      bases: { app: origin },
      multiInstance: true,
      secrets: {},
      parameters: { routes: { reviewRead: { method: "GET", url: "{app}/api/review/{sessionId}", as: "none" } }, origins: { app: origin } },
    } as unknown as KitRun;
    await then(run);
  } finally {
    server.close();
  }
  return requested;
}

describe("reading a refused request back through the review route", () => {
  it("takes the session from the page path and the product's code from the review", async () => {
    assert.equal(sessionIdOfPage("/data-access-requests/abcDEF123456"), "abcDEF123456");
    assert.equal(sessionIdOfPage("/x"), undefined);
    assert.equal(listsSeveralAccounts(pick(["a", "b"])), true);
    assert.equal(listsSeveralAccounts(pick(["a"])), false);
    const requested = await withProduct({ status: 400, body: { error: { code: "unsupported_instance_fan_in", message: "no" } } }, async (run) => {
      const answer = await reviewRefusalAfterPage({ run, selection: pick(["a", "b"]), pagePath: "/data-access-requests/abcDEF123456", session: undefined });
      assert.equal(answer?.errorCode, "unsupported_instance_fan_in");
    });
    assert.deepEqual(requested, ["/api/review/abcDEF123456"]);
  });

  it("asks nothing for a request that names one account, and says nothing for a reply without a registered code", async () => {
    const requested = await withProduct({ status: 400, body: { error: { code: "unsupported_instance_fan_in" } } }, async (run) => {
      assert.equal(await reviewRefusalAfterPage({ run, selection: pick(["a"]), pagePath: "/data-access-requests/abcDEF123456", session: undefined }), undefined);
    });
    assert.deepEqual(requested, []);
    await withProduct({ status: 404, body: { error: { code: "session_not_found" } } }, async (run) => {
      assert.equal(await reviewRefusalAfterPage({ run, selection: pick(["a", "b"]), pagePath: "/data-access-requests/abcDEF123456", session: undefined }), undefined);
    });
    await withProduct({ status: 400, body: { message: "Request could not be completed" } }, async (run) => {
      assert.equal(await reviewRefusalAfterPage({ run, selection: pick(["a", "b"]), pagePath: "/data-access-requests/abcDEF123456", session: undefined }), undefined);
    });
  });
});

describe("the session the browser's own review request names", () => {
  it("is read against the kit's review address, ignoring the query", () => {
    const run = { bases: { app: "http://x" }, secrets: {}, parameters: { addresses: { reviewEntry: "{app}/api/pdpp-consent/{sessionId}/review" } } } as unknown as KitRun;
    assert.equal(sessionOfRequestUrl(run, "http://x/api/pdpp-consent/abc123XYZ/review?choices=1"), "abc123XYZ");
    assert.equal(sessionOfRequestUrl(run, "http://x/pdpp/authorize?request_uri=u"), undefined);
  });

  it("is used over the page path, and the owner-facing service's invalid_request with the server's message is the fan-in refusal", async () => {
    const requested = await withProduct(
      { status: 400, body: { error: "invalid_request", error_description: "Select one connection per stream" } },
      async (run) => {
        const answer = await reviewRefusalAfterPage({ run, selection: pick(["a", "b"]), pagePath: "/pdpp/authorize", observedSessions: ["sess-12345678"], session: undefined });
        assert.equal(answer?.errorCode, "unsupported_instance_fan_in");
      }
    );
    assert.deepEqual(requested, ["/api/review/sess-12345678"]);
    await withProduct({ status: 400, body: { error: "invalid_request", error_description: "Something else" } }, async (run) => {
      assert.equal(await reviewRefusalAfterPage({ run, selection: pick(["a", "b"]), pagePath: undefined, observedSessions: ["sess-12345678"], session: undefined }), undefined);
    });
  });
});
