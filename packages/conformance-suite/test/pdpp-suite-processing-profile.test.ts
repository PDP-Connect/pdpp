// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { FIXTURE_AS_PATHS } from "../src/harness/evidence-routes.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { discovery } from "../src/tests/authorization-family-support.ts";
import {
  PROCESSING_ABSENCE_RECORDS,
  processingAbsenceOutcomes,
  UNREGISTERED_PROCESSING_PERMISSION,
} from "../src/tests/authorization-profile-absence.ts";
import { runFamilyBoth } from "./legacy-outcome-kit.ts";
import { legacyRecord } from "./legacy-record-kit.ts";

const IDS = [
  "AS-36a",
  "AS-36b",
  "AS-36c",
  "AS-36e",
  "AS-36f",
  "AS-36g",
  "AS-37a",
  "AS-37e",
  "6.8-22-mn",
  "7-1650-0",
  "6.R1289-1",
  "6.R1296-1",
] as const;
const CASE_ID = "AS-14a/authorization-family-closed-processing-permissions";
const testCase = () => {
  const value = AUTHORIZATION_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(value);
  return value;
};

test("locked Core processing conditions are inapplicable on a recorded empty inventory", async () => {
  const family = createAuthorizationStandIn();
  const { typed: typedOutcomes, legacy: outcomes } = await runFamilyBoth(testCase(), {
    families: { authorization: family },
  });
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const report = assessPlan({ subject: { id: "fixture", version: "0", limits: [] }, plan, results: typedOutcomes });
  for (const id of IDS) {
    assert.equal(legacyRecord(report.records.find(({ record }) => record.id === id)).outcome, "not-applicable", id);
    const caseId = `${CASE_ID}@${id}`;
    const result = outcomes.find((entry) => entry.caseId === caseId);
    const { trigger } = requirementRecord(id);
    assert.ok(trigger.kind !== "unconditional");
    assert.ok(result && result.outcome === "not-applicable", id);
    assert.deepEqual(result.condition, { coreLine: trigger.coreLine, condition: trigger.condition });
    assert.ok(result.evidence.length > 0);
    assert.ok(
      plan.cases.some((entry) => entry.caseId === caseId),
      id
    );
  }
  const unsupported = outcomes.find((entry) => entry.caseId === `${CASE_ID}@AS-14a`);
  assert.equal(unsupported?.outcome, "pass");
});

test("advertising the reserved profile fails the refusal gate and cannot establish absence", async () => {
  const family = createAuthorizationStandIn();
  family.fault("6.9-7");
  const { legacy: outcomes } = await runFamilyBoth(testCase(), {
    families: { authorization: family },
  });
  assert.equal(outcomes.find((entry) => entry.caseId === `${CASE_ID}@AS-14a`)?.outcome, "fail");
  assert.equal(outcomes.filter((entry) => entry.outcome === "not-applicable").length, 0);
});

test("a nonempty inventory leaves processing conditions unverified while the original refusal checks pass", async () => {
  const family = createAuthorizationStandIn();
  family.fault("O7-2");
  const { legacy: outcomes } = await runFamilyBoth(testCase(), {
    families: { authorization: family },
  });
  assert.equal(outcomes.find((entry) => entry.caseId === `${CASE_ID}@AS-14a`)?.outcome, "pass");
  for (const id of IDS) {
    const result = outcomes.find((entry) => entry.caseId === `${CASE_ID}@${id}`);
    assert.ok(result?.outcome === "not-verified", id);
    assert.ok(result.missingInput.length > 40, id);
  }
});

const AUTHORITY_CASE_ID = "AS-36d/authorization-family-no-implicit-processing-authority";
const PROFILE_DUTY_IDS = ["AS-37c", "AS-37d", "C7-3", "C7-4", "C7-7"] as const;

test("on an empty advertisement a report judges AS-36d and 6.8-24a, and reads the profile duties Not applicable under Core 2660", async () => {
  const authorityCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === AUTHORITY_CASE_ID);
  assert.ok(authorityCase);
  const { typed: typedOutcomes, legacy: outcomes } = await runFamilyBoth(authorityCase, {
    families: { authorization: createAuthorizationStandIn() },
  });
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const report = assessPlan({ subject: { id: "fixture", version: "0", limits: [] }, plan, results: typedOutcomes });
  for (const id of PROFILE_DUTY_IDS) {
    const row = report.records.find(({ record }) => record.id === id);
    assert.equal(legacyRecord(row).outcome, "not-applicable", id);
    const result = outcomes.find((entry) => entry.caseId === `${AUTHORITY_CASE_ID}@${id}`);
    assert.ok(result?.outcome === "not-applicable", id);
    const evidence = JSON.stringify(result.evidence);
    assert.ok(evidence.includes("Core 1146") && evidence.includes("Core 2660"), id);
  }
  // The suite sends a detail carrying an unsupported permission, so these are judged on its refusal, never Not applicable.
  for (const id of ["AS-36d", "6.8-24a", "6.8-24b"]) {
    assert.equal(legacyRecord(report.records.find(({ record }) => record.id === id)).outcome, "pass", id);
  }
});

// Decision-independence: the 23 records decide from the recorded metadata reply alone.
const ALL_23 = [
  ...IDS,
  "6.10-4",
  "6.10-5",
  "6.10-6",
  "6.16-14",
  "6.8-23",
  "6.8-25",
  "6.L1156-1",
  "7.9-1",
  "7.9-2",
  "7.9-3",
  "7.9-4",
];
const ISSUER = "https://as.example";
const METADATA_URL = `${ISSUER}${FIXTURE_AS_PATHS.metadata}`;
const metadataOf = async (status: number, body: unknown, url = METADATA_URL) =>
  discovery({
    metadataUrl: url,
    metadataIssuer: ISSUER,
    request: async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  } as never);

test("the processing records are 23 and are exactly the ids this test names", () => {
  assert.equal(new Set(ALL_23).size, 23);
  assert.deepEqual([...PROCESSING_ABSENCE_RECORDS].sort((a, b) => a.localeCompare(b)), [...ALL_23].sort((a, b) => a.localeCompare(b)));
});

for (const [label, member] of [
  ["absent", {}],
  ["empty", { pdpp_processing_permissions_supported: [] }],
] as const) {
  test(`a recorded metadata reply with the member ${label} makes all 23 Not applicable, citing that reply`, async () => {
    const metadata = await metadataOf(200, { issuer: ISSUER, ...member });
    const outcomes = processingAbsenceOutcomes(metadata);
    for (const id of ALL_23) {
      const outcome = outcomes[id];
      assert.ok(outcome?.outcome === "not-applicable", id);
      assert.ok(
        outcome.evidence.some(
          ({ source, observation }) => source === "RFC 8414 metadata" && observation.includes(FIXTURE_AS_PATHS.metadata)
        ),
        id
      );
    }
  });
}

test("any listed processing permission, registered or not, leaves all 23 to be measured", async () => {
  for (const listed of [[UNREGISTERED_PROCESSING_PERMISSION], ["https://example.invalid/other"], "not-an-array"]) {
    const metadata = await metadataOf(200, { issuer: ISSUER, pdpp_processing_permissions_supported: listed });
    const outcomes = processingAbsenceOutcomes(metadata);
    for (const id of ALL_23) {
      assert.equal(outcomes[id]?.outcome, "not-run", id);
    }
  }
});

test("no recorded reply, or one that is not a real issuer-bound capture, is never read as absence", async () => {
  assert.ok(Object.values(processingAbsenceOutcomes(undefined)).every((o) => o.outcome === "not-run"));
  // A record handed over without going through discovery has no recorded exchange.
  assert.ok(
    Object.values(processingAbsenceOutcomes({ issuer: ISSUER })).every((o) => o.outcome === "not-run")
  );
  await assert.rejects(metadataOf(404, { issuer: ISSUER }));
  for (const body of [[], "text", null, {}, { issuer: "https://other.example" }, { issuer: 7 }]) {
    const metadata = await metadataOf(200, body);
    const outcomes = processingAbsenceOutcomes(metadata);
    assert.ok(
      Object.values(outcomes).every((o) => o.outcome === "not-run"),
      JSON.stringify(body)
    );
  }
  // A reply read from an address other than the issuer's metadata address is not bound to the issuer.
  const wrongUrl = await metadataOf(200, { issuer: ISSUER }, `${ISSUER}/elsewhere`).catch(() => undefined);
  assert.ok(Object.values(processingAbsenceOutcomes(wrongUrl)).every((o) => o.outcome === "not-run"));
});

test("the decision exchanges the kit played do not change the outcome", async () => {
  // Whether the kit's decisions were decisive, refused or absent, the metadata reply alone decides the 23.
  for (const fault of [undefined, "6.9-7"] as const) {
    const family = createAuthorizationStandIn();
    if (fault) {
      family.fault(fault);
    }
    const { legacy: outcomes } = await runFamilyBoth(testCase(), { families: { authorization: family } });
    for (const id of ALL_23) {
      const outcome = outcomes.find((entry) => entry.caseId === `${CASE_ID}@${id}`)?.outcome;
      // 6.9-7 makes the stand-in advertise the reserved profile: the metadata then lists a permission.
      assert.equal(outcome, fault ? "not-verified" : "not-applicable", `${id} ${fault ?? ""}`);
    }
  }
});
