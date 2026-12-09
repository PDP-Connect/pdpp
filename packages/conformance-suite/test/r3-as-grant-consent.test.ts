// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { hasPopulatedDeclarationDirection } from "../src/tests/authorization-family-review.ts";

test("an empty direction marker cannot certify that the displayed label is isolated", () => {
  assert.equal(
    hasPopulatedDeclarationDirection('<p data-kind="declaration" dir="auto"><span>Fixture label</span></p>'),
    true
  );
  assert.equal(
    hasPopulatedDeclarationDirection(
      '<p data-kind="declaration" dir="auto"> </p><p data-kind="declaration">Fixture label</p>'
    ),
    false
  );
  assert.equal(hasPopulatedDeclarationDirection('<p data-kind="declaration">Fixture label</p>'), false);
  assert.equal(hasPopulatedDeclarationDirection(undefined), false);
});
