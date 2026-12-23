// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import type { CaseVerdict } from "../src/harness/runner.ts";
import { pass } from "../src/harness/runner.ts";
import type { LifecycleScenario } from "../src/tests/lifecycle-case.ts";
import { lifecycleCase } from "../src/tests/lifecycle-case.ts";

const grant = { grantId: "g", accessToken: "t" };
const issuer = "https://as.example";
const metadataUrl = `${issuer}/.well-known/oauth-authorization-server`;

async function exercise(scenario: LifecycleScenario): Promise<CaseVerdict> {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) =>
    (input instanceof Request ? input.url : String(input)) === metadataUrl
      ? Response.json({ issuer, pdpp_grant_lifecycle_endpoint: `${issuer}/lifecycle` })
      : Response.json({ grants: [] })) as typeof fetch;
  try {
    const testCase = lifecycleCase("LC-1", "recorded", "Recorded exchange", "adapter-observed", scenario);
    return await testCase.run({
      adapter: {
        lifecycleDeployment: {
          adapterId: "test",
          operationSurfaces: ["operation"],
          storageSurfaces: ["storage"],
          failureDomains: ["domain"],
          open: async () => ({ metadataIssuer: issuer, metadataUrl, close: async () => undefined }),
        },
      },
    } as unknown as Parameters<typeof testCase.run>[0]);
  } finally {
    globalThis.fetch = original;
  }
}

test("a lifecycle pass that cites no evidence carries only the last lifecycle read, not its setup lookups", async () => {
  const verdict = await exercise(async (_fixture, lifecycle) => {
    await lifecycle(grant as never);
    await lifecycle(grant as never);
    return pass();
  });
  assert.equal(verdict.outcome, "pass");
  assert.equal("evidence" in verdict ? verdict.evidence?.length : 0, 1);
  assert.equal("evidence" in verdict ? verdict.evidence?.[0]?.response.status : 0, 200);
});

test("a lifecycle pass that read nothing from the endpoint stays without evidence", async () => {
  const verdict = await exercise(async () => pass());
  assert.equal(verdict.outcome, "pass");
  assert.equal("evidence" in verdict && verdict.evidence !== undefined, false);
});

test("a lifecycle failure is returned unchanged", async () => {
  const verdict = await exercise(async (_fixture, lifecycle) => {
    await lifecycle(grant as never);
    return { outcome: "fail", detail: "observed violation" };
  });
  assert.equal(verdict.outcome, "fail");
  assert.equal("evidence" in verdict && verdict.evidence !== undefined, false);
});
