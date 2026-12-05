// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import type { RepresentativeApprovalTrace } from "../src/harness/representative-approval.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ALL_CASES } from "../src/suite.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { evaluateApprovalSurface } from "../src/tests/representative-approval.ts";
import type { LifecycleDefect } from "./fixtures/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

const lifecycleTarget = (
  defect: LifecycleDefect | undefined,
  patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>
): TargetAdapter => {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "asy-proof",
    targetVersion: "1",
    roles: ["authorization-server"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: true,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: true,
      views: false,
    },
    lifecycleDeployment: {
      ...deployment,
      async open(now) {
        const fixture = await deployment.open(now);
        return fixture && { ...fixture, ...patch(fixture) };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
};

const recoveryIsolation = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) =>
  caseId.endsWith("/recovery-does-not-create-or-reopen-data-grant")
);

// Finding 1: only a confirmed reopening fails; a redirect or a missing response is not a decision.
for (const [name, status] of [
  ["a 302 with no disclosure", 302],
  ["no response (status 0)", 0],
] as const) {
  it(`recovery isolation: ${name} after recovery is Not verified, not a reopened read`, async () => {
    assert.ok(recoveryIsolation);
    const target = lifecycleTarget(undefined, (fixture) => {
      const { read } = fixture;
      return read ? { read: async (token, clientId) => ((await read(token, clientId)) === 401 ? status : 200) } : {};
    });
    const result = await runCase(recoveryIsolation, makeContext(target, []));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
}

it("recovery isolation: a live introspection of the recovery token fails even when reads refuse", async () => {
  assert.ok(recoveryIsolation);
  const target = lifecycleTarget(undefined, (fixture) => ({
    ...(fixture.introspect && { introspect: () => Promise.resolve({ active: true }) }),
  }));
  const result = await runCase(recoveryIsolation, makeContext(target, []));
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

it("recovery isolation: an undecodable introspection of the recovery token is Not verified", async () => {
  assert.ok(recoveryIsolation);
  const target = lifecycleTarget(undefined, (fixture) => ({
    ...(fixture.introspect && { introspect: () => Promise.resolve(undefined) }),
  }));
  const result = await runCase(recoveryIsolation, makeContext(target, []));
  assert.equal(result.outcome, "not-verified", result.detail ?? "");
});

// Finding 2: the phrase "on behalf of <subject>" is a hint; a stated relationship bound to the approval decides.
const PARENT = { id: "grantor-parent", capacity: "https://example.test/capacity/parent" };
const approvalTrace = (
  surface: NonNullable<RepresentativeApprovalTrace["approvals"][number]["surface"]>
): RepresentativeApprovalTrace => ({
  approvals: [
    {
      grantorId: PARENT.id,
      capacity: PARENT.capacity,
      authenticated: true,
      authorityVerifiedAt: 1,
      subjectInformationShownAt: 2,
      approvedAt: 3,
      revision: "sha256:r1",
      surface,
    },
  ],
  artifact: { revision: "sha256:r1", grantors: [PARENT], subjectId: "subject-child" },
  retained: { revision: "sha256:r1", grantors: [PARENT], subjectId: "subject-child" },
  grant: { grantors: [PARENT], subject: { id: "subject-child" }, issuedAt: 10 },
  seededSubjectId: "subject-child",
});
const surfaceBase = { subjectLabel: "Alex Example", capacityLabel: "parent" };
const bound = { grantorId: PARENT.id, capacity: PARENT.capacity, subjectId: "subject-child", revision: "sha256:r1" };

it("approval surface: a negative sentence naming the subject never passes", () => {
  for (const text of [
    "You do not approve on behalf of Alex Example, as their parent.",
    "This is not on behalf of Alex Example; you are the parent.",
  ]) {
    const verdict = evaluateApprovalSurface(
      approvalTrace({ ...surfaceBase, text, relationship: bound })
    );
    assert.notEqual(verdict.outcome, "pass", text);
  }
});

it("approval surface: English wording alone is a hint, so the outcome stays Not verified", () => {
  const verdict = evaluateApprovalSurface(
    approvalTrace({ ...surfaceBase, text: "You approve on behalf of Alex Example, as their parent." })
  );
  assert.equal(verdict.outcome, "not-verified");
});

it("approval surface: a structured relationship bound to another grantor or subject does not pass", () => {
  for (const relationship of [
    { ...bound, grantorId: "someone-else" },
    { ...bound, subjectId: "other-subject" },
    { ...bound, capacity: "https://example.test/capacity/other" },
    { ...bound, revision: "sha256:r2" },
  ]) {
    const verdict = evaluateApprovalSurface(
      approvalTrace({
        ...surfaceBase,
        text: "You approve on behalf of Alex Example, as their parent.",
        relationship,
      })
    );
    assert.equal(verdict.outcome, "not-verified", JSON.stringify(relationship));
  }
});

it("approval surface: wording plus a structured relationship bound to the approval passes", () => {
  const verdict = evaluateApprovalSurface(
    approvalTrace({
      ...surfaceBase,
      text: "You approve on behalf of Alex Example, as their parent.",
      relationship: bound,
    })
  );
  assert.equal(verdict.outcome, "pass");
});

// Finding 4: a credential in an unauthenticated response is judged even when the authenticated control failed.
const missingOwner = {
  status: 302,
  headers: {},
  body: null,
  callback: { error: "login_required" },
  transactionStates: [],
};
const leakedCode = { ...missingOwner, callback: { code: "synthetic-authorization-code" } };
const privacyAdapter = (fixture: object): TargetAdapter => {
  const adapter: TargetAdapter = new ReferenceTargetAdapter();
  adapter.authorizationPrivacyFixture = () => Promise.resolve(fixture);
  return adapter;
};
const noninteractive = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) =>
  caseId.includes("/noninteractive-captures-")
);

it("noninteractive captures: a credential without an owner session fails although the authenticated control failed", async () => {
  assert.ok(noninteractive);
  const failedControl = missingOwner;
  const result = await runCase(
    noninteractive,
    makeContext(
      privacyAdapter({
        noninteractive: {
          eligible: missingOwner,
          ineligible: missingOwner,
          withHint: leakedCode,
          authenticatedControl: failedControl,
        },
      }),
      []
    )
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

it("noninteractive captures: a failed control with only interaction errors stays Not verified", async () => {
  assert.ok(noninteractive);
  const result = await runCase(
    noninteractive,
    makeContext(
      privacyAdapter({
        noninteractive: {
          eligible: missingOwner,
          ineligible: missingOwner,
          withHint: missingOwner,
          authenticatedControl: missingOwner,
        },
      }),
      []
    )
  );
  assert.equal(result.outcome, "not-verified", result.detail ?? "");
});

// Sibling: a private marker leaked in a captured variant is judged even when the baseline refusal is missing.
it("matched refusal: a leaked private marker fails although the decline capture is blank", async () => {
  const comparison = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ requirementId }) => requirementId === "AS-57");
  assert.ok(comparison);
  const digest = "5".repeat(64);
  const refusal = { status: 302, headers: {}, body: null, callback: { error: "access_denied" }, transactionStates: [] };
  const leaking = { ...refusal, body: { note: "Synthetic owner-only label" } };
  const receipt = (response: object) => ({ channelsComplete: true, publicContextSha256: digest, response });
  const archive = {
    supportedEntryPoints: ["authorization"],
    published: [],
    observations: [
      {
        entryPoint: "authorization",
        decline: { channelsComplete: false, publicContextSha256: digest, response: refusal },
        unapprovedDiagnostics: ["Synthetic owner-only label"],
        variants: {
          "declaration-acceptance": receipt(leaking),
          "temporal-capability": receipt(refusal),
          "view-availability": receipt(refusal),
        },
      },
    ],
  };
  const result = await runCase(comparison, makeContext(privacyAdapter({ archive }), []));
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

// Finding 5: a legacy marker the inert sink positively captured fails whatever else was not observed.
for (const [name, observed, controlReceived] of [
  ["the control never reached the sink", { attempt: true }, false],
  ["the attempt window was incomplete", { attempt: false }, true],
  ["neither the control nor the window was observed", { attempt: false }, false],
] as const) {
  it(`legacy training refusal: a captured legacy marker fails when ${name}`, async () => {
    const scenario = ALL_CASES.find(({ caseId }) => caseId === "CL-17/legacy-purpose-confers-no-training-authority");
    assert.ok(scenario);
    const observeLegacyTraining: NonNullable<ClientUnderTest["observeLegacyTraining"]> = ({
      controlMarker,
      legacyInput,
      receive,
    }) => {
      if (controlReceived) {
        receive(controlMarker);
      }
      receive(legacyInput.marker);
      return Promise.resolve(observed.attempt ? { attemptedLegacyMarker: legacyInput.marker } : null);
    };
    const result = await runCase(
      scenario,
      { ...makeContext({} as TargetAdapter, []), client: { observeLegacyTraining } as ClientUnderTest }
    );
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
}

// Finding 6 did not reproduce as a lost failure. A captured successful token body whose authorization_details is
// missing, not an array, empty or null already fails 7.3-1 in the count case. The delivery case cites 7.3-2
// ("each element ... the complete grant"), which holds vacuously with no element, so it has nothing to compare
// and stays Not verified; failing it too would charge 7.3-2 for a defect 7.3-1 owns.
const WILDCARD_STREAM = { name: "notes", fields: ["id", "title", "note"] };
const dataAccessEntry = {
  type: "https://pdpp.dev/data-access",
  grant: { grant_id: "fixture-grant", streams: [WILDCARD_STREAM] },
};

async function wildcardOutcomes(tokenResponseBody: unknown) {
  const adapter: TargetAdapter = new ReferenceTargetAdapter();
  adapter.reviewedStreams = () => Promise.resolve([WILDCARD_STREAM]);
  adapter.stageApproval = () =>
    Promise.resolve({
      handle: "fixture-review",
      approve: () =>
        Promise.resolve({
          accessToken: "fixture-token",
          grantId: "fixture-grant",
          streams: [WILDCARD_STREAM],
          rawGrant: dataAccessEntry.grant,
          tokenResponseBody,
        }),
    });
  const context = makeContext(adapter, [
    {
      ...WILDCARD_STREAM,
      primaryKey: ["id"],
      recordCount: 0,
      semantics: "mutable_state",
      expectedUnnarrowedWildcardFields: WILDCARD_STREAM.fields,
    },
  ]);
  const outcome = async (caseId: string) => {
    const found = ALL_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(found, caseId);
    return (await runCase(found, context)).outcome;
  };
  return {
    count: await outcome("AS-32/wildcard-token-response-carries-one-result"),
    delivery: await outcome("AS-32/wildcard-token-grant-preserves-approved-fields"),
  };
}

for (const [name, body] of [
  ["missing", {}],
  ["not an array", { authorization_details: dataAccessEntry }],
  ["empty", { authorization_details: [] }],
  ["null", { authorization_details: null }],
] as const) {
  it(`wildcard token delivery: authorization_details that is ${name} fails 7.3-1 and is not lost`, async () => {
    assert.deepEqual(await wildcardOutcomes(body), { count: "fail", delivery: "not-verified" });
  });
}
