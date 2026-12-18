// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The cases that hold RFC 9728 metadata against the deployment's issuers and profile token kinds read them from the family.
// A kit run states both through its own address and its declaration, so those cases decide on a kit run.
//
// Protected risk: 8.L2054a and 8.L2045a ending "Run the case again" on every kit run because the family never carried them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resourceFamilyFromReads, resourceStatementsOfKit } from "../src/harness/resource-family-reads.ts";

describe("what a kit states about the resource's issuers and token kinds", () => {
  it("names the kit's authorization server as the issuer inventory, without a trailing slash", () => {
    assert.deepEqual(resourceStatementsOfKit({ as: "https://p.example/pdpp/v1/" }, undefined).authorizationServerInventory, [
      "https://p.example/pdpp/v1",
    ]);
  });

  it("states no profile token kind only when the declaration answers extension-profiles false", () => {
    const answered = (answer: boolean) => ({ items: { "extension-profiles": { answer } } });
    assert.deepEqual(resourceStatementsOfKit({}, answered(false)).profileTokenKindProbes, []);
    assert.equal(resourceStatementsOfKit({}, answered(true)).profileTokenKindProbes, undefined);
    assert.equal(resourceStatementsOfKit({}, undefined).profileTokenKindProbes, undefined);
  });

  it("reaches the family the cases read", async () => {
    const family = await resourceFamilyFromReads(
      { resource: "https://p.example", queryBase: "https://p.example/v1" },
      undefined,
      {
        ...resourceStatementsOfKit({ as: "https://p.example/pdpp/v1" }, { items: { "extension-profiles": { answer: false } } }),
        fixture: () => {
          throw new Error("not read");
        },
        grant: () => {
          throw new Error("not read");
        },
      }
    );
    assert.deepEqual(family.authorizationServerInventory, ["https://p.example/pdpp/v1"]);
    assert.deepEqual(family.profileTokenKindProbes, []);
  });
});
