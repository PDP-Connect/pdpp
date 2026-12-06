// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { requirementRecord } from "../src/requirements/records/index.ts";

// An independent adjudication of Sections 9 to 13 found six records whose trigger or split misread Core.

test("lifecycle tracking, instance-binding secrecy and token expiry bind every implementation of the role", () => {
  for (const id of ["AS-8", "AS-18b", "AS-35"]) {
    assert.equal(requirementRecord(id).trigger.kind, "unconditional", id);
  }
});

test("only the refresh-family recommendation is limited to continuous grants", () => {
  const family = requirementRecord("AS-35b");
  assert.equal(family.trigger.kind, "core-condition");
  assert.equal(family.level, "should");
  assert.equal(requirementRecord("AS-35").text, family.text);
});

test("a sentence with two modals gives one record per duty, each citing the whole sentence", () => {
  const opaque = requirementRecord("SA-1");
  const reject = requirementRecord("SA-1b");
  assert.equal(opaque.text, reject.text);
  assert.deepEqual([opaque.level, reject.level], ["must", "must-not"]);
  assert.equal(reject.role, "authorization-server");
});

test("the PAR recommendation applies to production deployments only", () => {
  const par = requirementRecord("S10-grant-integrity-2");
  assert.equal(par.level, "should");
  assert.ok(par.trigger.kind === "core-condition" && par.trigger.coreLine === par.coreLine);
});

test("a client with no provenance-dependent policy has nothing to check, as Core item 8 says", () => {
  assert.equal(requirementRecord("CL-8b").trigger.kind, "core-condition");
});
