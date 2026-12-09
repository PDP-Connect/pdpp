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
const SPARSE_STREAM = stream({
  fields: ["id", "name"],
  expectedOwnerMetadata: { schemaRequired: ["id"] },
} as never);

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
      streams: [stream({ primaryKey: ["a", "b"], expectedCompoundKey: ["x", "y"] })],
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
    const result = await drive("RS-1/owner-sparse-fields-keep-required-fields", () => NOT_A_LIST, {
      adapter: OWNER,
      streams: [SPARSE_STREAM],
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
  });
  it("leaves a decoded list that carries no required field Not verified", async () => {
    const result = await drive(
      "RS-1/owner-sparse-fields-keep-required-fields",
      () => ({ status: 200, body: { object: "list", data: [], has_more: false } }),
      { adapter: OWNER, streams: [SPARSE_STREAM] }
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  });
});
