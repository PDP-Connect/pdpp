// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { GRANT_INTEGRITY_CASES } from "../src/tests/grant-integrity.ts";
import { REVOCATION_TIMING } from "../src/tests/grant-lifecycle.ts";

it("checks both family access tokens through one deadline and preserves the observed served-token failure", async () => {
  const testCase = GRANT_INTEGRITY_CASES.find(({ caseId }) => caseId === "AS-20/refresh-reuse-revokes-the-family");
  assert.ok(testCase);
  let replayed = false;
  const server = createServer((request, response) => {
    const token = request.headers.authorization?.replace("Bearer ", "");
    if (token === "pre-rotation" || (token === "successor" && !replayed)) {
      response.writeHead(200, { "content-type": "application/json", "PDPP-Version": "0.1" });
      response.end(JSON.stringify({ object: "list", data: [{ id: "row" }] }));
      return;
    }
    response.writeHead(503, { "content-type": "application/json", "PDPP-Version": "0.1" });
    response.end(JSON.stringify({ error: "temporarily_unavailable" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const previous = { ...REVOCATION_TIMING };
  REVOCATION_TIMING.ceilingMs = 25;
  REVOCATION_TIMING.pollIntervalMs = 2;
  REVOCATION_TIMING.slowPollAfterMs = 5;
  REVOCATION_TIMING.slowPollIntervalMs = 2;
  try {
    const adapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
      capabilities: { refreshTokens: true },
      issueRefreshableGrant() {
        let exchanges = 0;
        const first = {
          accessToken: "pre-rotation",
          refreshToken: "old-refresh",
          refresh() {
            exchanges += 1;
            if (exchanges === 1) {
              return { accessToken: "successor", refreshToken: "new-refresh" };
            }
            replayed = true;
            return { status: 400, errorCode: "invalid_grant" };
          },
        };
        return Promise.resolve(first);
      },
      coLocatedIntrospect: async () => ({ status: 200, json: { active: false }, evidence: [] }),
    } as unknown as TargetAdapter;
    const result = await runCase(
      testCase,
      makeContext(adapter, [
        { name: "items", fields: ["id"], recordCount: 1, primaryKey: ["id"], semantics: "mutable_state" },
      ])
    );
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  } finally {
    Object.assign(REVOCATION_TIMING, previous);
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
