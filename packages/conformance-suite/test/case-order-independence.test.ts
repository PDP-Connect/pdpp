// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import type { StreamFixture } from "../src/targets/self-test-server.ts";

const earlierStream: StreamFixture = {
  name: "single_instance_owner_read",
  fields: ["id", "label"],
  fieldTypes: { id: "string", label: "string" },
  primaryKey: ["id"],
  semantics: "mutable_state",
  records: [{ id: "earlier", label: "Original shared record" }],
};

// No server is started. The fixture's unused token slot is just an inert string.
class InertFixtureAdapter extends SelfTestAdapter {
  override ownerToken(): Promise<string> {
    return Promise.resolve("unused-fixture-marker");
  }
}

test("the bundled single-instance owner control does not reuse shared mutable records", async () => {
  const afterEarlierCase = new InertFixtureAdapter([earlierStream]);
  const alone = new InertFixtureAdapter([earlierStream]);
  assert.equal(
    await afterEarlierCase.writeRecordField(earlierStream.name, "earlier", "label", "Changed by an earlier case"),
    true
  );

  const ordered = await afterEarlierCase.singleInstanceOwnerReadFixture();
  const isolated = await alone.singleInstanceOwnerReadFixture();
  assert.ok(ordered && isolated);
  assert.notEqual(ordered.stream, earlierStream.name, "the comparison must use its own seeded record");
  assert.equal(ordered.stream, isolated.stream);
  assert.equal(ordered.instanceId, isolated.instanceId);
  assert.deepEqual(ordered.expectedData, isolated.expectedData);
  assert.equal(typeof ordered.expectedData?.label, "string");
  assert.equal(
    await afterEarlierCase.writeRecordField(ordered.stream, ordered.id, "label", "Changed after provisioning"),
    true,
    "the advertised record exists in the stand-in's own storage"
  );
  assert.deepEqual(ordered.expectedData, isolated.expectedData, "the expected seed is independent from stored data");

  const again = await afterEarlierCase.singleInstanceOwnerReadFixture();
  assert.ok(again);
  assert.notEqual(again.stream, ordered.stream, "another invocation also receives a fresh witness");
  assert.deepEqual(again.expectedData, isolated.expectedData);
});
