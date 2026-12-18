// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner-expansion fixture the suite seeds: a parent with related records in the same instance, one in another
// instance, a has-many and a has-one relation, and a declared relation that is not expandable.
//
// Protected risk: the expansion cases stop "not run" (or credit a product) because the seed never carried a parent
// with related records on both sides of the instance line.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resourceData } from "../src/harness/standins/resources-data.ts";
import { producerKept } from "../src/tests/resource-family-producer.ts";

describe("the owner-expansion seed", () => {
  const data = resourceData();
  const stream = data.streamFixtures.find((s) => s.name === data.expansion.stream);

  it("declares a has-many and a has-one relation as expandable and one structural relation that is not", () => {
    const declared = data.declared[data.expansion.stream] as unknown as { relationships?: { name: string }[]; query?: { expand?: { name: string }[] } };
    const expandable = (declared.query?.expand ?? []).map((e) => e.name);
    const relationships = (declared.relationships ?? []).map((r) => r.name);
    assert.ok([data.expansion.many, data.expansion.one, data.expansion.structuralOnly].every((n) => relationships.includes(n)));
    assert.ok(expandable.includes(data.expansion.many) && expandable.includes(data.expansion.one));
    assert.ok(!expandable.includes(data.expansion.structuralOnly));
  });

  it("seeds related records for the parent in the same instance and in the other one", () => {
    const records = data.initialRecords().filter((r) => r.stream === data.expansion.many);
    for (const id of [...data.expansion.sameInstance, data.expansion.otherInstance]) assert.ok(records.some((r) => r.id === id), `related ${id} seeded`);
    const instanceOf = (id: string) => records.find((r) => r.id === id)?.instance_id;
    assert.notEqual(instanceOf(data.expansion.sameInstance[0]!), instanceOf(data.expansion.otherInstance));
  });
});

describe("producerKept", () => {
  it("is false for a failed ingest and for an owner the suite cannot read as", async () => {
    const family = { ownerToken: undefined } as never;
    const record = { key: "k", data: { id: "k" } };
    assert.equal(await producerKept(family, "s", "i", { status: 400 } as never, record), false);
    assert.equal(await producerKept(family, "s", "i", { status: 200 } as never, record), false);
  });
});
