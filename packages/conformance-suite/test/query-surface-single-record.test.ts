// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-1: the single-record read case reports an ordinary list read that was refused.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Reply } from "./fixtures/query-surface-loopback.ts";
import { drive, R1, stream } from "./fixtures/query-surface-loopback.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SERVER_ERROR: Reply = { status: 500, body: { error: { code: "server_error" } } };

describe("RS-1 single record read: an unreadable list is a failure", () => {
  it("fails when the list read is refused", async () => {
    assert.equal(legacyOutcomeName((await drive("RS-1/single-record-read", () => SERVER_ERROR)).outcome), "fail");
  });
  it("is Not verified when the list is an empty page", async () => {
    const result = await drive("RS-1/single-record-read", () => ({
      status: 200,
      body: { object: "list", data: [], has_more: false },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
});

const PROBE = "pdpp-conformance-no-such-record";
const record = (id: string, data: unknown = R1.data) => ({ ...R1, id, data });
const list = (...data: unknown[]) => ({ status: 200, body: { object: "list", data, has_more: false } });

describe("RS-1 single record read: the probe id is a guess", () => {
  const run = (
    probe: Reply,
    scan: Reply,
    single: (id: string) => Reply = (id) => ({ status: 200, body: record(id) })
  ) =>
    drive("RS-1/single-record-read", (url) => {
      if (url.pathname.endsWith("/records")) {
        return url.searchParams.get("limit") === "1" ? list(R1) : scan;
      }
      return url.pathname.endsWith(PROBE) ? probe : single("r1");
    });
  const NOT_FOUND: Reply = { status: 404, body: { error: { code: "not_found" } } };

  it("passes a 404 for an id the scan shows absent", async () => {
    assert.equal(legacyOutcomeName((await run(NOT_FOUND, list(R1))).outcome), "pass");
  });
  it("is not credited a 404 for an id the instance holds", async () => {
    const held = list(R1, record(PROBE));
    assert.equal(legacyOutcomeName((await run(NOT_FOUND, held)).outcome), "not-verified");
  });
  it("fails a 400 directly, even when the stream cannot be scanned", async () => {
    const bad: Reply = { status: 400, body: { error: { code: "invalid_request" } } };
    assert.equal(legacyOutcomeName((await run(bad, SERVER_ERROR)).outcome), "fail");
  });
  it("fails a 200 for an id the scan shows absent", async () => {
    assert.equal(legacyOutcomeName((await run({ status: 200, body: record(PROBE) }, list(R1))).outcome), "fail");
  });
  it("is not decided by a 404 when the scan cannot finish", async () => {
    assert.equal(legacyOutcomeName((await run(NOT_FOUND, SERVER_ERROR)).outcome), "not-verified");
  });
  it("compares record data regardless of key order", async () => {
    const reordered = (id: string): Reply => ({ status: 200, body: record(id, { name: "a", id: "r1" }) });
    assert.equal(legacyOutcomeName((await run(NOT_FOUND, list(R1), reordered)).outcome), "pass");
  });
});

describe("RS-1 compound key: the seeded record is looked up, not assumed first", () => {
  const key = JSON.stringify(["x", "y"]);
  const seeded = { object: "record", id: key, instance_id: "i1", stream: "items", data: { a: "x", b: "y" } };
  const decoy = { ...seeded, id: JSON.stringify(["p", "q"]), data: { a: "p", b: "q" } };
  const compound = stream({ primaryKey: ["a", "b"], expectedCompoundKey: ["x", "y"] });
  it("passes when the seeded record is not the first listed", async () => {
    const result = await drive(
      "RS-1/compound-primary-key-canonically-encoded",
      (url) => (url.pathname.endsWith("/records") ? list(decoy, seeded) : { status: 200, body: seeded }),
      { streams: [compound] }
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
  });
  it("fails when no listed record carries the seeded key", async () => {
    const result = await drive("RS-1/compound-primary-key-canonically-encoded", () => list(decoy), {
      streams: [compound],
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
  });
});
