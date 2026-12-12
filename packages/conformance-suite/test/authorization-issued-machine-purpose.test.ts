// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { judgeIssuedPurpose } from "../src/tests/authorization-issued-machine-purpose.ts";

test("matching display prose is no substitute for the approved and issued machine URI", () => {
  const uri = "https://example.test/purpose";
  const grant = { purpose_code: uri };
  const approved = { purposeCode: uri };
  assert.equal(judgeIssuedPurpose(uri, grant, approved), "pass");
  assert.equal(judgeIssuedPurpose(uri, { purpose_description: "Onboarding" }, approved), "fail");
  assert.equal(judgeIssuedPurpose(uri, grant, { purposeCode: `${uri}/other` }), "fail");
  assert.equal(judgeIssuedPurpose(uri, grant, undefined), "not-run");
});
