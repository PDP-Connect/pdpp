// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import { validateResponse } from "../src/index.ts";

const connections = [{ connection_id: "cin_1", display_name: "Personal" }];

const envelope = {
  bearer: { scope: "owner", token_kind: "owner" },
  links: { self: "/v1/schema" },
  meta: { count: { kind: "none" }, warnings: [] },
  object: "schema",
};

const connector = {
  connector_id: "https://registry.pdpp.org/connectors/gmail",
  connector_key: "https://registry.pdpp.org/connectors/gmail",
  object: "connector",
  source: { id: "https://registry.pdpp.org/connectors/gmail", kind: "connector" },
  stream_count: 1,
};

const stream = {
  expand_capabilities: [],
  field_capabilities: {},
  name: "messages",
  object: "stream_metadata",
  query: { search: { lexical_fields: ["subject"], semantic_fields: ["snippet"] } },
};

const full = {
  ...envelope,
  connectors: [{ ...connector, streams: [{ ...stream, granted_connections: connections }] }],
};

const compact = {
  ...envelope,
  connector_count: 1,
  connectors: [{ ...connector, granted_connections: connections, streams: [stream] }],
  detail: "compact",
  links: { self: "/v1/schema?view=compact" },
  stream_count: 1,
};

for (const [label, body] of Object.entries({ compact, full })) {
  test(`getSchema accepts the ${label} schema response`, () => {
    assert.deepEqual(validateResponse("getSchema", { body, status: 200 }), { ok: true, skipped: false });
  });
}

test("getSchema still rejects undeclared members", () => {
  for (const body of [
    { ...full, undeclared: true },
    { ...full, connectors: [{ ...full.connectors[0], undeclared: true }] },
    {
      ...full,
      connectors: [{ ...connector, streams: [{ ...stream, query: { search: { undeclared: [] } } }] }],
    },
  ]) {
    assert.equal(validateResponse("getSchema", { body, status: 200 }).ok, false);
  }
});
