// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureIssuerDescription, fixtureSourceDescription } from "../src/harness/fixture-diagnostics.ts";

test("fixture OAuth diagnostics name accepted source IDs, not the submitted value", () => {
  assert.equal(fixtureSourceDescription([{ id: "https://fixture.invalid/source" }, { id: "https://fixture.invalid/shared-source" }]),
    "authorization_details source.id must be one of: https://fixture.invalid/source, https://fixture.invalid/shared-source");
});

test("fixture resource challenge identifies its accepting issuer", () => {
  assert.equal(fixtureIssuerDescription("http://127.0.0.1:52100"),
    "This fixture resource server accepts tokens issued by http://127.0.0.1:52100");
});
