// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The statements of the owner's final review, read from the regions the kit's `show` task captured and tagged with the
// facet the kit says each wording states. Protected risk: a review that shows statements reaches the cases with none (so a
// case says the fixture is missing), or a statement is tagged with a facet the kit did not declare.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type DisclosureDeclaration, disclosureStatementsOf } from "../src/harness/families/flip-auth-disclosure.ts";

const declaration: DisclosureDeclaration = {
  regions: ["held", "onward"],
  language: "en",
  facets: {
    "deletion-any-time": ["ask for deletion at any time"],
    "keep-use-for-purpose": ["may keep using the data it received for the approved purpose"],
  },
};

describe("the statements read from the final review", () => {
  it("splits a captured region into sentences and tags each with the facet its wording states", () => {
    const statements = disclosureStatementsOf(declaration, {
      held: {
        found: true,
        text: "After this access ends, the app may keep using the data it received for the approved purpose, unless you ask for deletion.\nYou can ask for deletion at any time while the app may hold the data.\nSomething else entirely.",
      },
      onward: { found: false },
    });
    assert.deepEqual(statements?.map(({ facet, language }) => [facet, language]), [
      ["keep-use-for-purpose", "en"],
      ["deletion-any-time", "en"],
      [undefined, "en"],
    ]);
  });

  it("tags a kit-listed statement as deployer-template evidence", () => {
    const text = "You can ask for deletion at any time.";
    const statements = disclosureStatementsOf(declaration, { held: { found: true, text } }, {
      language: "en", accepted: { "deletion-any-time": [text] }, contradicting: {},
      preventionClaims: [], nonPreventionClaims: [], retention: [],
    });
    assert.equal(statements?.[0]?.recognisedBy, "deployer-template");
    assert.deepEqual(statements?.[0]?.tested, [text]);
  });

  it("reports an observed absence as an empty list when the page was read and no region was shown", () => {
    assert.deepEqual(disclosureStatementsOf(declaration, { held: { found: false } }), []);
  });

  it("reports nothing read when the show task captured nothing", () => {
    assert.equal(disclosureStatementsOf(declaration, undefined), undefined);
  });
});
