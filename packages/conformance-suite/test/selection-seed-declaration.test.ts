// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { stopOutcomeOf } from "../src/harness/case-stop.ts";
import { routeRefusal } from "../src/harness/seed/record-writes.ts";
import { selectionDescriptors } from "../src/harness/seed/selection-seed.ts";
import { KIT_SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { resourceData } from "../src/harness/standins/resources-data.ts";

test("the ordinary selection declaration requires every primary-key field", () => {
  const { streams } = selectionDescriptors();
  assert.ok(streams.length > 0);
  assert.ok(!streams.some(({ name }) => name === KIT_SELECTION_FIXTURE.emptyFloor.stream));
  for (const stream of streams) {
    for (const field of stream.primaryKey) {
      const schema = stream.properties[field];
      assert.ok(schema && typeof schema === "object" && "type" in schema, `${stream.name}/${field}`);
      assert.equal(schema.type, "string");
      assert.ok(stream.required.includes(field), `${stream.name}/${field}`);
    }
  }
});

test("a kit declaration refusal carries its status and registered code into the product reason, not its prose", () => {
  const json = { error: { code: "invalid_request", message: "Stream 'orders' has no schema properties" } };
  const reply = {
    status: 400,
    body: new Uint8Array(),
    headers: new Headers(),
    json,
    text: "",
    evidence: { request: { method: "POST", url: "<target-origin>/connectors", headers: {} },
      response: { status: 400, headers: {}, body: "" } },
  };
  const outcome = stopOutcomeOf(routeRefusal("declarationSubmit", "declaration route", reply, true));
  assert.equal(outcome.reason.code, "product-answered:declarationSubmit");
  assert.match(outcome.reason.text, /HTTP 400 \(invalid_request\)/u);
  assert.doesNotMatch(outcome.reason.text, /has no schema properties/u);
  const permission = stopOutcomeOf(routeRefusal("declarationSubmit", "declaration route", { ...reply, status: 401 }, true));
  assert.equal(permission.reason.code, "control:kit.identities");
});

test("the valid has-one cast declares its foreign key on the related stream", () => {
  const { cast, declared, streamFixtures } = resourceData();
  const parent = streamFixtures.find(({ name }) => name === cast.streams.primary);
  const related = streamFixtures.find(({ name }) => name === cast.streams.related);
  assert.ok(parent && related);
  const relation = declared[parent.name]?.relationships.find(({ cardinality }) => cardinality === "has_one");
  assert.ok(relation && typeof relation.foreign_key === "string");
  assert.equal(relation.stream, related.name);
  assert.ok(related.fields.includes(relation.foreign_key));
  assert.ok(!parent.fields.includes(relation.foreign_key));
});
