// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An owner who keeps some fields of a stream clears the others on the page. The fields the stream declares come from the
// seeded declaration; with none given the plan clears nothing and the grant keeps every field.
//
// Protected risk: the pushed-request path planned the owner's choice with no declared fields, so the page task never
// unticked a field and the approval kept all of them (AS-53 narrowing cases approved what the owner had narrowed).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { declaredFieldsOfDeclaration, isUnplayable, planOwnerPageChoice } from "../src/harness/families/owner-page-choice.ts";

const declaration = { streams: [{ name: "items", schema: { properties: { id: {}, title: {}, note: {} } } }] };
const offered = new Set(["narrow"]);
const choice = { streams: { items: { fields: ["id", "title"] } } };

describe("the fields an owner who keeps some may clear", () => {
  it("are the declaration's fields the owner did not keep", () => {
    const plan = planOwnerPageChoice(choice, offered, declaredFieldsOfDeclaration(declaration));
    assert.ok(plan && !isUnplayable(plan));
    assert.deepEqual(plan.choice.lists["decision.dropFields"], [{ stream: "items", field: "note" }]);
  });
  it("are none when no declaration is known, so nothing is unticked", () => {
    const plan = planOwnerPageChoice(choice, offered, declaredFieldsOfDeclaration(undefined));
    assert.ok(plan && !isUnplayable(plan));
    assert.deepEqual(plan.choice.lists["decision.dropFields"], []);
  });
});
