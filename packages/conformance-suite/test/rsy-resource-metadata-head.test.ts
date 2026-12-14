// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-11 version and HEAD confirmation: the HEAD leg must be a successful read, not any status that
// carries the version header.
//
// Protected risk: a server whose HEAD on the records endpoint answers 404 or 500 with `PDPP-Version: 0.1`
// and no body passes the case, although the selected-contract HEAD response failed.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_METADATA_CASES } from "../src/tests/resource-metadata.ts";
import { startEditProxy } from "./fixtures/edit-proxy.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const CASE = "RS-11/exact-version-and-response-confirmation-variants";

async function judge(headStatus: number | undefined) {
  const inner = new SelfTestAdapter();
  const { streams } = await inner.setup();
  const proxy = await startEditProxy(inner.baseUrl, {
    edit: (exchange, answer) =>
      exchange.method === "HEAD" && headStatus !== undefined
        ? { ...answer, status: headStatus, headers: { ...answer.headers, "pdpp-version": "0.1" } }
        : answer,
  });
  try {
    const adapter = Object.create(inner, { baseUrl: { value: proxy.origin } }) as typeof inner;
    const found = RESOURCE_METADATA_CASES.find(({ caseId }) => caseId === CASE);
    assert.ok(found);
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    await proxy.close();
    await inner.teardown();
  }
}

describe("RS-11 HEAD leg", () => {
  it("passes a server whose HEAD succeeds", async () => {
    const result = await judge(undefined);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
  for (const status of [404, 405, 500]) {
    it(`does not pass a HEAD that answers ${status} with the version header`, async () => {
      const result = await judge(status);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${status}: ${legacyDetail(result)}`);
    });
  }
});

describe("RS-11 HEAD leg, header and body", () => {
  it("fails a successful HEAD that omits the version header", async () => {
    const inner = new SelfTestAdapter();
    const { streams } = await inner.setup();
    const proxy = await startEditProxy(inner.baseUrl, {
      edit: (exchange, answer) => {
        if (exchange.method !== "HEAD") {
          return answer;
        }
        const { "pdpp-version": _dropped, ...headers } = answer.headers;
        return { ...answer, headers };
      },
    });
    try {
      const adapter = Object.create(inner, { baseUrl: { value: proxy.origin } }) as typeof inner;
      const found = RESOURCE_METADATA_CASES.find(({ caseId }) => caseId === CASE);
      assert.ok(found);
      const result = await runCase(found, makeContext(adapter, streams));
      assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    } finally {
      await proxy.close();
      await inner.teardown();
    }
  });
});
