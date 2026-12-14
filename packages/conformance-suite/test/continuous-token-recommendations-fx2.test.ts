// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { CONTINUOUS_TOKEN_RECOMMENDATION_CASES } from "../src/tests/continuous-token-recommendations.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const recommendationCase = (suffix: string) => {
  const testCase = CONTINUOUS_TOKEN_RECOMMENDATION_CASES.find(({ caseId }) => caseId.endsWith(suffix));
  assert.ok(testCase);
  return testCase;
};

it("does not pass a refresh-family recommendation without observing a renewal", async () => {
  const testCase = CONTINUOUS_TOKEN_RECOMMENDATION_CASES.find(({ caseId }) =>
    caseId.endsWith("continuous-grant-token-is-issued-from-a-refresh-family")
  );
  assert.ok(testCase);
  const deployment = createLifecycleDeployment();
  const adapter = {
    lifecycleDeployment: {
      ...deployment,
      async open(...args: Parameters<typeof deployment.open>) {
        const fixture = await deployment.open(...args);
        assert.ok(fixture);
        const { exchangeRefresh: _unobserved, ...withoutRefreshObservation } = fixture;
        return withoutRefreshObservation;
      },
    },
  } as unknown as TargetAdapter;
  const result = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
});

it("leaves successor expiry unverified when renewal is missing, unavailable, or undecidable", async () => {
  const testCase = recommendationCase("continuous-access-token-has-a-finite-expiration");
  await Promise.all(
    (["missing", "unavailable", "no-expiry", "initial-undecidable"] as const).map(async (refreshResult) => {
      const deployment = createLifecycleDeployment();
      const adapter = {
        lifecycleDeployment: {
          ...deployment,
          async open(...args: Parameters<typeof deployment.open>) {
            const fixture = await deployment.open(...args);
            assert.ok(fixture);
            const { issue } = fixture;
            const rewritten = {
              ...fixture,
              introspect: async () => ({ active: true }),
              async issue(options: Parameters<typeof issue>[0]) {
                const first = await issue(options);
                if (first && refreshResult === "initial-undecidable") {
                  const { refreshToken: _noRefresh, ...withoutRefresh } = first;
                  return { ...withoutRefresh, tokenResponseBody: { access_token: first.accessToken } };
                }
                return (
                  first && {
                    ...first,
                    tokenResponseBody: {
                      access_token: first.accessToken,
                      expires_in: 3600,
                      ...(first.refreshToken && { refresh_token: first.refreshToken }),
                    },
                  }
                );
              },
            };
            if (refreshResult === "missing") {
              const { exchangeRefresh: _missing, ...withoutRefresh } = rewritten;
              return withoutRefresh;
            }
            return {
              ...rewritten,
              exchangeRefresh: async () =>
                refreshResult === "unavailable"
                  ? { status: 503 }
                  : {
                      status: 200,
                      accessToken: "synthetic-successor",
                      tokenResponseBody: { access_token: "synthetic-successor" },
                    },
            };
          },
        },
      } as unknown as TargetAdapter;
      const result = await runCase(testCase, makeContext(adapter, []));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${refreshResult}: ${JSON.stringify(result)}`);
    })
  );
});

it("does not infer a refresh-family advisory from a malformed metadata list or missing exchange", async () => {
  const testCase = recommendationCase("continuous-grant-token-is-issued-from-a-refresh-family");
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ grant_types_supported: [42] }));
  });
  await listenLoopback(server);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const deployment = createLifecycleDeployment();
    const adapter = {
      lifecycleDeployment: {
        ...deployment,
        async open(...args: Parameters<typeof deployment.open>) {
          const fixture = await deployment.open(...args);
          assert.ok(fixture);
          const { issue } = fixture;
          return {
            ...fixture,
            metadataUrl: `http://127.0.0.1:${address.port}/metadata`,
            async issue(options: Parameters<typeof issue>[0]) {
              const first = await issue(options);
              if (!first) {
                return null;
              }
              const { refreshToken: _noRefresh, tokenResponseBody: _noResponse, ...normalized } = first;
              return normalized;
            },
          };
        },
      },
    } as unknown as TargetAdapter;
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  } finally {
    await closeLoopback(server);
  }
});
