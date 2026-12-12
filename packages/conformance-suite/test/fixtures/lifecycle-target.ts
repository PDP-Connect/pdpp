// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A lifecycle target whose fixture and wire replies a test can change, to give a case the one input
// that tells a correct verdict from a wrong one.

import assert from "node:assert/strict";
import type { TargetAdapter } from "../../src/harness/adapter.ts";
import { recordProductExchange } from "../../src/harness/case-exchanges.ts";
import type { LifecycleFixture } from "../../src/harness/lifecycle-deployment.ts";
import type { ConformanceCase } from "../../src/harness/runner.ts";
import { makeContext, runCase } from "../../src/harness/runner.ts";
import type { LifecycleDefect } from "../../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../../src/harness/standins/lifecycle-deployment.ts";
import type { CaseResult } from "../../src/report/result.ts";

export const lifecycleTarget = (
  arrange: (fixture: LifecycleFixture) => Partial<LifecycleFixture> = () => ({}),
  defect?: LifecycleDefect
): TargetAdapter => {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-proof",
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
        return fixture && { ...fixture, ...arrange(fixture) };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
};

/**
 * The stand-in answers its owner review in process, so the suite's recording `fetch` never sees it. A deployed target's
 * owner review goes through that `fetch` (the kit reads the owner routes over HTTP); this records each review the same
 * way, so cases that require a recorded owner reply can pass here.
 */
export const recordedOwnerReview = (fixture: LifecycleFixture): Partial<LifecycleFixture> => {
  const { ownerReview } = fixture;
  return ownerReview
    ? {
        async ownerReview(action, grantIds) {
          const review = await ownerReview(action, grantIds);
          recordProductExchange({
            method: "GET",
            url: `https://fixture.invalid/owner/review?action=${action}`,
            status: 200,
            headers: {},
            body: JSON.stringify(review),
          });
          return review;
        },
      }
    : {};
};

export interface WireRequest {
  readonly body: string;
  readonly method: string;
  readonly url: string;
}

/** Answers one request in place of the target; null lets the real reply through. */
export type WireEdit = (request: WireRequest, forward: () => Promise<Response>) => Promise<Response | null>;

export const unchanged: WireEdit = () => Promise.resolve(null);

/** Runs the case with every fetch passing through the edit. The real fetch is restored afterwards. */
export async function runWithWireEdit(
  scenario: ConformanceCase,
  target: TargetAdapter,
  edit: WireEdit
): Promise<CaseResult> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const request: WireRequest = {
      url: String(input instanceof Request ? input.url : input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : "",
    };
    return (await edit(request, () => real(input, init))) ?? real(input, init);
  }) as typeof fetch;
  try {
    return await runCase(scenario, makeContext(target, []));
  } finally {
    globalThis.fetch = real;
  }
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

/** The real lifecycle reply with each grant row changed, for a target that answers wrongly. */
export const rewriteGrants = async (real: Response, change: (grant: Record<string, unknown>) => void) => {
  const body = (await real.json()) as { grants: Record<string, unknown>[] };
  for (const grant of body.grants) {
    change(grant);
  }
  return json(real.status, body);
};

export const expectFail = (result: CaseResult) => assert.equal(result.outcome, "fail", result.detail ?? "");
