// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeOwnerView } from "../src/harness/owner-view-decoder.ts";

const url = "https://fixture.invalid/owner-view";
const raw = { entries: [{ id: "sample", progress: { name: "offered" }, actions: ["keep", "delete"] }] };
const check = (facts: Record<string, string>) => decodeOwnerView({
  url, grants: { path: "entries", facts },
}, raw);

test("independent facts can be renamed without replacing the product's values", () => {
  assert.deepEqual(check({ grantId: "id", stage: "progress.name", choices: "actions" }), {
    json: { grants: [{ grantId: "sample", stage: "offered", choices: ["keep", "delete"] }] }, missing: [],
  });
});

test("one captured value or its containing subtree cannot count twice", () => {
  assert.deepEqual(check({ grantId: "id", stage: "progress.name", alternateStage: "progress.name" }), {
    json: {}, missing: [], invalidBinding: true,
  });
  assert.equal(check({ stage: "progress.name", details: "progress" }).invalidBinding, true);
});

test("a decoder cannot overwrite a fact using a destination ancestor", () => {
  assert.equal(check({ summary: "id", "summary.stage": "progress.name" }).invalidBinding, true);
});

// `choices` reads the member NAMES of an object; facts that read member VALUES strictly inside it are different data.
const offered = {
  entries: [{ id: "sample", options: { keep: { use: "u", limit: "l" }, delete: { statements: ["s"] } } }],
};
const checkOffered = (facts: Record<string, string>, answer: unknown = offered) =>
  decodeOwnerView({ url, grants: { path: "entries", facts } }, answer);

test("choices may be the member names of an object whose member values are other facts", () => {
  assert.deepEqual(
    checkOffered({
      grantId: "id", choices: "options", delete: "options.delete", "keep.use": "options.keep.use",
      "keep.limit": "options.keep.limit",
    }),
    {
      json: {
        grants: [{ grantId: "sample", choices: ["keep", "delete"], delete: { statements: ["s"] }, keep: { use: "u", limit: "l" } }],
      },
      missing: [],
    }
  );
});

test("the same declaration is judged at the top of the answer as well", () => {
  const answer = { options: { keep: { use: "u" }, delete: "d" } };
  const decoded = decodeOwnerView({ url, top: { choices: "options", delete: "options.delete" } }, answer);
  assert.deepEqual(decoded, { json: { choices: ["keep", "delete"], delete: "d" }, missing: [] });
});

test("a member value still cannot count twice beside the names", () => {
  assert.equal(checkOffered({ choices: "options", delete: "options.delete", other: "options.delete" }).invalidBinding, true);
  assert.equal(
    checkOffered({ choices: "options", delete: "options.delete", statements: "options.delete.statements" }).invalidBinding,
    true
  );
});

test("the object itself cannot be a fact beside its own names", () => {
  assert.equal(checkOffered({ choices: "options", everything: "options" }).invalidBinding, true);
  assert.equal(checkOffered({ choices: "options.keep", everything: "options" }).invalidBinding, true);
});

test("only choices gets the exemption", () => {
  assert.equal(checkOffered({ offers: "options", delete: "options.delete" }).invalidBinding, true);
});

test("choices from an array or a scalar is bound as a whole, so its members stay refused", () => {
  const listed = { entries: [{ id: "sample", options: ["keep", "delete"] }] };
  assert.equal(checkOffered({ choices: "options", first: "options.0" }, listed).invalidBinding, true);
  const scalar = { entries: [{ id: "sample", options: "keep" }] };
  assert.equal(checkOffered({ choices: "options", other: "options.keep" }, scalar).invalidBinding, true);
});

test("a path that finds nothing is reported as missing, not as a double binding", () => {
  const decoded = checkOffered({ choices: "options", delete: "options.delete" }, { entries: [{ id: "sample" }] });
  assert.equal(decoded.invalidBinding, undefined);
  assert.deepEqual(decoded.missing, ['grants[0].choices (path "options")', 'grants[0].delete (path "options.delete")']);
});
