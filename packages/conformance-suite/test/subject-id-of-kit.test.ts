// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The internal subject id of a grant, read from the product's own introspection.
//
// Protected risk: a case that counts the id's absence from client reads runs without a positive control that the
// product bound this id to this grant, and passes vacuously.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { subjectIdOfKit } from "../src/harness/resource-family-reads.ts";
import type { ResourceGrant } from "../src/harness/families/resources.ts";

const grant = { grantId: "grt_1", token: "tok" } as ResourceGrant;

describe("subject id of a grant from the product's introspection", () => {
  it("names the subject with the grant the same answer names", async () => {
    const member = subjectIdOfKit(async (token) => ({ status: 200, body: { active: true, grant_id: "grt_1", subject_id: `sub-of-${token}` } })).subjectIdForGrant;
    assert.deepEqual(await member?.(grant), {
      grantId: "grt_1",
      id: "sub-of-tok",
      source: "introspection",
      evidence: (await member?.(grant))?.evidence,
    });
  });

  it("names nothing for an inactive token or an answer with no subject", async () => {
    assert.equal(await subjectIdOfKit(async () => ({ status: 200, body: { active: false, grant_id: "grt_1", subject_id: "s" } })).subjectIdForGrant?.(grant), undefined);
    assert.equal(await subjectIdOfKit(async () => ({ status: 200, body: { active: true, grant_id: "grt_1" } })).subjectIdForGrant?.(grant), undefined);
  });

  it("offers no member without an introspection route", () => {
    assert.deepEqual(subjectIdOfKit(undefined), {});
  });
});
