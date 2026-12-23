// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const caseToRun = RESOURCE_SERVER_CASES.find((entry) => entry.caseId === "RS-16/protected-resource-metadata-published");
assert.ok(caseToRun);

for (const status of [429, 503]) {
  it(`RS-16 leaves protected-resource metadata answered ${status} not verified`, async (t) => {
    const adapter = new SelfTestAdapter();
    const originalFetch = globalThis.fetch.bind(globalThis);
    let interrupted = 0;
    t.mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => {
      const url = new URL(args[0] instanceof Request ? args[0].url : args[0].toString());
      if (url.pathname.endsWith("/.well-known/oauth-protected-resource")) {
        interrupted += 1;
        return Promise.resolve(new Response(JSON.stringify({ error: { code: "rate_limit_exceeded" } }), { status }));
      }
      return originalFetch(...args);
    });
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(caseToRun, makeContext(adapter, streams));
      assert.equal(interrupted, 1, "the metadata leg was intercepted");
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    } finally {
      await adapter.teardown();
    }
  });
}
