// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { pairwiseNotReversed } from "../src/tests/pairwise-reversal-outcome.ts";
import { reversalOf } from "../src/tests/pairwise-reversal.ts";

const INTERNAL = "internal-subject-0001";
const seen = (overrides: Partial<Parameters<typeof pairwiseNotReversed>[0]> = {}) => ({
  stableForOneClient: true,
  subjectId: "opaque-subject-AAAA",
  handles: ["opaque-handle-1"],
  otherSubjectId: "opaque-subject-BBBB",
  otherHandles: ["opaque-handle-2"],
  internalId: INTERNAL,
  known: ["client-a", "https://client.invalid/cb"],
  ...overrides,
});

test("an identifier that is an encoding or digest of the internal one is reversed", () => {
  const forms = [
    Buffer.from(INTERNAL).toString("base64url"),
    Buffer.from(INTERNAL).toString("hex"),
    createHash("sha256").update(INTERNAL).digest("hex"),
    createHash("md5").update(`${INTERNAL}:client-a`).digest("hex"),
    `sub_${Buffer.from(`${INTERNAL}:client-a`).toString("base64url")}`,
    [...INTERNAL].reverse().join(""),
  ];
  for (const form of forms) {
    assert.notEqual(reversalOf(form, INTERNAL, ["client-a"]), null, form);
    assert.equal(pairwiseNotReversed(seen({ subjectId: form })).outcome, "fail", form);
  }
});

test("an unrelated identifier is not reversed, and the pass names the attempts", () => {
  const result = pairwiseNotReversed(seen());
  assert.equal(result.outcome, "pass");
  assert.match(JSON.stringify(result), /sample of known reversal attempts/u);
});

test("the internal identifier itself, or one shared with a second client, or an unstable one, fails", () => {
  assert.equal(pairwiseNotReversed(seen({ subjectId: INTERNAL })).outcome, "fail");
  assert.equal(pairwiseNotReversed(seen({ otherSubjectId: "opaque-subject-AAAA" })).outcome, "fail");
  assert.equal(pairwiseNotReversed(seen({ stableForOneClient: false })).outcome, "fail");
});

test("with no RS-side identifier to attempt against, the record is not run, not passed", () => {
  assert.equal(pairwiseNotReversed(seen({ internalId: undefined })).outcome, "not-run");
  assert.equal(pairwiseNotReversed(seen({ internalId: "short" })).outcome, "not-run");
});

// AS-29b (Core 2545) also covers grantors[].id and the ID Token sub.
const grantors = { name: "grantors[].id", mine: [["grantor-A"], ["grantor-A"]], other: ["grantor-B"] };
const idToken = { name: "ID Token sub", mine: [["sub-A"], ["sub-A"]], other: ["sub-B"] };

test("grantor and ID Token identifiers that are stable, unshared and not reversible pass and are named", () => {
  const result = pairwiseNotReversed(seen({ arms: [grantors, idToken] }));
  assert.equal(result.outcome, "pass");
  assert.match(JSON.stringify(result), /grantors\[\]\.id, ID Token sub/u);
});

test("a grantor or ID Token identifier that changes, is shared with a second client, or is reversible fails", () => {
  const changed = { ...grantors, mine: [["grantor-A"], ["grantor-C"]] };
  const shared = { ...idToken, other: ["sub-A"] };
  const reversible = {
    ...idToken,
    mine: [[Buffer.from(INTERNAL).toString("hex")], [Buffer.from(INTERNAL).toString("hex")]],
  };
  for (const arm of [changed, shared, reversible]) {
    assert.equal(pairwiseNotReversed(seen({ arms: [arm] })).outcome, "fail", JSON.stringify(arm));
  }
});

test("an unobserved grantor or ID Token arm leaves AS-29b not run; a measured absence passes and says why", () => {
  assert.equal(pairwiseNotReversed(seen({ arms: [{ name: "grantors[].id" }] })).outcome, "not-run");
  const absent = pairwiseNotReversed(
    seen({
      arms: [{ name: "ID Token sub", absent: "Both clients' OpenID Connect token responses carried no ID Token." }],
    })
  );
  assert.equal(absent.outcome, "pass");
  assert.match(JSON.stringify(absent), /carried no ID Token/u);
});
