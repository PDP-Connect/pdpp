// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FamilyCase } from "../src/harness/runner.ts";
import { flattenFamilyCases, registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const [authorizationCase, tokenCase] = registeredFamilyCaseList();

test("a case registered in two families, or twice in one, is refused rather than planned and run twice", () => {
  assert.ok(authorizationCase && tokenCase);
  const once = flattenFamilyCases({
    authorization: [authorizationCase as FamilyCase<"authorization">],
    tokens: [tokenCase as FamilyCase<"tokens">],
  });
  assert.equal(once.length, 2);
  assert.throws(
    () =>
      flattenFamilyCases({
        authorization: [
          authorizationCase as FamilyCase<"authorization">,
          authorizationCase as FamilyCase<"authorization">,
        ],
      }),
    /registered more than once/u
  );
  assert.throws(
    () =>
      flattenFamilyCases({
        authorization: [authorizationCase as FamilyCase<"authorization">],
        tokens: [authorizationCase as unknown as FamilyCase<"tokens">],
      }),
    /registered more than once/u
  );
});

test("two distinct case objects that share a caseId are refused", () => {
  assert.ok(authorizationCase);
  const twin = { ...authorizationCase } as unknown as FamilyCase<"tokens">;
  assert.throws(
    () => flattenFamilyCases({ authorization: [authorizationCase as FamilyCase<"authorization">], tokens: [twin] }),
    /registered more than once/u
  );
});
