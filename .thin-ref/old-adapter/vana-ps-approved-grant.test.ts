// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { completedApprovalGrant } from "./vana-ps-approved-grant.ts";

const callback = "https://app.example.invalid/complete";
const grant = { grant_id: "current", redirect_uri: callback };

test("uses the exact callback's approval response", () => {
  assert.equal(completedApprovalGrant([{ grant_id: "other", redirect_uri: "https://app.example.invalid/elsewhere" }, grant], callback), "current");
  assert.equal(completedApprovalGrant([grant, grant], callback), "current");
});
test("the page's added callback parameters do not change which callback it is", () => {
  const answered = { grant_id: "current", redirect_uri: `${callback}?code=abc` };
  assert.equal(completedApprovalGrant([answered], `${callback}?code=abc&state=s&iss=https%3A%2F%2Fas.example.invalid&handoff=h`), "current");
  assert.equal(completedApprovalGrant([answered], "https://app.example.invalid/elsewhere?code=abc"), undefined);
});
test("missing or ambiguous observations cannot supply a grant", () => {
  assert.equal(completedApprovalGrant([], callback), undefined);
  assert.equal(completedApprovalGrant([{ grant_id: "unbound" }], callback), undefined);
  assert.equal(completedApprovalGrant([grant, { ...grant, grant_id: "different" }], callback), undefined);
});
