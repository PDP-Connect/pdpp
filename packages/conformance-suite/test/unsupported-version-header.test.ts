// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_METADATA_CASES } from "../src/tests/resource-metadata.ts";

test("a decoded unsupported-version refusal must not identify any selected contract", async () => {
  const selected = RESOURCE_METADATA_CASES.find(({ caseId }) => caseId.endsWith("/unsupported-version-is-not-echoed"));
  assert.ok(selected);
  const adapter = new SelfTestAdapter();
  const { streams } = await adapter.setup();
  const original = globalThis.fetch;
  let responseVersion: string | undefined;
  let observed = 0;
  try {
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      if (!request.url.startsWith(adapter.baseUrl) || request.headers.get("PDPP-Version") !== "0.1.0") {
        return original(input, init);
      }
      observed++;
      return Promise.resolve(
        Response.json(
          { error: { type: "invalid_request_error", code: "unsupported_version", param: "PDPP-Version" } },
          { status: 400, headers: responseVersion === undefined ? {} : { "PDPP-Version": responseVersion } }
        )
      );
    };
    const run = () => runCase(selected, makeContext(adapter, streams));
    assert.equal((await run()).outcome, "pass");
    responseVersion = "0.1";
    assert.equal((await run()).outcome, "fail");
    assert.equal(observed, 2);
  } finally {
    globalThis.fetch = original;
    await adapter.teardown();
  }
});
