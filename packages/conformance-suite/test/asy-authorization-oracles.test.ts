// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import type { RepresentativeApprovalTrace } from "../src/harness/representative-approval.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { ALL_CASES } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { PROCESSING_REFUSAL } from "../src/tests/processing-refusal.ts";
import { evaluateApprovalSurface } from "../src/tests/representative-approval.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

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
      const { readObservation } = fixture;
      return readObservation
        ? {
            readObservation: async (token) => {
              const original = await readObservation(token);
              return original.status === 401 ? { status, decodedDecision: false } : original;
            },
          }
        : {};
    });
    const result = await runCase(recoveryIsolation, makeContext(target, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

it("recovery isolation: a live introspection of the recovery token fails even when reads refuse", async () => {
  assert.ok(recoveryIsolation);
  const target = lifecycleTarget(undefined, (fixture) => ({
    ...(fixture.introspect && { introspect: () => Promise.resolve({ active: true }) }),
  }));
  const result = await runCase(recoveryIsolation, makeContext(target, []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("recovery isolation: an undecodable introspection of the recovery token is Not verified", async () => {
  assert.ok(recoveryIsolation);
  const target = lifecycleTarget(undefined, (fixture) => ({
    ...(fixture.introspect && { introspect: () => Promise.resolve(undefined) }),
  }));
  const result = await runCase(recoveryIsolation, makeContext(target, []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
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
    const verdict = evaluateApprovalSurface(approvalTrace({ ...surfaceBase, text, relationship: bound }));
    assert.notEqual(verdict.outcome, "pass", text);
  }
});

it("approval surface: English wording alone is a hint, so the outcome stays Not verified", () => {
  const verdict = evaluateApprovalSurface(
    approvalTrace({ ...surfaceBase, text: "You approve on behalf of Alex Example, as their parent." })
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified");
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
    assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", JSON.stringify(relationship));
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
  assert.equal(legacyOutcomeName(verdict.outcome), "pass");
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
  const adapter: TargetAdapter = new SelfTestAdapter();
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
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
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
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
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
  // AS-57 is out of the run (family AS-57a replaces it); its source is still exercised here.
  const result = await runCase({ ...comparison, appliesWhen: () => true }, makeContext(privacyAdapter({ archive }), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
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
    const result = await runCase(scenario, {
      ...makeContext({} as TargetAdapter, []),
      client: { fixture: { requestLog: () => [] }, observeLegacyTraining } as unknown as ClientUnderTest,
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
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
  const adapter: TargetAdapter = new SelfTestAdapter();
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
    return legacyOutcomeName((await runCase(found, context)).outcome);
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

// Finding 7: every malformed permission shape is refused, and a refusal never nests a credential or grant.
const wire = { status: 400, body: { error: "invalid_authorization_details" } };
const issued = { status: 200, body: { access_token: "synthetic-ordinary" } };
const MALFORMED_SHAPES: readonly (readonly [string, unknown])[] = [
  ["[null]", [null]],
  ['[""]', [""]],
  ["[{}]", [{}]],
  ["a bare object", { uri: "https://conformance.invalid/processing/unregistered" }],
  ["a valid URI beside null", ["https://conformance.invalid/processing/unregistered", null]],
];

for (const [name, shape] of MALFORMED_SHAPES) {
  it(`processing refusal: a server that issues a grant for ${name} fails`, async () => {
    const target = lifecycleTarget(undefined, (fixture) => {
      const { authorizeDetails } = fixture;
      return authorizeDetails
        ? {
            authorizeDetails: async (details) =>
              JSON.stringify(details[0]?.processing_permissions) === JSON.stringify(shape)
                ? issued
                : authorizeDetails(details),
          }
        : {};
    });
    const result = await runCase(PROCESSING_REFUSAL, makeContext(target, []));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

it("processing refusal: a refusal that nests a credential or grant fails at any depth", async () => {
  for (const nested of [
    { grant: { access_token: "synthetic", grant_id: "g1" } },
    { details: [{ refresh_token: "synthetic" }] },
    { error_description: "x", data: { id_token: "synthetic" } },
  ]) {
    const target = lifecycleTarget(undefined, (fixture) => {
      const { authorizeDetails } = fixture;
      return authorizeDetails
        ? {
            authorizeDetails: async (details) => {
              const reply = await authorizeDetails(details);
              return reply.status === 400 ? { ...reply, body: { ...wire.body, ...nested } } : reply;
            },
          }
        : {};
    });
    // biome-ignore lint/performance/noAwaitInLoops: Each nested shape needs its own fixture.
    const result = await runCase(PROCESSING_REFUSAL, makeContext(target, []));
    assert.equal(legacyOutcomeName(result.outcome), "fail", `${JSON.stringify(nested)}: ${legacyDetail(result)}`);
  }
  const diagnosticCode = await runCase(
    PROCESSING_REFUSAL,
    makeContext(
      lifecycleTarget(undefined, (fixture) => {
        const { authorizeDetails } = fixture;
        if (!authorizeDetails) {
          return {};
        }
        return {
          authorizeDetails: async (details) => {
            const reply = await authorizeDetails(details);
            return reply.status === 400
              ? { ...reply, body: { ...wire.body, extra: { code: "synthetic-code" } } }
              : reply;
          },
        };
      }),
      []
    )
  );
  assert.equal(legacyOutcomeName(diagnosticCode.outcome), "pass", legacyDetail(diagnosticCode));
});

it("processing refusal: a clean fixture still passes", async () => {
  const result = await runCase(
    PROCESSING_REFUSAL,
    makeContext(
      lifecycleTarget(undefined, () => ({})),
      []
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("processing refusal: a malformed permission that issues a credential fails although the ordinary control failed", async () => {
  const target = lifecycleTarget(undefined, (fixture) => {
    const { authorizeDetails } = fixture;
    return authorizeDetails
      ? {
          authorizeDetails: (details) => {
            if (!("processing_permissions" in (details[0] ?? {}))) {
              return Promise.resolve({ status: 500, body: null });
            }
            return details[0]?.processing_permissions === null ? Promise.resolve(issued) : authorizeDetails(details);
          },
        }
      : {};
  });
  const result = await runCase(PROCESSING_REFUSAL, makeContext(target, []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("processing refusal: a failed ordinary control with only refusals stays Not verified", async () => {
  const target = lifecycleTarget(undefined, (fixture) => {
    const { authorizeDetails } = fixture;
    return authorizeDetails
      ? {
          authorizeDetails: (details) =>
            "processing_permissions" in (details[0] ?? {})
              ? authorizeDetails(details)
              : Promise.resolve({ status: 500, body: null }),
        }
      : {};
  });
  const result = await runCase(PROCESSING_REFUSAL, makeContext(target, []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

// Sibling of finding 1 in lifecycle-recovery.ts: an observed binding change survives a missing operations
// statement or a missing retained record.
const reviewBinding = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) =>
  caseId.endsWith("/recovery-review-and-retained-approval-bind-exact-scope")
);
type StageResult = Awaited<ReturnType<NonNullable<LifecycleFixture["recoveryProbe"]>["stage"]>>;
type Approval = NonNullable<Awaited<ReturnType<NonNullable<StageResult["approve"]>>>>;

function recoveryWith(change: {
  readonly dropOperations?: boolean;
  readonly approval?: (approval: Approval) => Approval;
}): TargetAdapter {
  return lifecycleTarget(undefined, (fixture) => {
    const probe = fixture.recoveryProbe;
    if (!probe) {
      return {};
    }
    return {
      recoveryProbe: {
        ...probe,
        stage: async (clientId, ownerId, details) => {
          const staged = await probe.stage(clientId, ownerId, details);
          const { approve, review } = staged;
          if (!(approve && review)) {
            return staged;
          }
          const { operations: _operations, ...withoutOperations } = review;
          return {
            ...staged,
            review: change.dropOperations ? withoutOperations : review,
            approve: async () => {
              const approval = await approve();
              return change.approval ? change.approval(approval) : approval;
            },
          };
        },
      },
    };
  });
}

it("recovery review: a changed approved binding fails although the operations statement was not captured", async () => {
  assert.ok(reviewBinding);
  const result = await runCase(
    reviewBinding,
    makeContext(
      recoveryWith({
        dropOperations: true,
        approval: (approval) =>
          approval.approved ? { ...approval, approved: { ...approval.approved, grantIds: [] } } : approval,
      }),
      []
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("recovery review: a changed approved binding fails although the retained record was not captured", async () => {
  assert.ok(reviewBinding);
  const result = await runCase(
    reviewBinding,
    makeContext(
      recoveryWith({
        approval: ({ retained: _retained, ...rest }) => ({
          ...rest,
          ...(rest.approved && { approved: { ...rest.approved, clientId: "someone-else" } }),
        }),
      }),
      []
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("recovery review: a correct binding with the retained record missing stays Not verified", async () => {
  assert.ok(reviewBinding);
  const result = await runCase(
    reviewBinding,
    makeContext(recoveryWith({ approval: ({ retained: _retained, ...rest }: Approval): Approval => rest }), [])
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

// The operations statement is Core 1804's duty, judged by recovery-review-states-lifecycle-only-operations. A review
// that states it in prose only does not hold back the Core 1806 binding this case judges.
it("recovery review: a correct binding passes although the operations statement was not captured", async () => {
  assert.ok(reviewBinding);
  const result = await runCase(reviewBinding, makeContext(recoveryWith({ dropOperations: true }), []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});
