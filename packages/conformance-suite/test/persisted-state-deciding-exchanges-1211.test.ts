// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the persisted-state cases (AS-21 reader, AS-21a family) passed on a live product, but every request and
// response they made reached the run evidence marked as added context, so the report showed no exchange the verdict
// rests on. The probes of the reopened or damaged store, and the fresh authorization after them, are the deciding
// exchanges and stay unmarked.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { installExchangeRecorder } from "../src/harness/case-exchanges.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import type { Evidence } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";

const server = createServer((request, response) => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ path: request.url }));
});
let baseUrl = "";
before(async () => {
  installExchangeRecorder();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

/** A request to the product the recorder sees, as a live product's answer would be. */
const asked = (path: string) => fetch(`${baseUrl}${path}`, { method: "POST", body: "{}" });

const lifecycleTarget = (patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>): TargetAdapter => {
  const deployment = createLifecycleDeployment(undefined);
  return {
    baseUrl,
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

for (const example of ["unknown-version", "unsupported-shape", "missing-binding"] as const) {
  it(`AS-21 ${example} keeps the probes of the reopened store as unmarked exchanges`, async () => {
    const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith(`persisted-reader-rejects-${example}`));
    assert.ok(scenario);
    const result = await runCase(
      scenario,
      makeContext(
        lifecycleTarget((fixture) => {
          let reopened = false;
          return {
            openPersistedAuthorization: async (control, candidate, shape) => {
              reopened = true;
              return (await fixture.openPersistedAuthorization?.(control, candidate, shape)) ?? null;
            },
            introspect: async (token) => {
              if (reopened) {
                await asked("/introspect");
              }
              return fixture.introspect?.(token);
            },
          };
        }),
        []
      )
    );
    assert.equal(result.outcome, "pass");
    const rows = "evidence" in result ? ((result.evidence ?? []) as readonly Evidence[]) : [];
    assert.ok(
      rows.some((row) => !row.appended),
      "no probe of the reopened store was kept as a deciding exchange"
    );
  });
}

it("AS-21a keeps the introspections after the damaged store as unmarked exchanges", async () => {
  const base = createAuthorizationStandIn();
  const family: AuthorizationFamily = {
    ...base,
    introspect: async (token) => {
      await asked("/introspect");
      return base.introspect?.(token);
    },
  };
  const scenario = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-21a/"));
  assert.ok(scenario);
  const results = await runFamilyAssertions(scenario, { families: { authorization: family } });
  const own = results.find(({ caseId }) => caseId.endsWith("@AS-21a"));
  assert.equal(own?.outcome, "pass");
  const rows = (own as { exchanges?: readonly Evidence[] }).exchanges ?? [];
  assert.ok(
    rows.some((row) => !row.appended),
    "no introspection was kept as a deciding exchange"
  );
});
