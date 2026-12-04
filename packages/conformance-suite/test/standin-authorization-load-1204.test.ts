// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Loading a clean persisted authorization state must leave the stand-in as a fresh server:
// the grants the owner approved, the election, the declaration revision, the second instance
// and the eligibility the earlier session set must not survive the load.

import assert from "node:assert/strict";
import { it } from "node:test";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { issue } from "../src/tests/authorization-family-grants.ts";
import { record, selection } from "../src/tests/authorization-family-support.ts";

const CLEAN = { version: "0.1", grants: [] };

it("loading a clean state forgets who was granted, so an identifier election can change again", async () => {
  const family = createAuthorizationStandIn();
  const { controls } = family;
  assert.ok(controls);
  await issue(family, selection());
  assert.equal(await controls.setIdentifierElection(family.client.id, "chosen"), false, "refused once granted");
  assert.equal(await controls.loadAuthorizationState(CLEAN), true);
  assert.equal(await controls.setIdentifierElection(family.client.id, "chosen"), true, "no grant after reload");
});

it("loading a clean state restores the original declaration, instance set and eligibility", async () => {
  const family = createAuthorizationStandIn();
  const { controls } = family;
  assert.ok(controls);
  const first = await issue(family, selection());
  const original = record(first.grant.source_declaration).version;
  const instances = JSON.stringify(first.grant.streams);
  await controls.publishNextDeclaration();
  await controls.setSecondInstance();
  await controls.setEligibility("no-instance");
  assert.equal(await controls.loadAuthorizationState(CLEAN), true);
  const after = await issue(family, selection());
  assert.equal(record(after.grant.source_declaration).version, original);
  assert.equal(JSON.stringify(after.grant.streams), instances);
});
