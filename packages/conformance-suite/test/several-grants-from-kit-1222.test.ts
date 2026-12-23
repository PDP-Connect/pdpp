// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { expandCommands, ownerLists } from "../src/harness/browser/owner-pages.ts";
import { detailOutcomes, reviewsSeveralDetails } from "../src/harness/families/several-grants-from-kit.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";

const detail = (...names: string[]) => ({ source: { id: "s" }, streams: names.map((name) => ({ name })) });
const element = (id: string, ...names: string[]) => ({ type: "https://pdpp.dev/data-access", grant: { grant_id: id, streams: names.map((name) => ({ name })) } });
const DECLINE = ["each", "decision.declineDetails", "d", [["uncheck", "css", "input[value='{d.index}']"]]] as const;

describe("a request with several details on the product's own page", () => {
  it("gives each grant of the reply to the detail that asked for its streams", () => {
    const both = [{ detail: detail("a"), approve: true }, { detail: detail("b"), approve: true }];
    assert.deepEqual(detailOutcomes(both, [element("g2", "b"), element("g1", "a")])?.map(({ grantIds }) => grantIds), [["g1"], ["g2"]]);
    const alike = [{ detail: detail("a"), approve: true }, { detail: detail("a"), approve: true }];
    assert.deepEqual(detailOutcomes(alike, [element("g1", "a"), element("g2", "a")])?.map(({ grantIds }) => grantIds), [["g1"], ["g2"]]);
  });

  it("reports a grant issued for a declined detail, and an approved detail the reply leaves out", () => {
    const mixed = [{ detail: detail("a"), approve: true }, { detail: detail("b"), approve: false }];
    assert.deepEqual(detailOutcomes(mixed, [element("g2", "b")]), [
      { detailIndex: 0, decision: "approved", grantIds: [], codeIssued: false },
      { detailIndex: 1, decision: "declined", grantIds: ["g2"], codeIssued: true },
    ]);
  });

  it("settles nothing when the reply cannot be matched to the request", () => {
    assert.equal(detailOutcomes([{ detail: detail("a"), approve: true }, { detail: detail("a"), approve: false }], [element("g1", "a")]), null);
    assert.equal(detailOutcomes([{ detail: detail("a"), approve: true }], [element("g1", "z")]), null);
    assert.equal(detailOutcomes([{ detail: detail("a"), approve: true }], [{ grant: { streams: [{ name: "a" }] } }]), null);
  });

  it("is offered only by a kit whose approve task declines single details, and every other case declines none", () => {
    const kit = (task: string) => ({ parameters: { pages: [{ task, match: "{as}/consent?*", commands: [DECLINE] }] } }) as unknown as KitRun;
    assert.equal(reviewsSeveralDetails(kit("approve")), true);
    assert.equal(reviewsSeveralDetails(kit("deny")), false);
    assert.deepEqual(expandCommands([DECLINE], ownerLists()), []);
    assert.deepEqual(expandCommands([DECLINE], ownerLists({ "decision.declineDetails": [{ index: "1" }] })), [["uncheck", "css", "input[value='1']"]]);
  });
});
