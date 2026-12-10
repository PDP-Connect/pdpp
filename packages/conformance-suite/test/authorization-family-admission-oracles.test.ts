// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bindsElectedIdentifier,
  nullableTimeDisclosureOutcome,
  refusedBothDeclarationEnums,
  sameRepresentativeBindings,
  stableElectionOutcome,
} from "../src/tests/authorization-family-admission.ts";

test("nullable-time exclusion is affirmative evidence or remains advisory", () => {
  assert.equal(
    nullableTimeDisclosureOutcome("<p>Records without a date are excluded.</p>", "date").outcome,
    "pass"
  );
  assert.equal(nullableTimeDisclosureOutcome("<p>Selected dates</p>", "date").outcome, "inconclusive");
});

test("the same exact elected identifier and client are bound without requiring a DID", () => {
  const subjectId = "https://identity.example.test/subject";
  const clientId = "https://client.example.test/metadata";
  const terms = { subjectId, clientId };
  assert.equal(bindsElectedIdentifier(subjectId, subjectId, clientId, [terms, terms, terms]), true);
  assert.equal(
    bindsElectedIdentifier(subjectId, subjectId, clientId, [terms, terms, { ...terms, clientId: "other" }]),
    false
  );
  assert.equal(bindsElectedIdentifier(subjectId, "urn:synthetic:different", clientId, [terms, terms, terms]), false);
  assert.equal(bindsElectedIdentifier(subjectId, subjectId, clientId, [terms, terms, undefined]), false);
});

test("an unarranged election is inconclusive without erasing an observed change", () => {
  assert.equal(stableElectionOutcome(["stable", "stable"]).outcome, "pass");
  assert.equal(stableElectionOutcome(["stable", "not-arranged"]).outcome, "inconclusive");
  assert.equal(stableElectionOutcome(["not-arranged", "switched"]).outcome, "fail");
});

test("only the accepted control and both enum decisions decide AS-22a", () => {
  assert.equal(refusedBothDeclarationEnums(true, [true, true, false]), true);
  assert.equal(refusedBothDeclarationEnums(false, [true, true]), false);
  assert.equal(refusedBothDeclarationEnums(true, [false, true]), false);
  assert.equal(refusedBothDeclarationEnums(true, [true, false]), false);
  assert.equal(refusedBothDeclarationEnums(true, [true]), false);
});

test("representative ordering is free but identity and capacity stay bound", () => {
  const first = { id: "a", capacity: "urn:synthetic:parent" };
  const second = { id: "b", capacity: "urn:synthetic:guard" };
  const bound = [first, second];
  assert.equal(sameRepresentativeBindings(bound, [second, first], bound), true);
  assert.equal(sameRepresentativeBindings(bound, bound, [second, first]), true);
  assert.equal(sameRepresentativeBindings(bound, bound, [first, { ...second, capacity: first.capacity }]), false);
  assert.equal(sameRepresentativeBindings(bound, [first, first], bound), false);
  assert.equal(sameRepresentativeBindings(bound, bound, [{ ...first, extra: true }, second]), false);
  assert.equal(sameRepresentativeBindings([], [], []), false);
});
