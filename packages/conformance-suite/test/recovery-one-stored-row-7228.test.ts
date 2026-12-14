// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 7.22-8 (Core 1806) on a deployment that keeps one stored row as both the recovery approval artifact and the retained
// consent evidence. The case judges on the `approved` capture alone, read back through the token route, and only with
// both observations: (a) the approving client's redemption names the approved grant set, and (b) a fresh code redeemed
// as another client is refused. A missing or undecided one is Not run, never Pass. Pattern: lifecycle-recovery-1204.test.ts.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Stage = NonNullable<LifecycleFixture["recoveryProbe"]>["stage"];
type Staged = Awaited<ReturnType<Stage>>;
type Approval = Awaited<ReturnType<NonNullable<Staged["approve"]>>>;

const BINDING = "recovery-review-and-retained-approval-bind-exact-scope";
const TOKEN = "https://fixture.invalid/pdpp/v1/token";
const FOREIGN = "other-registered-client";

function targetWith(rewrite: (approval: Approval) => Approval, proseOnly = false): TargetAdapter {
  const deployment = createLifecycleDeployment();
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-recovery-one-row",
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
        if (!(fixture && probe)) {
          return fixture;
        }
        const stage: Stage = async (...args) => {
          const staged = await probe.stage(...args);
          const { approve, review } = staged;
          if (!approve) {
            return staged;
          }
          return {
            ...staged,
            ...(review && proseOnly && { review: { grants: review.grants } }),
            approve: async () => rewrite(await approve()),
          };
        };
        return { ...fixture, recoveryProbe: { ...probe, stage } };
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
  const scenario = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) => caseId.endsWith(`/${BINDING}`));
  assert.ok(scenario);
  return await runCase(scenario, makeContext(target, []));
};

/** The stand-in's approval as a one-row deployment reports it: no retained capture, (a) and (b) as given. */
const oneRow =
  (foreign: { readonly status: number; readonly body: unknown; readonly clientId?: string } | null, redeemed = true) =>
  (approval: Approval): Approval => {
    const { retained: _retained, ...rest } = approval;
    const { approved } = approval;
    assert.ok(approved, "the stand-in reports the approved binding");
    return {
      ...rest,
      oneStoredRow: true,
      ...(redeemed && {
        redemption: {
          status: 200,
          body: { authorization_details: [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: approved.grantIds }] },
          request: { method: "POST", url: TOKEN },
        },
      }),
      ...(foreign && {
        foreignRedemption: {
          clientId: foreign.clientId ?? FOREIGN,
          status: foreign.status,
          body: foreign.body,
          request: { method: "POST", url: TOKEN },
        },
      }),
    };
  };

const REFUSED = { status: 400, body: { error: "invalid_grant" } };
const ONE_ROW = /one stored approval row/u;
const NO_SECOND = /no second, independent retained capture/u;
const REFUSAL = /HTTP 400 invalid_grant/u;

it("one stored row with (a) and a refused (b) passes, and says there is no second retained capture", async () => {
  const result = await outcome(targetWith(oneRow(REFUSED)));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  const note = result.observation?.provenanceNote ?? "";
  assert.match(note, ONE_ROW);
  assert.match(note, NO_SECOND);
  assert.match(note, REFUSAL);
});

it("one stored row passes when the review states its operations in prose only", async () => {
  const result = await outcome(targetWith(oneRow(REFUSED), true));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("only the approved capture without the one-row declaration stays Not run", async () => {
  const result = await outcome(
    targetWith((approval) => {
      const { retained: _retained, ...rest } = approval;
      return rest;
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.equal(result.reason?.code, "fixture:independent-approval-and-retained-consent-captures");
});

for (const [name, rewrite] of [
  ["no different-client redemption (b)", oneRow(null)],
  ["no approving-client redemption (a)", oneRow(REFUSED, false)],
  ["a different-client redemption that was a service error", oneRow({ status: 503, body: {} })],
  ["a redemption by the approving client offered as (b)", oneRow({ ...REFUSED, clientId: "__same__" })],
] as const) {
  it(`${name} is Not run, never Pass`, async () => {
    const result = await outcome(
      targetWith((approval) => {
        const rewritten = rewrite(approval);
        const foreign = rewritten.foreignRedemption;
        return foreign?.clientId === "__same__" && approval.approved
          ? { ...rewritten, foreignRedemption: { ...foreign, clientId: approval.approved.clientId } }
          : rewritten;
      })
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

it("a different client that redeems the approved code fails", async () => {
  const result = await outcome(targetWith(oneRow({ status: 200, body: { access_token: "x" } })));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a changed approved set still fails on the one-row path", async () => {
  const result = await outcome(
    targetWith((approval) => ({ ...oneRow(REFUSED)(approval), approved: { clientId: "other", grantIds: [] } }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
