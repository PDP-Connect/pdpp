// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions, type CaseContext } from "../src/harness/runner.ts";
import { parseApplicabilityDeclarations } from "../src/requirements/applicability.ts";
import { AUTHORIZATION_ADMISSION_CASES } from "../src/tests/authorization-family-admission.ts";
import { REPRESENTATIVE_APPROVAL_CASES } from "../src/tests/representative-approval.ts";

const evidence = {
  supported: false,
  observedSupported: false,
  kind: "role-manifest",
  source: "assessed test deployment manifest",
  sha256: "a".repeat(64),
};
const declared = parseApplicabilityDeclarations({
  approvalCapabilities: {
    "identifier-election": evidence,
    "representative-approval": evidence,
  },
});

test("family election cases distinguish verified absence from a missing optional control", async () => {
  const family = { kind: "authorization", client: { id: "fixture" } } as unknown as AuthorizationFamily;
  for (const id of ["7.4-4", "7.4-5"]) {
    const selected = AUTHORIZATION_ADMISSION_CASES.find(({ requirements }) => requirements[0]?.id === id);
    assert.ok(selected);
    const [absent] = await runFamilyAssertions(selected, { families: { authorization: family }, applicability: declared });
    assert.equal(absent?.outcome, "not-applicable");
    const [unknown] = await runFamilyAssertions(selected, { families: { authorization: family } });
    assert.equal(unknown?.outcome, "not-run");
  }
});

test("declaration of support alone neither decides a canonical election record nor starts an owner operation", async () => {
  let called = 0;
  const family = {
    kind: "authorization",
    client: { id: "fixture" },
    controls: { setIdentifierElection: async () => { called++; return true; } },
  } as unknown as AuthorizationFamily;
  const selected = AUTHORIZATION_ADMISSION_CASES.find(({ requirements }) => requirements[0]?.id === "7.4-4");
  assert.ok(selected);
  const [result] = await runFamilyAssertions(selected, {
    families: { authorization: family },
    applicability: parseApplicabilityDeclarations({
      approvalCapabilities: { "identifier-election": { ...evidence, supported: true, observedSupported: true } },
    }),
  });
  assert.equal(result?.outcome, "not-run");
  assert.equal(called, 0);
});

test("an issued representative member contradicts declared absence", async () => {
  const selected = REPRESENTATIVE_APPROVAL_CASES[0];
  assert.ok(selected);
  const call = (adapter: object) => selected.run({ adapter: adapter as TargetAdapter } as CaseContext);
  assert.equal((await call({ applicability: declared })).outcome, "not-applicable");
  const result = await call({
    applicability: declared,
    selectionFixture: async () => ({
      representativeApproval: async () => ({ grant: { grantors: [{ id: "fixture", capacity: "agent" }] } }),
    }),
  });
  assert.equal(result.outcome, "fail");
  assert.match(JSON.stringify(result), /declared representative approval absent/u);
});

test("a bare no-feature assertion cannot remove a Core duty", () => {
  assert.throws(() => parseApplicabilityDeclarations({
    approvalCapabilities: { "identifier-election": { supported: false } },
  }));
});
