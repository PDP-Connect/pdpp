// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { oauthResultCoversEachExpectedGrant } from "../src/tests/grant-delivery.ts";

test("7.3-1 counts every authorization detail except a grant-lifecycle one in an ordinary single-grant result", () => {
  const grantDetail = { type: "https://pdpp.dev/data-access", grant: { grant_id: "sample" } };
  assert.equal(oauthResultCoversEachExpectedGrant({ authorization_details: [grantDetail] }, 1), true);
  assert.equal(oauthResultCoversEachExpectedGrant({ authorization_details: [grantDetail, { type: "unmatched" }] }, 1), false);
  assert.equal(oauthResultCoversEachExpectedGrant({ authorization_details: [] }, 1), false);
  assert.equal(oauthResultCoversEachExpectedGrant({ authorization_details: [grantDetail, { type: "https://pdpp.dev/grant-lifecycle" }] }, 1), true);
  assert.equal(oauthResultCoversEachExpectedGrant({ authorization_details: {} }, 1), false);
});
