// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A 200 that decodes to no list is a failed read, not a short fixture and not a record that lacks a field.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drive, R1, stream } from "./fixtures/query-surface-loopback.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const NOT_A_LIST = { status: 200, body: { object: "page" } } as const;
const OWNER = { capabilities: { ownerTokens: true }, ownerToken: () => Promise.resolve("owner") } as never;
const SPARSE_STREAM = stream({ fields: ["id", "name"] });
// The product's own owner stream metadata names the required floor; the records route answers `records`.
const METADATA = { status: 200, body: { schema: { required: ["id"], properties: { id: {}, name: {} } } } } as const;
const withMetadata = (records: { status: number; body: unknown }) => (url: URL) =>
  url.pathname.endsWith("/records") ? records : METADATA;

describe("a 200 that is no list envelope", () => {
  for (const caseId of [
    "RS-6/order-mismatched-cursor-rejected",
    "RS-6/cursor-not-accepted-as-changes-since",
    "RS-1/single-record-read",
  ]) {
    it(`fails ${caseId} instead of calling the stream too short`, async () => {
      const result = await drive(caseId, () => NOT_A_LIST);
      assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
    });
  }
  it("fails the expired-cursor case's opening session instead of reporting no record to advance", async () => {
    const result = await drive("RS-7/expired-sync-cursor-reported-as-gone", () => NOT_A_LIST, {
      adapter: { expireSyncCursor: () => Promise.resolve(), writeRecordField: () => Promise.resolve() } as never,
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
  });
  it("fails the compound-key read instead of reporting no record to derive a key from", async () => {
    const result = await drive("RS-1/compound-primary-key-canonically-encoded", () => NOT_A_LIST, {
      streams: [stream({ primaryKey: ["a", "b"] })],
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
  });
  it("still leaves a decoded list with no cursor Not verified as too short", async () => {
    const result = await drive("RS-6/cursor-not-accepted-as-changes-since", () => ({
      status: 200,
      body: { object: "list", data: [R1], has_more: false },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  });
  it("fails the owner sparse-read control instead of reporting a missing required field", async () => {
    const result = await drive("RS-1/owner-sparse-fields-keep-required-fields", withMetadata(NOT_A_LIST), {
      adapter: OWNER,
      streams: [SPARSE_STREAM],
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
  });
  it("leaves a decoded list that carries no required field Not verified", async () => {
    const result = await drive(
      "RS-1/owner-sparse-fields-keep-required-fields",
      withMetadata({ status: 200, body: { object: "list", data: [], has_more: false } }),
      { adapter: OWNER, streams: [SPARSE_STREAM] }
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  });
  it("judges the required floor from the product's metadata, not the adapter's declaration", async () => {
    const dropsId = (url: URL) =>
      url.pathname.endsWith("/records")
        ? {
            status: 200,
            body: {
              object: "list",
              has_more: false,
              data: [{ ...R1, data: url.searchParams.has("fields") ? { name: "a" } : { id: "r1", name: "a" } }],
            },
          }
        : METADATA;
    const keepsId = (url: URL) =>
      url.pathname.endsWith("/records")
        ? {
            status: 200,
            body: { object: "list", has_more: false, data: [{ ...R1, data: { id: "r1", name: "a" } }] },
          }
        : METADATA;
    // The adapter claims no required fields; the product's metadata names `id`, and the sparse read drops it.
    const noClaim = stream({ fields: ["id", "name"], expectedOwnerMetadata: { schemaRequired: [] } } as never);
    const failed = await drive("RS-1/owner-sparse-fields-keep-required-fields", dropsId, {
      adapter: OWNER,
      streams: [noClaim],
    });
    assert.equal(legacyOutcomeName(failed.outcome), "fail", JSON.stringify(failed));
    const passed = await drive("RS-1/owner-sparse-fields-keep-required-fields", keepsId, {
      adapter: OWNER,
      streams: [noClaim],
    });
    assert.equal(legacyOutcomeName(passed.outcome), "pass", JSON.stringify(passed));
  });
});
