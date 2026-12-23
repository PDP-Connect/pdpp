// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const HTTP_OK = /HTTP 200/u;

const probes = [
  ["7-1808-0", "AS-47", "POST token endpoint (authorization code)"],
  ["7-1746-3", "S10-revocation-12b", "POST lifecycle endpoint"],
] as const;

for (const [id, fault, route] of probes) {
  for (const pushedRequests of [true, false]) {
    test(`${id}: exact lifecycle verdict, clean and faulted, PAR=${pushedRequests}`, async () => {
      const testCase = TOKEN_LIFECYCLE_CASES.find(({ requirements }) => requirements[0]?.id === id);
      assert.ok(testCase, `${id} has no registered deciding exchange`);
      const registration =
        id === "7-1746-3" ? { clientId: "conformance-client", clientSecret: "synthetic-fixture-only" } : undefined;
      const peer = await startClientFixture(undefined, registration, undefined, undefined, {
        // 7-1746-3 waits a real second between its two requests, so the stand-in follows real time for it.
        clock: id === "7-1746-3" ? () => Date.now() : () => Date.parse("2026-12-01T00:00:00Z"),
        pushedRequests,
      });
      try {
        const tokens = peer.tokenLifecycle;
        const [clean] = await runFamilyAssertions(testCase, { families: { tokens } });
        assert.equal(clean?.outcome, "pass");
        if (clean?.outcome === "pass") {
          assert.ok(clean.evidence.some((entry) => entry.source === route && HTTP_OK.test(entry.observation)));
        }
        tokens.fault(fault);
        const [wrong] = await runFamilyAssertions(testCase, { families: { tokens } });
        assert.equal(wrong?.outcome, "fail");
        if (wrong?.outcome === "fail") {
          assert.ok(wrong.evidence.some((entry) => entry.source === route && HTTP_OK.test(entry.observation)));
        }
      } finally {
        await peer.close();
      }
    });
  }
}
