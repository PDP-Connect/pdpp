// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case asks for "the client in state X"; it does not change one client's identity between reviews.

import assert from "node:assert/strict";
import { it } from "node:test";
import { identityClientMember } from "../src/harness/families/authorization-kit-members.ts";
import { identityNamesFor } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";

const NAMES = { binding: "B", registration: "R", statement: "S" };

it("a state carries exactly the name sources it lists", () => {
  assert.deepEqual(identityNamesFor({ sources: [], trusted: false }, NAMES), {});
  assert.deepEqual(identityNamesFor({ sources: ["registration"], trusted: true }, NAMES), { registration: "R" });
  assert.deepEqual(identityNamesFor({ sources: ["binding", "statement"], trusted: false }, NAMES), {
    binding: "B",
    statement: "S",
  });
});

it("the stand-in returns the client with the names of the state asked for", async () => {
  const { controls, client } = createAuthorizationStandIn();
  assert.ok(controls?.identityClient);
  const bare = await controls.identityClient({ sources: [], trusted: false });
  const named = await controls.identityClient({ sources: ["registration"], trusted: true });
  assert.equal(bare?.id, client.id);
  assert.deepEqual(bare?.names, {});
  assert.equal(named?.redirectUri, client.redirectUri);
  assert.deepEqual(named?.names, { registration: "Local registration" });
});

it("the state with no name source and no trust is the kit's declared client, else the suite's own", async () => {
  const main = { id: "suite_main", redirectUri: "https://suite.example/cb" };
  const declared = [{ clientId: "music_recommendations", sources: [], trusted: false, redirectUri: "https://app.example.com/callback" }];
  const state = { sources: [], trusted: false } as const;
  const viaKit = await identityClientMember(declared, main)(state);
  assert.equal(viaKit?.id, "music_recommendations");
  assert.equal(viaKit?.redirectUri, "https://app.example.com/callback");
  assert.equal((await identityClientMember(undefined, main)(state))?.id, "suite_main");
});
