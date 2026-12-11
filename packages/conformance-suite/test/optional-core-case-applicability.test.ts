// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import { runFamilyAssertions, type CaseContext } from "../src/harness/runner.ts";
import { parseApplicabilityDeclarations, SECURITY_ENDING_CONDITION } from "../src/requirements/applicability.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_ADMISSION_CASES } from "../src/tests/authorization-family-admission.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { processingIssuanceAvailability } from "../src/tests/processing-profiles.ts";
import { REPRESENTATIVE_APPROVAL_CASES } from "../src/tests/representative-approval.ts";

const issuer = "https://issuer.example/tenant";
const metadataUrl = "https://issuer.example/.well-known/oauth-authorization-server/tenant";
function metadata(json: Record<string, unknown>, requestUrl = metadataUrl): PdppResponse {
  return {
    status: 200,
    json,
    evidence: {
      request: { method: "GET", url: requestUrl, headers: [] },
      response: { status: 200, headers: [], trailers: [], body: json },
    },
  } as unknown as PdppResponse;
}

test("AS-37 reports sourced absence on every issuance duty; malformed or foreign input is not absence", () => {
  for (const doc of [{ issuer }, { issuer, pdpp_processing_permissions_supported: [] }]) {
    const result = processingIssuanceAvailability(metadata(doc), metadataUrl);
    assert.equal(result?.outcome, "not-applicable");
    for (const id of ["AS-37a", "AS-37b", "AS-37c", "AS-37d", "AS-37e"]) {
      const { trigger } = requirementRecord(id);
      assert.notEqual(trigger.kind, "unconditional");
      if (trigger.kind === "unconditional") throw new Error("Expected the processing condition");
      const verdict: object | undefined = result?.byRecord?.[id];
      type Declared = { readonly condition?: unknown; readonly evidence?: readonly { readonly source?: string }[] };
      const declared: Declared | undefined = verdict && "applicability" in verdict ? (verdict.applicability as Declared | undefined) : undefined;
      assert.deepEqual(declared?.condition, {
        coreLine: trigger.coreLine, condition: trigger.condition,
      });
      assert.equal(declared?.evidence?.[0]?.source, metadataUrl);
    }
  }
  assert.equal(processingIssuanceAvailability(metadata({ issuer: "https://other.example/tenant" }), metadataUrl)?.outcome, "not-run");
  assert.equal(processingIssuanceAvailability(metadata({ issuer, pdpp_processing_permissions_supported: false }), metadataUrl)?.outcome, "not-run");
  assert.equal(processingIssuanceAvailability(metadata({ issuer }, "https://other.example/metadata"), metadataUrl)?.outcome, "not-run");
});

test("AS-37 rejects the contradictory profile inventory and allows the existing case on observed support", () => {
  assert.equal(processingIssuanceAvailability(metadata({ issuer }), metadataUrl, {
    source: "Assessed deployment's profile inventory",
    profiles: ["urn:example:profile"],
  })?.outcome, "fail");
  assert.equal(processingIssuanceAvailability(metadata({
    issuer, pdpp_processing_permissions_supported: ["urn:example:processing"],
  }), metadataUrl), undefined);
});

const asCaptured = (supported: boolean, observedSupported: boolean) => {
  const document = JSON.stringify({ "security-ending": observedSupported });
  return {
    supported, observedSupported, kind: "role-manifest" as const,
    source: "Assessed deployment manifest",
    sha256: createHash("sha256").update(document, "utf8").digest("hex"),
    document,
  };
};

test("P7-1 gates only on a digest-matched captured declaration, never an exercised denial", async () => {
  const probe = OWNER_ENDING_CASES.find(({ caseId }) => caseId.startsWith("P7-1/"));
  assert.ok(probe);
  let opened = 0;
  const family = {
    kind: "tokens",
    openOwnerLifecycle() { opened++; throw new Error("Disposable fixture not included in this unit test"); },
  } as unknown as TokenLifecycleFamily;
  const outcomesOf = (securityEnding: ReturnType<typeof asCaptured>) =>
    runFamilyAssertions(probe, { families: { tokens: family }, applicability: { securityEnding } });
  const checked = async (securityEnding: ReturnType<typeof asCaptured>) =>
    (await outcomesOf(securityEnding)).find(({ caseId }) => caseId.endsWith("@P7-1"));
  const absent = await checked(asCaptured(false, false));
  assert.equal(absent?.outcome, "not-applicable");
  if (absent?.outcome === "not-applicable") assert.deepEqual(absent.condition, SECURITY_ENDING_CONDITION);
  // Every record of Core's P7 row follows an AS-initiated ending: each binds only when one exists, under its own recorded condition.
  const everyRecord = await outcomesOf(asCaptured(false, false));
  for (const id of ["P7-1", "P7-2", "7.15-4b", "P7-3"]) {
    const outcome = everyRecord.find(({ caseId }) => caseId.endsWith(`@${id}`));
    const { trigger } = requirementRecord(id);
    assert.equal(outcome?.outcome, "not-applicable", id);
    assert.notEqual(trigger.kind, "unconditional", id);
    if (outcome?.outcome === "not-applicable" && trigger.kind !== "unconditional") {
      assert.equal(outcome.condition.coreLine, trigger.coreLine, id);
      assert.equal(outcome.condition.condition, trigger.condition, id);
    }
  }
  assert.equal((await checked({ ...asCaptured(false, false), source: "" }))?.outcome, "not-run");
  assert.equal((await checked({ ...asCaptured(false, false), sha256: "0".repeat(64) }))?.outcome, "not-run");
  assert.equal((await checked(asCaptured(false, true)))?.outcome, "fail");
  assert.equal(opened, 0);
  assert.equal(parseApplicabilityDeclarations({ securityEnding: asCaptured(false, false) }).securityEnding?.supported, false);
  assert.throws(() => parseApplicabilityDeclarations({ securityEnding: { ...asCaptured(false, false), document: "{}" } }));
  await checked(asCaptured(true, true));
  assert.equal(opened, 1);
});

const representative = {
  supported: false, observedSupported: false, kind: "role-manifest" as const,
  source: "Assessed deployment manifest", sha256: "a".repeat(64),
};
const applicability = parseApplicabilityDeclarations({ approvalCapabilities: { "representative-approval": representative } });

test("legacy AS-23 still projects declared absence onto the exact Core records", async () => {
  const [probe] = REPRESENTATIVE_APPROVAL_CASES;
  assert.ok(probe);
  const run = (adapter: object) => probe.run({ adapter: adapter as TargetAdapter } as CaseContext);
  const absent = await run({ applicability });
  assert.equal(absent.outcome, "not-applicable");
  for (const id of ["AS-23a", "AS-23b", "AS-23c"]) {
    const { trigger } = requirementRecord(id);
    assert.notEqual(trigger.kind, "unconditional");
    if (trigger.kind === "unconditional") throw new Error("Expected the representative condition");
    assert.equal(absent.byRecord?.[id]?.outcome, "not-applicable");
    assert.deepEqual(absent.byRecord?.[id]?.applicability?.condition, {
      coreLine: trigger.coreLine, condition: trigger.condition,
    });
  }
  assert.equal((await run({
    applicability: { approvalCapabilities: { "representative-approval": { ...representative, source: "" } } },
  })).outcome, "not-run");
  assert.equal((await run({
    applicability,
    selectionFixture: async () => ({
      representativeApproval: async () => ({ grant: { grantors: [{ id: "representative" }] } }),
    }),
  })).outcome, "fail");
  let exercised = 0;
  await run({
    applicability: { approvalCapabilities: {
      "representative-approval": { ...representative, supported: true, observedSupported: true },
    } },
    selectionFixture: async () => { exercised++; return null; },
  });
  assert.equal(exercised, 1);
});

test("the AS-23 family path reads the same declaration", async () => {
  const probe = AUTHORIZATION_ADMISSION_CASES.find(({ caseId }) => caseId.includes("same-revision-representative-approval"));
  assert.ok(probe);
  const family = { kind: "authorization", client: { id: "fixture" } } as unknown as AuthorizationFamily;
  const outcomes = await runFamilyAssertions(probe, { families: { authorization: family }, applicability });
  assert.equal(outcomes.find(({ caseId }) => caseId.endsWith("@AS-23a"))?.outcome, "not-applicable");
});
