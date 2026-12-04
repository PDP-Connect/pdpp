// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization-result stand-in must model a conforming client: a token whose
// authorization_details holds a non-object member beside a valid data-access grant
// keeps the valid grant (initial issuance and refresh) rather than failing on the bad sibling.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import { openResultReaderWith } from "../src/harness/standins/client-readers.ts";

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

async function withToken(details: unknown[], run: (url: string) => Promise<void>) {
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") {
      res.end(JSON.stringify({ access_token: "t", refresh_token: "r", authorization_details: details }));
    } else {
      res.end(JSON.stringify({ data: [] }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
  }
}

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
