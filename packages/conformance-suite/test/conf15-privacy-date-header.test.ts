// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { privacyHeaders } from "../src/tests/consent-artifact.ts";

const transcript = (date: string) => ({ headers: { date, "content-type": "application/json" } });

it("two receipts whose Date headers fall in different seconds compare equal", () => {
  assert.deepEqual(
    privacyHeaders(transcript("Mon, 14 Dec 2026 09:36:01 GMT")),
    privacyHeaders(transcript("Mon, 14 Dec 2026 09:36:02 GMT"))
  );
});

it("a Date header that is not an HTTP date is compared as sent", () => {
  assert.notDeepEqual(privacyHeaders(transcript("owner-eligible")), privacyHeaders(transcript("owner-ineligible")));
});

it("other headers still separate two receipts", () => {
  const a = { headers: { date: "Mon, 14 Dec 2026 09:36:01 GMT", "x-owner": "a" } };
  const b = { headers: { date: "Mon, 14 Dec 2026 09:36:01 GMT", "x-owner": "b" } };
  assert.notDeepEqual(privacyHeaders(a), privacyHeaders(b));
});
