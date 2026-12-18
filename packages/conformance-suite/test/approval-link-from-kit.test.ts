// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's retained record of what a grant approved, read by the suite through the kit's `grantConsent` route.
// Protected risk: a link the product did not give (another grant's, a digest that is not a digest, a refused read)
// taken as the grant's own, or the owner's credential sent anywhere but the product.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { approvalLinkFromKit } from "../src/harness/seed/approval-link.ts";
import { OWNER_TOKEN, runFor } from "./fixtures/kit-stand-in.ts";

const DIGEST = "a".repeat(64);
type Fault = "none" | "other-grant" | "short-digest" | "refused" | "bad-minimum";

async function product(fault: Fault) {
  const seen: { url: string | undefined; authorization: string | undefined }[] = [];
  const server = createServer((incoming, outgoing) => {
    seen.push({ url: incoming.url, authorization: incoming.headers.authorization });
    const grantId = new URL(incoming.url ?? "/", "http://x").searchParams.get("grant_id");
    if (fault === "refused") return outgoing.writeHead(404).end("{}");
    outgoing.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        grant_id: fault === "other-grant" ? "grt_other" : grantId,
        requestDigest: DIGEST,
        reviewDigest: fault === "short-digest" ? "abc" : "b".repeat(64),
        approvedMinimum: fault === "bad-minimum" ? [{ stream: "s", requiredFields: "id", window: null }] : [{ stream: "notes", requiredFields: ["id"], window: { type: "date-time", since: "2026-01-01T00:00:00Z", until: "2026-02-01T00:00:00Z" } }],
      })
    );
    return undefined;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const run: KitRun = { ...base, parameters: { ...base.parameters, routes: { ...base.parameters.routes, grantConsent: { method: "GET", url: "{as}/owner/grants/consent?grant_id={grantId}", as: "owner" } } } };
  return { run, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("the approval link read through the kit's route", () => {
  it("returns the digests and the approved minimum the product gave, read with the owner's credential", async () => {
    const p = await product("none");
    try {
      const link = await approvalLinkFromKit(p.run)?.("grt_1");
      assert.equal(link?.requestDigest, DIGEST);
      assert.equal(link?.reviewDigest, "b".repeat(64));
      assert.deepEqual(link?.approvedMinimum?.[0]?.requiredFields, ["id"]);
      assert.deepEqual(p.seen, [{ url: "/owner/grants/consent?grant_id=grt_1", authorization: `Bearer ${OWNER_TOKEN}` }]);
    } finally {
      await p.close();
    }
  });

  for (const fault of ["other-grant", "short-digest", "refused", "bad-minimum"] as const) {
    it(`broken twin: an answer with a ${fault} fault reads as no link`, async () => {
      const p = await product(fault);
      try {
        assert.equal(await approvalLinkFromKit(p.run)?.("grt_1"), null);
      } finally {
        await p.close();
      }
    });
  }

  it("reads with a run made afresh for each read, and gives no member for a kit without the route", async () => {
    const p = await product("none");
    try {
      let made = 0;
      const read = approvalLinkFromKit(p.run, () => {
        made += 1;
        return Promise.resolve(p.run);
      });
      await read?.("grt_1");
      await read?.("grt_2");
      assert.equal(made, 2);
      assert.equal(approvalLinkFromKit(runFor("http://127.0.0.1:1")), undefined);
    } finally {
      await p.close();
    }
  });

  it("reads with the owner credential minted for the grant's source, not the default source", async () => {
    const minted: string[] = [];
    const server = createServer((incoming, outgoing) => {
      let body = "";
      incoming.on("data", (chunk) => {
        body += chunk;
      });
      incoming.on("end", () => {
        if (incoming.url === "/owner/token") {
          const source = (JSON.parse(body) as { source_id: string }).source_id;
          minted.push(source);
          return outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: `tok-${source}` }));
        }
        const grantId = new URL(incoming.url ?? "/", "http://x").searchParams.get("grant_id");
        if (incoming.headers.authorization !== "Bearer tok-sel") return outgoing.writeHead(401).end("{}");
        return outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ grant_id: grantId, requestDigest: DIGEST, reviewDigest: "b".repeat(64), approvedMinimum: null }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const base = runFor(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const run: KitRun = {
        ...base,
        parameters: {
          ...base.parameters,
          routes: {
            ...base.parameters.routes,
            ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}" }, returns: { token: "$.access_token" } },
            grantConsent: { method: "GET", url: "{as}/owner/grants/consent?grant_id={grantId}", as: "owner" },
          },
        },
      };
      assert.equal((await approvalLinkFromKit(run, undefined, "sel")?.("grt_1"))?.requestDigest, DIGEST);
      assert.deepEqual(minted, ["sel"]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
