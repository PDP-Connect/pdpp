// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization-result stand-in must model a conforming client: a token whose
// authorization_details holds a non-object member beside a valid data-access grant
// keeps the valid grant (initial issuance and refresh) rather than failing on the bad sibling.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { openRecordReaderWith, openResultReaderWith } from "../src/harness/standins/client-readers.ts";

const GRANT = {
  version: "0.1.0",
  grant_id: "grt_1",
  issued_at: "2026-04-06T15:00:00Z",
  subject: { id: "user_1" },
  client: { client_id: "app" },
  source: { kind: "connector", id: "https://registry.pdpp.dev/connectors/spotify" },
  source_declaration: { version: "2026-08-11" },
  purpose_code: "https://pdpp.dev/purpose/personalization",
  purpose_description: "Recommend",
  access_mode: "single_use",
  streams: [{ name: "top_artists", instance_ids: ["a"], fields: ["id"], required_fields: ["id"] }],
  retention: { max_duration: "P365D", on_expiry: "delete" },
  expires_at: "2027-04-06T00:00:00Z",
};
const VALID = { type: "https://pdpp.dev/data-access", grant: GRANT };

async function withToken(
  details: unknown[],
  run: (url: string) => Promise<void>,
  options: {
    readonly refreshStatus?: number;
    readonly readStatus?: number;
    readonly emptyReadBody?: boolean;
    readonly missingRefreshAccessToken?: boolean;
    readonly requireBearer?: boolean;
    readonly malformedReadBody?: boolean;
  } = {}
) {
  let tokenRequests = 0;
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") {
      tokenRequests += 1;
      res.statusCode = tokenRequests > 1 ? (options.refreshStatus ?? 200) : 200;
      res.end(
        JSON.stringify({
          ...(tokenRequests > 1 && options.missingRefreshAccessToken ? {} : { access_token: "t" }),
          refresh_token: "r",
          authorization_details: details,
        })
      );
    } else {
      res.statusCode =
        options.requireBearer && req.headers.authorization !== "Bearer t" ? 401 : (options.readStatus ?? 200);
      res.end(
        options.emptyReadBody
          ? ""
          : JSON.stringify(options.malformedReadBody ? { records: [] } : { object: "list", data: [] })
      );
    }
  });
  const { port } = await listenLoopback(server);
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await closeLoopback(server);
  }
}

it("does not accept a refresh response with a 5xx status even when it carries a token", async () => {
  await withToken(
    [VALID],
    async (fixtureUrl) => {
      const reader = await openResultReaderWith(new Set())({ fixtureUrl } as never);
      assert.ok(reader.refresh);
      assert.equal((await reader.refresh()).ok, false);
      assert.equal((await reader.readPage("top_artists")).ok, true, "the original grant remains usable");
    },
    { refreshStatus: 500 }
  );
});

it("does not accept or install a refresh response without an access token", async () => {
  await withToken(
    [VALID],
    async (fixtureUrl) => {
      const reader = await openResultReaderWith(new Set())({ fixtureUrl } as never);
      assert.ok(reader.refresh);
      assert.equal((await reader.refresh()).ok, false);
      assert.equal((await reader.readPage("top_artists")).ok, true, "the original access token remains active");
    },
    { missingRefreshAccessToken: true, requireBearer: true }
  );
});

it("returns an empty 503 as a refused read instead of throwing while decoding it", async () => {
  await withToken(
    [VALID],
    async (fixtureUrl) => {
      const reader = await openRecordReaderWith(new Set())({ fixtureUrl } as never);
      const result = await reader.readPage("top_artists");
      assert.equal(result.ok, false);
      assert.equal(result.status, 503);
    },
    { readStatus: 503, emptyReadBody: true }
  );
});

it("does not convert a malformed 200 list body into an empty successful read", async () => {
  await withToken(
    [VALID],
    async (fixtureUrl) => {
      const reader = await openRecordReaderWith(new Set())({ fixtureUrl } as never);
      const result = await reader.readPage("top_artists");
      assert.equal(result.ok, false);
      assert.equal(result.status, 200);
    },
    { malformedReadBody: true }
  );
});

for (const bad of [null, "text", 7, {}, { type: "https://pdpp.dev/data-access" }]) {
  it(`keeps the valid grant beside a malformed member ${JSON.stringify(bad)} at issuance and refresh`, async () => {
    await withToken([bad, VALID], async (fixtureUrl) => {
      const reader = await openResultReaderWith(new Set())({ fixtureUrl } as never);
      assert.equal((await reader.readPage("top_artists")).ok, true, "initial read");
      assert.equal((await reader.readPage("other")).ok, false);
      assert.ok(reader.refresh, "reader offers refresh");
      assert.equal((await reader.refresh()).ok, true, "refresh keeps the valid grant");
      assert.equal((await reader.readPage("top_artists")).ok, true, "read after refresh");
    });
  });
}
