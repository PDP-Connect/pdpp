// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { protectedResourceMetadataUrl } from "../src/tests/resource-family-access.ts";

test("metadata URL preserves the exact registered resource path and query", () => {
  assert.equal(
    protectedResourceMetadataUrl("https://example.test/"),
    "https://example.test/.well-known/oauth-protected-resource"
  );
  assert.equal(
    protectedResourceMetadataUrl("https://example.test/tenant/records/?v=1"),
    "https://example.test/.well-known/oauth-protected-resource/tenant/records/?v=1"
  );
});
