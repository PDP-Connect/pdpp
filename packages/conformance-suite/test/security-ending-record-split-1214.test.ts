// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The two security-ending cases cite records under different Core conditions: AS-46a and P7-1..P7-3 under the AS's optional
// security ending (Core 2777), 7.15-4 and 7.15-4b under any ending the owner did not ask for (Core 1572). A declaration
// that the deployment offers no security ending can close a test only when every record the test cites is conditioned on
// that capability, so each case must cite one condition. This pins the split: a record added back to the wrong case
// fails here, not at signing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyLinkedRecords } from "../src/report/plan.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const SECURITY = "security-ending";

const ids = (records: readonly { readonly id: string }[]) => records.map(({ id }) => id).sort();

test("the legacy security-revocation case cites AS-46a alone, and 7.15-4 has its own case", () => {
  const linked = legacyLinkedRecords(["authorization-server"]);
  assert.deepEqual(ids(linked.get("AS-46/P7-security-revocation-offers-later-disposition") ?? []), ["AS-46a"]);
  assert.deepEqual(ids(linked.get("AS-46/P7-ending-not-asked-for-shows-reason-and-offers-disposition") ?? []), ["7.15-4"]);
});

test("the owner-ending family cases cite P7-1..P7-3 together and 7.15-4b alone", () => {
  const cases = registeredFamilyCaseList();
  const records = (prefix: string) => ids(cases.find(({ caseId }) => caseId.startsWith(prefix))?.requirements ?? []);
  assert.deepEqual(records("P7-1/"), ["P7-1", "P7-2", "P7-3"]);
  assert.deepEqual(records("7.15-4b/"), ["7.15-4b"]);
});

test("every record the security-only cases cite is conditioned on the security-ending capability", () => {
  const security = new Set(["AS-46a", "P7-1", "P7-2", "P7-3"]);
  const linked = legacyLinkedRecords(["authorization-server"]);
  const cited = [
    ...(linked.get("AS-46/P7-security-revocation-offers-later-disposition") ?? []),
    ...(registeredFamilyCaseList().find(({ caseId }) => caseId.startsWith("P7-1/"))?.requirements ?? []),
  ];
  assert.equal(cited.length, security.size);
  for (const record of cited) {
    assert.ok(security.has(record.id), record.id);
    assert.equal(record.trigger.kind, "optional-capability", record.id);
    assert.equal("capability" in record.trigger ? record.trigger.capability : undefined, SECURITY, record.id);
  }
});

test("the cases for 7.15-4 and 7.15-4b rest on a condition no security-ending declaration decides", () => {
  const linked = legacyLinkedRecords(["authorization-server"]);
  const cited = [
    ...(linked.get("AS-46/P7-ending-not-asked-for-shows-reason-and-offers-disposition") ?? []),
    ...(registeredFamilyCaseList().find(({ caseId }) => caseId.startsWith("7.15-4b/"))?.requirements ?? []),
  ];
  assert.deepEqual(ids(cited), ["7.15-4", "7.15-4b"]);
  for (const record of cited) {
    assert.notEqual(record.trigger.kind, "optional-capability", record.id);
  }
});
