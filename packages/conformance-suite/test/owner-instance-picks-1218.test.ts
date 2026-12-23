// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A request by selection preset names no connected account, so a product that holds several asks the owner which to share.
// The owner's page task picks the accounts the case names and presses Continue once; a request that picks none runs the same
// task with those steps left out. Protected risk: a preset grant stops on the product's "Choose which accounts" page.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { expandCommands, ownerLists, type PageCommand } from "../src/harness/browser/owner-pages.ts";
import { instancePickLists } from "../src/harness/journey/authorization-journey.ts";

const approve: PageCommand[] = [
  ["each", "decision.pickInstances", "p", [["check", "css", '[data-testid="pdpp-instance-{p.stream}-{p.instance}"]']]],
  ["each", "decision.afterPicks", "a", [["click", "css", '[data-testid="pdpp-instance-continue"]']]],
  ["click", "css", '[data-testid="pdpp-approve"]'],
];

describe("the owner picks accounts when the request names none", () => {
  it("checks each named account, presses Continue once, then approves", () => {
    const lists = ownerLists(instancePickLists([{ stream: "notes", instance: "conformance-notes:0xabc" }]));
    assert.deepEqual(expandCommands(approve, lists), [
      ["check", "css", '[data-testid="pdpp-instance-notes-conformance-notes:0xabc"]'],
      ["click", "css", '[data-testid="pdpp-instance-continue"]'],
      ["click", "css", '[data-testid="pdpp-approve"]'],
    ]);
  });

  it("leaves the pick steps out when the case picks nothing", () => {
    assert.deepEqual(expandCommands(approve, ownerLists(instancePickLists(undefined))), [["click", "css", '[data-testid="pdpp-approve"]']]);
    assert.deepEqual(expandCommands(approve, ownerLists()), [["click", "css", '[data-testid="pdpp-approve"]']]);
  });
});
