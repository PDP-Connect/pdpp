// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sync-expansion transcripts: an observed successful expansion wins over a missing sync
// control, and an undecodable relation value is not a returned relation.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SyncExpansionTranscript } from "../src/harness/sync-expansion-transcript.ts";
import { evaluateSyncExpansion } from "../src/harness/sync-expansion-transcript.ts";

const QUERY = new URL("https://rs.example/query/streams/");
const LIST = "https://rs.example/query/streams/parents/records";
const INVALID_REQUEST = { error: { code: "invalid_request", type: "invalid_request_error" } };
const PAGE = { object: "list", data: [], has_more: false, next_changes_since: "checkpoint-alias" };
const SUCCESS = {
  object: "list",
  data: [{ id: "p1", expanded: { children: [{ id: "c1" }] } }],
  has_more: false,
  next_changes_since: "checkpoint-alias",
};
const MISMATCHED_PARAMETER = /instead of the added expand\[\]/u;

const exchange = (kind: "client" | "owner", query: string, status: number, json: unknown) => ({
  request: {
    credentialAlias: `${kind}-alias`,
    credentialKind: kind,
    method: "GET",
    url: `${LIST}?${query}`,
    version: "0.1",
  },
  response: { body: typeof json === "string" ? json : JSON.stringify(json), status, version: "0.1" },
});

const SYNC = "changes_since=beginning&fields=id%2Cname";
const compare = (kind: "client" | "owner") => ({
  sync: exchange(kind, SYNC, 200, PAGE),
  withExpand: exchange(kind, `${SYNC}&expand%5B%5D=children`, 400, INVALID_REQUEST),
  withExpandLimit: exchange(kind, `${SYNC}&expand_limit%5Bchildren%5D=1`, 400, INVALID_REQUEST),
});
const transcript = (): { client: ReturnType<typeof compare>; owner: ReturnType<typeof compare> } => ({
  client: compare("client"),
  owner: compare("owner"),
});
const states = (t: SyncExpansionTranscript) =>
  evaluateSyncExpansion(t, QUERY).findings.map(({ facet, state }) => `${facet}:${state}`);

it("fails a successful expand[] trial even when its ordinary sync control body is missing", () => {
  const t = transcript();
  t.client.sync.response.body = "";
  t.client.withExpand = exchange("client", `${SYNC}&expand%5B%5D=children`, 200, SUCCESS);
  assert.ok(states(t).includes("client expand[]:violated"), states(t).join());
});

it("fails a successful expand_limit trial even when the sync control is unusable", () => {
  const t = transcript();
  t.owner.sync.response.status = 500;
  t.owner.withExpandLimit = exchange("owner", `${SYNC}&expand_limit%5Bchildren%5D=1`, 200, SUCCESS);
  assert.ok(states(t).includes("owner expand_limit[...]:violated"), states(t).join());
});

it("does not credit a refusal when the sync control is missing", () => {
  const t = transcript();
  t.client.sync.response.body = "";
  const result = states(t);
  assert.ok(!result.some((entry) => entry.startsWith("client expand") && entry.endsWith(":verified")), result.join());
});

it("fails a sync expansion trial whose decoded refusal names a different parameter", () => {
  const t = transcript();
  t.client.withExpand = exchange("client", `${SYNC}&expand%5B%5D=children`, 400, {
    ...INVALID_REQUEST,
    error: { ...INVALID_REQUEST.error, param: "limit" },
  });
  const finding = evaluateSyncExpansion(t, QUERY).findings.find(({ facet }) => facet === "client expand[]");
  assert.equal(finding?.state, "violated");
  assert.match(finding?.detail ?? "", MISMATCHED_PARAMETER);
});

it("does not fail a trial at another endpoint when the sync control is missing", () => {
  const t = transcript();
  t.client.sync.response.body = "";
  const other = exchange("client", `${SYNC}&expand%5B%5D=children`, 200, SUCCESS);
  other.request.url = other.request.url.replace("rs.example", "other.example");
  t.client.withExpand = other;
  assert.ok(!states(t).includes("client expand[]:violated"));
});

const ordinary = (relation: unknown) =>
  exchange("owner", "fields=id%2Cname&expand%5B%5D=children&expand_limit%5Bchildren%5D=1", 200, {
    object: "list",
    has_more: false,
    data: [{ id: "p1", expanded: { children: relation } }],
  });

it("does not count an undecodable relation value as a returned relation", () => {
  for (const relation of ["oops", 7, null, true, [1, "x"], [{ nope: 1 }]]) {
    const t = { ...transcript(), owner: { ...transcript().owner, ordinaryExpanded: ordinary(relation) } };
    const control = evaluateSyncExpansion(t, QUERY).findings.find(
      ({ facet }) => facet === "owner ordinary expansion control"
    );
    assert.equal(control?.state, "unobserved", JSON.stringify(relation));
  }
});

it("counts a decoded relation as returned", () => {
  const record = { object: "record", id: "c1", stream: "children", instance_id: "i", data: {} };
  for (const relation of [[record], record, [{ id: "c1" }]]) {
    const t = { ...transcript(), owner: { ...transcript().owner, ordinaryExpanded: ordinary(relation) } };
    const control = evaluateSyncExpansion(t, QUERY).findings.find(
      ({ facet }) => facet === "owner ordinary expansion control"
    );
    assert.equal(control?.state, "verified", JSON.stringify(relation));
  }
});
