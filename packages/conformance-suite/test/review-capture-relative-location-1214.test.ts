// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { capture } from "../src/tests/authorization-family-review.ts";

// Account answers a signed-out owner step with a relative Location ("/login?request=..."). RFC 9110 §10.2.2 lets a
// server do that. The comparison cases (6.12-29, 6.12-31, AS-27d, AS-52a to c) read the raw answer, so they must
// keep it as sent and mask only the per-request value.
const family = {} as AuthorizationFamily;
const answer = (location: string, url = "https://account.example/pdpp/authorize") => {
  const response = new Response(null, { status: 307, headers: { location } });
  Object.defineProperty(response, "url", { value: url });
  return response;
};

test("a relative Location in an interaction answer is masked, not thrown on", async () => {
  const seen = await capture(family, answer("/login?next=%2Fpdpp%2Fauthorize&request=abc123"), "interaction");
  assert.equal(seen.status, 307);
  assert.equal(seen.headers.location, "/login?next=%2Fpdpp%2Fauthorize&request=%3Cinteraction%3E");
});

test("a relative Location without a request member passes through unchanged", async () => {
  const seen = await capture(family, answer("/login?next=%2Fpdpp%2Fauthorize"), "interaction");
  assert.equal(seen.headers.location, "/login?next=%2Fpdpp%2Fauthorize");
});

test("an absolute Location keeps its absolute form with the request member masked", async () => {
  const seen = await capture(family, answer("https://account.example/login?request=abc123"), "interaction");
  assert.equal(seen.headers.location, "https://account.example/login?request=%3Cinteraction%3E");
});
