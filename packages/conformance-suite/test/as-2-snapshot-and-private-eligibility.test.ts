// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-2b and AS-2d (Core 2515, item 2), judged from one approval read through the target's ordinary routes.
//
// AS-2b: the review resolved a selection against a declaration snapshot and the grant retained one. They are the same
// snapshot when the declaration version and the review digest agree. AS-2d: inside the owner's review, an optional stream with
// no eligible instance is left out and a required one ends in access_denied (the measurement AS-53a and AS-53b rest on).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { CAPABILITIES, family, recordsOf, reason } from "./declaration-deferral-kit.ts";

function withSnapshots(
  base: AuthorizationFamily,
  edit: (evidence: NonNullable<Awaited<ReturnType<NonNullable<AuthorizationFamily["declarationSnapshots"]>>>>) => unknown
): AuthorizationFamily {
  return {
    ...base,
    declarationSnapshots: async (grantId, reviewDigest) => {
      const read = await base.declarationSnapshots?.(grantId, reviewDigest);
      return read ? (edit(read) as typeof read) : null;
    },
  };
}

test("AS-2b passes when the review and the grant name the same declaration version and review digest", async () => {
  const results = await recordsOf(CAPABILITIES, family());
  assert.equal(results["AS-2b"]?.outcome, "pass", reason(results["AS-2b"]));
});

test("AS-2b fails when the grant retained a different declaration version than the review resolved against", async () => {
  const results = await recordsOf(
    CAPABILITIES,
    withSnapshots(family(), (read) => ({ ...read, grant: { ...read.grant, version: `${read.grant.version}-later` } }))
  );
  assert.equal(results["AS-2b"]?.outcome, "fail", reason(results["AS-2b"]));
});

test("AS-2b fails when the grant retained evidence of another review", async () => {
  const results = await recordsOf(
    CAPABILITIES,
    withSnapshots(family(), (read) => ({ ...read, grant: { ...read.grant, reviewDigest: "another-review" } }))
  );
  assert.equal(results["AS-2b"]?.outcome, "fail", reason(results["AS-2b"]));
});

test("AS-2b is not run when the retained evidence cannot be read, and when the review's version was not observed", async () => {
  const unread = await recordsOf(CAPABILITIES, { ...family(), declarationSnapshots: () => Promise.resolve(null) });
  assert.equal(unread["AS-2b"]?.outcome, "not-verified", reason(unread["AS-2b"]));
  const unseen = await recordsOf(
    CAPABILITIES,
    withSnapshots(family(), (read) => ({ ...read, resolution: { ...read.resolution, version: null } }))
  );
  assert.equal(unseen["AS-2b"]?.outcome, "not-verified", reason(unseen["AS-2b"]));
});

test("AS-2b is not run for a target with no snapshot read", async () => {
  const { declarationSnapshots: _read, ...without } = family();
  const results = await recordsOf(CAPABILITIES, without as AuthorizationFamily);
  assert.equal(results["AS-2b"]?.outcome, "not-verified", reason(results["AS-2b"]));
});

test("AS-2d passes on the stand-in, whose ineligible optional stream is left out and whose required one is refused as access_denied", async () => {
  const results = await recordsOf(CAPABILITIES, family());
  assert.equal(results["AS-2d"]?.outcome, "pass", reason(results["AS-2d"]));
});
