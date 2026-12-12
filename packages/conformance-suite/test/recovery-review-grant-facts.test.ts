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

// 7.22-6 (Core 1806): the verdict rests on the page the product returned, not on the adapter's repackaged rows.
// Each reply below leaves the adapter's rows complete and changes only the raw page, which the old check never read.
type Page = { recovery: { grants: Record<string, unknown>[] } };
const editPage = (edit: (grants: Record<string, unknown>[]) => Record<string, unknown>[]) => (review: Review): Review => {
  const { exchange } = review;
  assert.ok(exchange);
  const page = exchange.body as Page;
  return { ...review, exchange: { ...exchange, body: { recovery: { grants: edit(page.recovery.grants) } } } };
};

it("a raw page that leaves out the issue date of a grant fails although the adapter's rows are complete", async () => {
  const result = await outcome(
    targetShowing(
      editPage((grants) =>
        grants.map((grant, index) => {
          if (index !== 0) return grant;
          const { issued_at: _omitted, ...rest } = grant;
          return rest;
        })
      )
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /issue date of grant/u);
});

it("a raw page that shows another source or client for a grant fails", async () => {
  for (const [field, value, named] of [
    ["source_id", "https://fixture.invalid/other", "source"],
    ["client", { client_id: "someone-else" }, "client"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each variant is its own run.
    const result = await outcome(
      targetShowing(editPage((grants) => grants.map((grant, index) => (index === 0 ? { ...grant, [field]: value } : grant))))
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.match(legacyDetail(result), new RegExp(`${named} of grant`, "u"));
  }
});

it("a raw page that omits a requested grant fails", async () => {
  const result = await outcome(targetShowing(editPage((grants) => grants.slice(0, 1))));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a review with no raw page read decides nothing, however complete the adapter's rows are", async () => {
  const result = await outcome(targetShowing(({ exchange: _unread, ...review }) => review));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

// Audit findings 1 and 2: the facts must sit in the grant's own row, and the page must be a recorded successful read.
it("facts that sit beside the page's grant id in other objects, not in the grant's row, fail", async () => {
  const result = await outcome(
    targetShowing((review) => {
      const { exchange } = review;
      assert.ok(exchange);
      const grants = (exchange.body as Page).recovery.grants;
      const body = {
        entries: grants.map(({ grant_id, client, source_id, purpose_code, issued_at }) => ({
          grant_id,
          recovery: { grant_id, client },
          debug: { source_id, purpose_code, issued_at },
        })),
      };
      return { ...review, exchange: { ...exchange, body } };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an owner page read that answered an error fails although the adapter's rows are complete", async () => {
  const result = await outcome(
    targetShowing((review) => {
      const { exchange } = review;
      assert.ok(exchange);
      return { ...review, exchange: { ...exchange, status: 500 } };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an owner page with no recorded request is not a product read and decides nothing", async () => {
  const result = await outcome(
    targetShowing((review) => {
      const { exchange } = review;
      assert.ok(exchange);
      const { request: _fabricated, ...unrecorded } = exchange;
      return { ...review, exchange: unrecorded };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
