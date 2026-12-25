// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import {
  projectSchemaCompactView,
  projectSchemaStreamScope,
} from "../../reference-operations-sandbox/src/operations/rs-schema-get/compact-view.ts";
import { validateResponse } from "../src/index.ts";

const usable = { declared: true, usable: true };
const unusable = { declared: false, usable: false };
const connectorId = "https://registry.pdpp.org/connectors/gmail";

const messages = {
  cursor_field: "sent_at",
  expand_capabilities: [
    {
      cardinality: "has_many",
      child_parent_key_field: "message_id",
      default_limit: 10,
      foreign_key: "message_id",
      granted: true,
      max_limit: 50,
      name: "attachments",
      relation: "attachments",
      stream: "attachments",
      target_stream: "attachments",
      usable: true,
    },
  ],
  field_capabilities: {
    subject: {
      aggregation: {
        count_distinct: unusable,
        group_by: unusable,
        group_by_time: unusable,
        max: unusable,
        min: unusable,
        sum: unusable,
      },
      exact_filter: usable,
      granted: true,
      lexical_search: usable,
      schema: { type: "string" },
      semantic_search: unusable,
    },
  },
  granted_connections: [{ connection_id: "cin_1", display_name: "Personal" }],
  name: "messages",
  object: "stream_metadata" as const,
  primary_key: ["id"],
  query: { search: { lexical_fields: ["subject"], semantic_fields: ["snippet"] } },
  schema: { type: "object" },
};

const attachments = {
  expand_capabilities: [],
  field_capabilities: {},
  granted_connections: [],
  name: "attachments",
  object: "stream_metadata" as const,
};

const full = {
  bearer: { scope: "owner", token_kind: "owner" },
  connectors: [
    {
      connector_id: connectorId,
      connector_key: connectorId,
      object: "connector" as const,
      source: { id: connectorId, kind: "connector" as const },
      stream_count: 2,
      streams: [messages, attachments],
    },
  ],
  links: { self: "/v1/schema" },
  meta: { count: { kind: "none" }, warnings: [] },
  object: "schema" as const,
};

const compact = projectSchemaCompactView(full);
const accepts = (body: unknown) => validateResponse("getSchema", { body, status: 200 }).ok;

test("getSchema accepts the full, scoped, and compact responses", () => {
  assert.equal(accepts(full), true);
  assert.equal(accepts(projectSchemaStreamScope(full, { stream: "messages" })), true);
  assert.equal(accepts(compact), true);
});

test("getSchema does not accept a compact stream in a full response", () => {
  const { detail: _detail, ...unmarked } = compact;
  assert.equal(accepts(unmarked), false);
});

test("getSchema rejects undeclared members", () => {
  const [connector] = full.connectors;
  for (const body of [
    { ...full, undeclared: true },
    { ...compact, undeclared: true },
    { ...full, connectors: [{ ...connector, undeclared: true }] },
    {
      ...full,
      connectors: [{ ...connector, streams: [{ ...messages, query: { search: { undeclared: [] } } }] }],
    },
  ]) {
    assert.equal(accepts(body), false);
  }
});
