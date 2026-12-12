// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { dataAccessEntries } from "../src/tests/grant-delivery.ts";

const normal = { type: "https://pdpp.dev/data-access", grant: { id: "fixture" } };
const recovery = { type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["fixture"] };

test("strict data-access results observe every returned element before grant validation", () => {
  assert.deepEqual(dataAccessEntries({ authorization_details: [normal, normal] }), [normal, normal]);
  assert.equal(dataAccessEntries({ authorization_details: [normal, recovery] }), undefined);
  assert.equal(dataAccessEntries({ authorization_details: [normal, { type: "urn:other" }] }), undefined);
  assert.equal(dataAccessEntries({ authorization_details: [normal, null] }), undefined);
  assert.equal(dataAccessEntries({ authorization_details: [] }), undefined);
});
