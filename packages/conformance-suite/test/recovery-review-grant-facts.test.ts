// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proof of failure for AS-47/recovery-review-shows-each-grants-facts: the owner's recovery review must present the
// client, source, purpose and issue date of every requested grant. Pattern: lifecycle-recovery-1204.test.ts.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Stage = NonNullable<LifecycleFixture["recoveryProbe"]>["stage"];
type Review = NonNullable<Awaited<ReturnType<Stage>>["review"]>;

const FACTS = "recovery-review-shows-each-grants-facts";

function targetShowing(rewrite: (review: Review) => Review): TargetAdapter {
  const deployment = createLifecycleDeployment();
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-recovery-facts",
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
        const probe = fixture?.recoveryProbe;
        return (
          fixture &&
          (probe
            ? {
                ...fixture,
                recoveryProbe: {
                  ...probe,
                  stage: async (...args: Parameters<Stage>) => {
                    const staged = await probe.stage(...args);
                    return staged.review ? { ...staged, review: rewrite(staged.review) } : staged;
                  },
                },
              }
            : fixture)
        );
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

const outcome = async (target: TargetAdapter) => {
  const scenario = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) => caseId.endsWith(`/${FACTS}`));
  assert.ok(scenario);
  return await runCase(scenario, makeContext(target, []));
};

it("a review that shows every grant's facts passes", async () => {
  const result = await outcome(targetShowing((review) => review));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a review that leaves one requested grant out fails", async () => {
  const result = await outcome(targetShowing((review) => ({ ...review, grants: review.grants.slice(0, 1) })));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a review that shows another purpose for a grant fails", async () => {
  const result = await outcome(
    targetShowing((review) => ({
      ...review,
      grants: review.grants.map((grant, index) => (index === 0 ? { ...grant, purpose: "something else" } : grant)),
    }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
