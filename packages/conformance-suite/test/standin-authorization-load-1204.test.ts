// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Loading a clean persisted authorization state must leave the stand-in as a fresh server:
// the grants the owner approved, the election, the declaration revision, the second instance
// and the eligibility the earlier session set must not survive the load.

import assert from "node:assert/strict";
import { it } from "node:test";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { issue, stage } from "../src/tests/authorization-family-grants.ts";
import { record, selection } from "../src/tests/authorization-family-support.ts";

const CLEAN = { version: "0.1", grants: [] };

it("loading a clean state forgets who was granted, so an identifier election can change again", async () => {
  const family = createAuthorizationStandIn();
  const { controls } = family;
  assert.ok(controls?.setIdentifierElection);
  await issue(family, selection());
  assert.equal(await controls.setIdentifierElection?.(family.client.id, "chosen"), false, "refused once granted");
  assert.equal(await controls.loadAuthorizationState(CLEAN), true);
  assert.equal(await controls.setIdentifierElection?.(family.client.id, "chosen"), true, "no grant after reload");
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

it("loading a clean state forgets the requester identity and declaration label the earlier session set", async () => {
  const family = createAuthorizationStandIn();
  const { controls } = family;
  assert.ok(controls);
  await controls.identityClient?.({ sources: ["binding"], trusted: true });
  await controls.setDeclarationLabel("Earlier declaration label");
  const before = (await stage(family, selection())).review.shown;
  assert.equal(before?.requesterLabel, "Validated binding");
  assert.equal(before?.declarationLabel?.text, "Earlier declaration label");
  assert.equal(await controls.loadAuthorizationState(CLEAN), true);
  const after = (await stage(family, selection())).review.shown;
  assert.equal(after?.requesterLabel, family.client.id);
  assert.ok(!after?.positiveTrustIndicator);
  assert.notEqual(after?.declarationLabel?.text, "Earlier declaration label");
});

it("loading a clean state forgets which private variants the earlier session exercised", async () => {
  const family = createAuthorizationStandIn();
  const { controls } = family;
  assert.ok(controls);
  const exercised = async () => (await family.privacyReport?.())?.flatMap(({ variants }) => variants) ?? [];
  await controls.setEligibility("declaration-acceptance");
  const { review } = await stage(family, selection());
  await review.finish("approve", review.revision);
  assert.deepEqual(await exercised(), ["declaration-acceptance"]);
  assert.equal(await controls.loadAuthorizationState(CLEAN), true);
  assert.deepEqual(await exercised(), []);
});
