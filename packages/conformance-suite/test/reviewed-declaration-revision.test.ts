// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { reviewedDeclarationRevision } from "../src/tests/reviewed-declaration-revision.ts";

const answer = (body: unknown, status = 200) => ({ response: { status, headers: {}, body: JSON.stringify(body) } });
const review = (revision: string, status = 200) =>
  answer({ review: { data: { source_declaration_version: revision } } }, status);

test("the revision is read where the kit says the product's review states it", () => {
  const own = answer({ approval_review: { source_declaration: { version: "r7" } } });
  assert.equal(reviewedDeclarationRevision([own, review("other-shape")], "$.approval_review.source_declaration.version"), "r7");
  assert.equal(reviewedDeclarationRevision([own]), undefined);
});

test("the declaration revision is learned from the successful owner review, not a fixture or grant", () => {
  const grant = { source_declaration: { version: "different" } };
  const observed = reviewedDeclarationRevision([review("selection-base-4"), answer({ grant })]);
  assert.equal(observed, "selection-base-4");
  assert.notEqual(grant.source_declaration.version, observed);
  assert.equal(reviewedDeclarationRevision([answer({ grant })]), undefined);
});

test("a failed or ambiguous owner answer does not establish a reviewed revision", () => {
  assert.equal(reviewedDeclarationRevision([review("ignored", 400)]), undefined);
  assert.equal(reviewedDeclarationRevision([review("first"), review("second")]), undefined);
  assert.equal(reviewedDeclarationRevision([review("same"), review("same")]), "same");
});
