// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core duties around ending access and retention that no family case once observed. Each record
// is either cited by a registered family case (whose calibration lives in that family's test) or
// sits in an explicit unobserved list that names the missing input.

import assert from "node:assert/strict";
import { test } from "node:test";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_EVIDENCE_GAPS } from "../src/tests/authorization-family.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { TOKEN_LIFECYCLE_EVIDENCE_GAPS } from "../src/tests/token-family.ts";

const OBSERVED = [
  "AS-37b",
  "AS-42f",
  "AS-44c",
  "AS-44i",
  "7.23-34",
  "7.23-35",
  "7.24-2",
  "7.24-3",
  "AS-31b",
  "6.8-24b",
  "8.3-2b",
  "8.L1997b",
  "7.24-4",
  "7.24-5",
  "7.24-6",
  "7.23-36b",
];
/** Records the stand-ins cannot express: each is listed Not verified with its named input. */
const UNOBSERVED = ["7.23-36", "7.23-37"];

const cited = new Map<string, string[]>();
for (const testCase of registeredFamilyCaseList()) {
  for (const { id } of testCase.requirements) {
    cited.set(id, [...(cited.get(id) ?? []), testCase.caseId]);
  }
}
const gaps = new Map<string, string>();
for (const gap of [...AUTHORIZATION_EVIDENCE_GAPS, ...TOKEN_LIFECYCLE_EVIDENCE_GAPS]) {
  if (gap.outcome === "not-verified") {
    gaps.set(gap.requirement.id, gap.missingInput);
  }
}

for (const id of OBSERVED) {
  test(`${id} is cited by a family case`, () => {
    requirementRecord(id);
    assert.ok(cited.has(id), `${id} has no family case`);
  });
}

for (const id of UNOBSERVED) {
  test(`${id} is listed Not verified with the input it needs`, () => {
    requirementRecord(id);
    assert.ok((gaps.get(id) ?? "").length > 20, `${id} has no named missing input`);
    assert.ok(!cited.has(id), `${id} is both observed and listed unobserved`);
  });
}
