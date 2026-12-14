// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { hasCoreMetadataValues } from "../src/tests/resource-family-access.ts";

test("published Core metadata needs values, not just the member names", () => {
  const resource = "https://records.example";
  const good = {
    resource,
    pdpp_core_query_base: "/v1",
    pdpp_token_kinds_supported: ["client", "owner"],
    pdpp_self_export_supported: false,
    pdpp_provider_connect_version: "0.1",
  };
  assert.equal(hasCoreMetadataValues(good, resource), true);
  assert.equal(hasCoreMetadataValues({ ...good, pdpp_core_query_base: null }, resource), false);
  assert.equal(hasCoreMetadataValues({ ...good, pdpp_token_kinds_supported: [null] }, resource), false);
  assert.equal(hasCoreMetadataValues({ ...good, pdpp_self_export_supported: "false" }, resource), false);
  assert.equal(hasCoreMetadataValues({ ...good, pdpp_provider_connect_version: "v0.1" }, resource), false);
});
