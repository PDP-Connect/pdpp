// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const candidateDoc = readFileSync(new URL("../spec/candidates/490-optional-capabilities.md", import.meta.url), "utf8");
const coreLines = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8").split("\n");

function crosswalkRow(surface: string): string {
  const row = candidateDoc.split("\n").find((line) => line.startsWith(`| ${surface}:`));
  assert.ok(row, `Missing candidate crosswalk row: ${surface}`);
  return row;
}

function coreContains(first: number, last: number, phrase: string): void {
  assert.ok(
    coreLines
      .slice(first - 1, last)
      .join("\n")
      .includes(phrase),
    `Core ${first}-${last} does not contain: ${phrase}`
  );
}

test("freshness crosswalk cites the optional authority as well as the triggered duties", () => {
  assert.ok(crosswalkRow("Freshness").includes("2175–2197"));
  coreContains(2175, 2175, "A resource server MAY attach a `freshness` array");
  coreContains(2175, 2197, "**Sync sessions.**");
});

test("processing crosswalk cites closed issuance, discovery, registration, and consent", () => {
  assert.ok(crosswalkRow("Processing").includes("1126, 1144–1150, 1154–1176"));
  coreContains(1126, 1126, "**Closed issuance.** The AS MUST reject");
  coreContains(1144, 1150, "Absent or empty means the AS supports none.");
  coreContains(1146, 1146, "**Registration.** Only this specification, or a profile registered");
  coreContains(1154, 1176, "**Consent and evidence.** A client MUST request a processing permission in its own detail");
});

test("client disconnect separates Core's conditional duty, scenario, and proposed evidence rule", () => {
  const row = crosswalkRow("Client disconnect");
  assert.ok(row.includes("normative basis 1582; scenario row 2670"));
  assert.ok(row.includes("signed-statement evidence slot is proposed by #490, not required by locked Core"));
  coreContains(1582, 1582, "A client that offers the owner a way to disconnect it, or to end its access, MUST");
  coreContains(2670, 2670, "| P4. Revocation at the owner's direction |");
});
