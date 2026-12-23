// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The two stream floors the owner approval binds, read back from the product's own stream metadata.
//
// Protected risk: the floor case compares the retained declaration with the suite's own copy; a read built from that copy
// would pass without the product having kept the floors.

import assert from "node:assert/strict";
import { test } from "node:test";
import { declarationFacts } from "../src/harness/seed/declaration-facts.ts";
import { DECLARATION_SELECTION_FIXTURE, SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";

const meta = (name: string, primary: string[], required: string[]) => ({ object: "stream_metadata", name, primary_key: primary, schema: { required } });

test("the floor read names each stream's key and required fields as the product served them without claiming an observed revision", async () => {
  const { stream, primaryKey, required } = DECLARATION_SELECTION_FIXTURE.fieldFloor;
  const read = async (name: string) =>
    name === SELECTION_FIXTURE.stream ? meta(name, [SELECTION_FIXTURE.floor], [SELECTION_FIXTURE.floor]) : name === stream ? meta(name, [...primaryKey], [...required]) : undefined;
  const facts = await declarationFacts(read, { declaration_version: SELECTION_FIXTURE.revision });
  const got = await facts.readTwoStreamFloorDeclaration?.();
  assert.equal(got?.revision, undefined, "a submitted label is not an observed AS revision");
  assert.deepEqual(got?.streams.map((row) => [row.name, row.primaryKey, row.required]), [
    [SELECTION_FIXTURE.stream, [SELECTION_FIXTURE.floor], [SELECTION_FIXTURE.floor]],
    [stream, [...primaryKey], [...required]],
  ]);
});

test("a stream the product does not serve gives no floor read", async () => {
  const facts = await declarationFacts(async () => undefined, { declaration_version: SELECTION_FIXTURE.revision });
  assert.equal(facts.readTwoStreamFloorDeclaration, undefined);
});
