// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

test("a published issuer is verified independently of the missing Core query base", async () => {
  const peer = await startResourceStandIn();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/.well-known/oauth-protected-resource") {
      return Promise.resolve(
        request.headers.has("PDPP-Version")
          ? Response.json({ error: { code: "unsupported_version", type: "invalid_request_error" } }, { status: 400 })
          : Response.json({ authorization_servers: ["https://issuer.example"] })
      );
    }
    return nativeFetch(input, init);
  };
  try {
    const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
    assert.ok(probe);
    const result = await runFamilyAssertions(probe, { families: { resources: peer } });
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2054a"))?.outcome, "pass");
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2044a"))?.outcome, "fail");
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});
