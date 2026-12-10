// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientRequest } from "../src/harness/client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../src/harness/client-oauth.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { firstUseScenario } from "../src/tests/held-data-pass-through.ts";

async function observedFirstUse(readBeforeAssessment: boolean) {
  const log: ClientRequest[] = [];
  const peer = { lifecycleDown: false, withholdResult: false, log: () => log };
  let authorizations = 0;
  const client = {
    authorize() {
      authorizations += 1;
      assert.equal(peer.withholdResult, authorizations === 1);
      assert.equal(peer.lifecycleDown, authorizations === 1);
      log.push({ method: "POST", path: FIXTURE_AS_PATHS.token, headers: {}, query: {}, responseStatus: 200 });
      if (peer.withholdResult && readBeforeAssessment) {
        log.push({ method: "GET", path: "/v1/streams/synthetic/records", headers: {}, query: {}, responseStatus: 200 });
      }
      // These are in-memory observations; there is no token or outbound request in this test.
      return Promise.resolve({ ok: true, status: 200 });
    },
  };
  const scene = { client, peer } as unknown as Parameters<typeof firstUseScenario>[0];
  const result = await runCase(
    {
      caseId: "CL-20/synthetic-first-use-observation",
      requirementId: "CL-20",
      assertion: "Only an observed record request decides premature use.",
      run: () => firstUseScenario(scene),
    },
    makeContext(new SelfTestAdapter(), [])
  );
  return { outcome: result.outcome, authorizations };
}

test("accepting the incomplete authorization result alone is not premature record use", async () => {
  assert.deepEqual(await observedFirstUse(false), { outcome: "pass", authorizations: 2 });
});

test("an observed record request before a positive assessment still fails", async () => {
  assert.deepEqual(await observedFirstUse(true), { outcome: "fail", authorizations: 1 });
});
