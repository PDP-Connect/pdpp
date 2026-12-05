// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The synthetic client does not report a sync complete on a response that lacks the Section 8
// list envelope,.
//
// Protected risk: a stand-in that accepts a malformed success reports a completed sync, so a case
// proven against it never discriminates a server that omits the envelope members Core requires.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CoreClientFixture } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { FIXTURE_SELECTION } from "../src/harness/client-oauth.ts";

const STREAM = FIXTURE_SELECTION.streams[0]?.name ?? "";

async function syncWith(body: unknown) {
  const client = await createPdppClientUnderTest();
  const fixture = client.fixture as unknown as CoreClientFixture;
  try {
    const authorized = await client.authorize(FIXTURE_SELECTION);
    assert.equal(authorized.ok, true);
    fixture.configureFault((request) =>
      request.path === `/v1/streams/${STREAM}/records`
        ? { status: 200, body, headers: { "PDPP-Version": "0.1" } }
        : undefined
    );
    return { result: await client.syncOnce(STREAM), stored: (await client.storedCopy?.(STREAM)) ?? [] };
  } finally {
    await fixture.close();
  }
}

describe("a synchronized stream is reported complete only on a Section 8 list envelope", () => {
  const terminal = { object: "list", data: [], has_more: false, next_changes_since: "cs_token" };
  it("accepts a well-formed terminal page", async () => {
    const { result } = await syncWith(terminal);
    assert.equal(result.ok, true);
  });
  for (const [label, body] of [
    ["data only", { data: [] }],
    ["no has_more", { object: "list", data: [], next_changes_since: "cs_token" }],
    ["non-boolean has_more", { object: "list", data: [], has_more: "false", next_changes_since: "cs_token" }],
    ["no next_changes_since on the terminal page", { object: "list", data: [], has_more: false }],
    ["no object member", { data: [], has_more: false, next_changes_since: "cs_token" }],
    ["data not an array", { object: "list", data: {}, has_more: false, next_changes_since: "cs_token" }],
    ["a bare string", "ok"],
  ] as const) {
    it(`refuses ${label}`, async () => {
      const { result, stored } = await syncWith(body);
      assert.equal(result.ok, false);
      assert.deepEqual(stored, []);
    });
  }
});

describe("a record read is reported successful only on a JSON object", () => {
  it("refuses a 2xx answer that is not a JSON object", async () => {
    const client = await createPdppClientUnderTest();
    const fixture = client.fixture as unknown as CoreClientFixture;
    try {
      assert.equal((await client.authorize(FIXTURE_SELECTION)).ok, true);
      fixture.configureFault((request) =>
        request.path === `/v1/streams/${STREAM}/records`
          ? { status: 200, body: undefined, headers: { "PDPP-Version": "0.1", "Content-Type": "text/plain" } }
          : undefined
      );
      assert.equal((await client.readPage(STREAM)).ok, false);
    } finally {
      await fixture.close();
    }
  });
});
