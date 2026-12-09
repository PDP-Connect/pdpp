// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Recovery cases judge a refusal only when the server decided one, and let an observed
// reopening or changed binding win over anything else that could not be observed. A redirect,
// an empty status or a service error decides nothing; an undecodable introspection answer is
// not evidence that a credential is inactive.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SERVICE_ERROR = /service error/u;

function targetWith(
  patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>,
  defect?: LifecycleDefect
): TargetAdapter {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-recovery",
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
      open: async (time) => {
        const fixture = await deployment.open(time);
        return fixture && { ...fixture, ...patch(fixture) };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

const outcome = async (suffix: string, target: TargetAdapter) => {
  const scenario = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(scenario);
  return await runCase(scenario, makeContext(target, []));
};

const ISOLATION = "recovery-does-not-create-or-reopen-data-grant";
/** Replace every decoded refusal with a supplied synthetic response observation. */
const readsRefusedAs =
  (status: number, decodedDecision = false) =>
  (fixture: LifecycleFixture) => ({
    readObservation: async (token: string) => {
      const real = await fixture.readObservation?.(token);
      return real && real.status !== 401 ? real : { status, decodedDecision };
    },
  });
it("the clean fixture still passes recovery isolation", async () => {
  const result = await outcome(
    ISOLATION,
    targetWith(() => ({}))
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

for (const [name, status] of [
  ["a redirect", 302],
  ["an empty status", 0],
  ["an undecoded 2xx reply", 204],
] as const) {
  it(`${name} after recovery is not a reopened read and not a refusal`, async () => {
    const result = await outcome(ISOLATION, targetWith(readsRefusedAs(status)));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

it("a 404 after recovery is not described as a service error", async () => {
  const result = await outcome(ISOLATION, targetWith(readsRefusedAs(404)));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.doesNotMatch(legacyDetail(result), SERVICE_ERROR);
});

it("a decoded read with the recovered credential still fails", async () => {
  const result = await outcome(ISOLATION, targetWith(readsRefusedAs(200, true)));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

for (const [name, answer] of [
  ["an empty body", {}],
  ["no body", undefined],
] as const) {
  it(`${name} from introspection of the recovered token is not an inactive credential`, async () => {
    const result = await outcome(
      ISOLATION,
      targetWith(() => ({ introspect: async () => answer }))
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

it("an introspection that reports the recovered token active still fails", async () => {
  const result = await outcome(
    ISOLATION,
    targetWith(() => ({ introspect: async () => ({ active: true }) }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a recovery service error is not a refusal of a valid request", async () => {
  const result = await outcome(
    ISOLATION,
    targetWith(() => ({ recover: async () => ({ status: 503, body: {} }) }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

type Stage = NonNullable<LifecycleFixture["recoveryProbe"]>["stage"];
type Staged = Awaited<ReturnType<Stage>>;
type Approval = Awaited<ReturnType<NonNullable<Staged["approve"]>>>;

/** Rewrite what the staging probe returns, so one reply differs and everything else stays real. */
const stagedAs =
  (rewrite: (staged: Staged, ownerId: string | null) => Staged) =>
  (fixture: LifecycleFixture): Partial<LifecycleFixture> => {
    const probe = fixture.recoveryProbe;
    return probe
      ? {
          recoveryProbe: {
            ...probe,
            stage: async (clientId, ownerId, details) =>
              rewrite(await probe.stage(clientId, ownerId, details), ownerId),
          },
        }
      : {};
  };
const approvedAs = (rewrite: (approval: Approval) => Approval) =>
  stagedAs((staged) => {
    const { approve } = staged;
    return approve ? { ...staged, approve: async () => rewrite(await approve()) } : staged;
  });
const SHAPES = "rejects-malformed-and-unapproved-recovery-details";
const BINDING = "recovery-review-and-retained-approval-bind-exact-scope";

it("a signed-out recovery request that gets a service error is not a refusal", async () => {
  const result = await outcome(
    SHAPES,
    targetWith(stagedAs((staged, ownerId) => (ownerId === null ? { status: 503, body: {} } : staged)))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a malformed recovery request that gets a service error is not a generic refusal", async () => {
  const result = await outcome(
    SHAPES,
    targetWith(stagedAs((staged) => (staged.status === 400 && !staged.review ? { status: 503, body: {} } : staged)))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a recovery review that leaks beside a service error status still fails", async () => {
  const result = await outcome(
    SHAPES,
    targetWith(
      stagedAs((staged, ownerId) => (ownerId === null ? { status: 503, body: {}, review: { grants: [] } } : staged))
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a changed retained set fails even when the review shows no structured operations", async () => {
  const result = await outcome(
    BINDING,
    targetWith(
      stagedAs((staged) => {
        const { approve, review } = staged;
        if (!(approve && review)) {
          return staged;
        }
        return {
          ...staged,
          review: { grants: review.grants },
          approve: async () => {
            const approval = await approve();
            return { ...approval, retained: { clientId: "other", grantIds: [] } };
          },
        };
      })
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

const withStatement = (statement: string) =>
  stagedAs((staged) => {
    const { review } = staged;
    return review ? { ...staged, review: { grants: review.grants, statement } } : staged;
  });

it("a prose-only recovery statement is left for human review, not passed", async () => {
  const result = await outcome(
    BINDING,
    targetWith(withStatement("Approving lets this app run lifecycle queries, erasure reports and erasure requests."))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

const withStatementAndOperations = (statement: string | undefined, operations: string[]) =>
  stagedAs((staged) => {
    const { review } = staged;
    return review
      ? { ...staged, review: { grants: review.grants, operations, ...(statement === undefined ? {} : { statement }) } }
      : staged;
  });
const OPS = ["query", "report", "erase"];

it("an empty statement with no operations fails: the surface states nothing", async () => {
  const result = await outcome(BINDING, targetWith(withStatement("  ")));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an empty statement alone does not fail when structured operations are present", async () => {
  const result = await outcome(BINDING, targetWith(withStatementAndOperations("  ", OPS)));
  assert.notEqual(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("matching structured operations do not pass beside a prose statement", async () => {
  const result = await outcome(
    BINDING,
    targetWith(withStatementAndOperations("Approving lets this app read all your data.", OPS))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a changed approved set fails even when no retained record was observed", async () => {
  const result = await outcome(
    BINDING,
    targetWith(approvedAs(({ status, body }) => ({ status, body, approved: { clientId: "other", grantIds: [] } })))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("matching bindings on a failed approval are not a failure of the bindings", async () => {
  const result = await outcome(BINDING, targetWith(approvedAs((approval) => ({ ...approval, status: 503 }))));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
