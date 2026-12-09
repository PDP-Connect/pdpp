// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

async function caseResults(id: string, authorization: AuthorizationFamily) {
  const selected = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(`${id}/authorization-family-`));
  assert.ok(selected);
  const results = await runFamilyAssertions(selected, { families: { authorization } });
  return (record: string) => {
    const own = results.find(({ caseId }) => caseId.endsWith(`@${record}`));
    assert.ok(own, record);
    return own.outcome;
  };
}

test("one companion review can approve one detail and decline another; separate grants also have separate lifecycle", async () => {
  const verdict = await caseResults("AS-24a", createAuthorizationStandIn());
  assert.equal(verdict("AS-24a"), "pass");
  assert.equal(verdict("AS-24b"), "pass");
  assert.equal(verdict("AS-24c"), "pass");
});

test("an observed companion decline with a code still fails AS-24a independently of AS-24b", async () => {
  const family = createAuthorizationStandIn();
  family.fault("AS-24a");
  const verdict = await caseResults("AS-24a", family);
  assert.equal(verdict("AS-24a"), "fail");
  assert.equal(verdict("AS-24b"), "pass");
  assert.equal(verdict("AS-24c"), "fail");
});

test("a shared grant identifier fails only the companion grant-independence check", async () => {
  const family = createAuthorizationStandIn();
  family.fault("AS-24b");
  const verdict = await caseResults("AS-24a", family);
  assert.equal(verdict("AS-24a"), "pass");
  assert.equal(verdict("AS-24b"), "fail");
  assert.equal(verdict("AS-24c"), "pass");
});

test("missing fixture and indeterminate lifecycle are not passes", async () => {
  const standIn = createAuthorizationStandIn();
  const { companionAuthorization: _absent, ...ordinaryOnly } = standIn;
  const absent = await caseResults("AS-24a", ordinaryOnly);
  assert.equal(absent("AS-24a"), "not-verified");
  assert.equal(absent("AS-24b"), "not-verified");
  const another = createAuthorizationStandIn();
  const companion = another.companionAuthorization;
  assert.ok(companion);
  const incomplete = await caseResults("AS-24a", {
    ...another,
    companionAuthorization: { ...companion, read: () => Promise.resolve(null) },
  });
  assert.equal(incomplete("AS-24a"), "pass");
  assert.equal(incomplete("AS-24b"), "not-verified");
});

test("two client sectors and repeated representative approval establish the observed pairwise identifiers", async () => {
  const verdict = await caseResults("AS-29a", createAuthorizationStandIn());
  assert.equal(verdict("7.4-1"), "pass");
  assert.equal(verdict("7.4-2"), "pass");
  assert.equal(verdict("7-1378-6"), "pass");
  assert.equal(verdict("AS-29a"), "pass");
});

test("shared representative identifiers are a failure, independently of the ordinary subject identifier", async () => {
  const family = createAuthorizationStandIn();
  family.fault("7.4-1");
  const verdict = await caseResults("AS-29a", family);
  assert.equal(verdict("7.4-1"), "fail");
  assert.equal(verdict("AS-29a"), "fail");
  assert.equal(verdict("7-1378-6"), "pass");
});

test("a representative grant with no independently observed token subject does not prove AS-29a", async () => {
  const family = createAuthorizationStandIn();
  const capture = family.observeRepresentativeIdentities;
  assert.ok(capture);
  const verdict = await caseResults("AS-29a", {
    ...family,
    async observeRepresentativeIdentities(reply) {
      const receipt = await capture(reply);
      return receipt && { grantors: receipt.grantors };
    },
  });
  assert.equal(verdict("7.4-1"), "pass");
  assert.equal(verdict("7.4-2"), "pass");
  assert.equal(verdict("AS-29a"), "not-verified");
});

test("when representative review is unavailable the ordinary subject verdict remains independent", async () => {
  const family = createAuthorizationStandIn();
  const verdict = await caseResults("AS-29a", {
    ...family,
    review(location, choice) {
      return choice?.representativeSessions
        ? Promise.resolve(null)
        : (family.review?.(location, choice) ?? Promise.resolve(null));
    },
  });
  assert.equal(verdict("7-1378-6"), "pass");
  assert.equal(verdict("7.4-1"), "not-verified");
  assert.equal(verdict("7.4-2"), "not-verified");
  assert.equal(verdict("AS-29a"), "not-verified");
});
