// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachCandidate490,
  candidate490Heading,
  candidate490Report,
  noteCandidate490OwnerViews,
} from "../src/report/candidate-490.ts";

const supportedCases = [
  ["AS-12/authorization-family-declared-view-field-membership", "AS-12/view-in-schema"],
  ["AS-13a/authorization-family-resolved-views-and-frozen-sort@AS-13a", "AS-13a/view-resolution"],
  [
    "AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7a",
    "AS-7/software-statement-display-precedence",
  ],
] as const;

for (const [caseId, subcase] of supportedCases) {
  test(`only observed support adds a candidate row for ${subcase}`, () => {
    const locked = [
      { caseId, outcome: "pass" as const },
      { caseId: "AS-13c/client-refusal", outcome: "fail" as const },
      { caseId: "RS-16b/owner-freshness", outcome: "pass" as const },
      { caseId: "CL-18/refusal", outcome: "not-verified" as const },
    ];
    const before = JSON.stringify(locked);
    const preview = candidate490Report(Object.freeze(locked));
    assert.equal(JSON.stringify(locked), before);
    assert.deepEqual(
      preview.applicability.map((item) => item.subcase),
      [subcase]
    );
    assert.equal(preview.applicability[0]?.evidenceCase, caseId);
    assert.ok(preview.applicability[0]?.evidenceSource);
    assert.ok(candidate490Heading(preview).startsWith("# Core candidate #490 preview (not adopted)"));
    assert.ok(preview.source.includes("490-optional-capabilities.md"));
    assert.deepEqual(candidate490Report([{ caseId, outcome: "not-verified" }]).applicability, []);
    assert.deepEqual(candidate490Report([{ caseId, outcome: "not-applicable" }]).applicability, []);
    assert.deepEqual(candidate490Report([...locked, { caseId, outcome: "fail" }]).applicability, []);
  });
}

test("without the candidate the normal report object and exact serialized bytes are unchanged", () => {
  const locked = Object.freeze({ specVersion: "0.1.0", summary: { failedRequirements: ["AS-13c"] } });
  assert.equal(attachCandidate490(locked, undefined), locked);
  assert.equal(JSON.stringify(attachCandidate490(locked, undefined), null, 2), JSON.stringify(locked, null, 2));
  assert.deepEqual(attachCandidate490(locked, candidate490Report([])), {
    ...locked,
    coreCandidate: candidate490Report([]),
  });
});

test("client disconnect is an unscored statement slot even when an unrelated UI case passed", () => {
  const preview = candidate490Report([{ caseId: "CL-18/refusal", outcome: "pass" }]);
  assert.deepEqual(preview.clientDisconnect, { state: "manual-evidence-only", signedStatement: null });
  assert.ok(candidate490Heading(preview).includes("Client disconnect: signed statement not supplied; not scored"));
  assert.deepEqual(preview.applicability, []);
});

test("RS-14 uses only matched nonempty decoded views, and an observed failure wins", () => {
  const caseId = "RS-14/owner-metadata-full-current-document";
  const evidence = {
    request: { method: "GET", url: "fixture.example.invalid", headers: {} },
    response: { status: 200, headers: {}, body: "" },
  };
  const locked = [{ caseId, outcome: "pass" as const, evidence: [evidence] }];
  const before = JSON.stringify(locked);
  const views = [{ name: "test", fields: ["title"] }];
  for (const [declared, decoded] of [
    [[], []],
    [views, undefined],
    [views, [{ name: "wrong" }]],
  ]) {
    noteCandidate490OwnerViews(evidence, declared, decoded);
    assert.deepEqual(candidate490Report(locked).applicability, []);
  }
  assert.deepEqual(candidate490Report(locked).applicability, []);
  noteCandidate490OwnerViews(evidence, views, structuredClone(views));
  assert.equal(candidate490Report(locked).applicability[0]?.subcase, "RS-14/owner-stream-metadata-views");
  assert.deepEqual(candidate490Report([...locked, { caseId, outcome: "fail" }]).applicability, []);
  assert.equal(JSON.stringify(locked), before);
  assert.deepEqual(candidate490Report(JSON.parse(before)).applicability, []);
});
