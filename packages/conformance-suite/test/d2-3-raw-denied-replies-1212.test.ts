// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2687 (D2-3): "Only the requested grant_id differs; no field distinguishes those categories." The case compares
// the raw replies the product returned for an uncovered, a foreign and an unknown grant: status, headers and body text,
// not only the decoded entry.

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { outcomeForRecord } from "./fixtures/legacy-record-outcomes.ts";
import { targetWith } from "./fixtures/lifecycle-decided.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

realExpiry.lifetimeMs = 3200;
realExpiry.marginMs = 600;

const SUFFIX = "D2-expired-token-and-indistinguishable-grant-errors";

/** Runs the D2 case; `edit` may replace the second invalid_grant reply the product gives. */
async function d2(t: TestContext, edit: (reply: Response, text: string) => Response | undefined) {
  const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId.endsWith(`/${SUFFIX}`));
  assert.ok(scenario);
  const { fetch } = globalThis;
  let denied = 0;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const reply = await fetch(input, init);
    if (!(typeof init?.body === "string" && reply.headers.get("content-type")?.includes("json"))) {
      return reply;
    }
    const text = await reply.clone().text();
    if (!text.includes('"invalid_grant"')) {
      return reply;
    }
    denied += 1;
    return (denied === 2 ? edit(reply, text) : undefined) ?? reply;
  });
  const result = await runCase(scenario, makeContext(targetWith(() => ({})), []));
  assert.ok(denied >= 3, "the case asked for three denied categories");
  return outcomeForRecord(result, "D2-3");
}

it("D2-3 passes when the three denied replies match in status, headers and body text", async (t) => {
  const result = await d2(t, () => undefined);
  assert.equal(legacyOutcomeName(result?.outcome), "pass", JSON.stringify(result));
});

it("D2-3 fails when one denied category carries a header the others do not", async (t) => {
  const result = await d2(t, (reply, text) => {
    const headers = new Headers(reply.headers);
    headers.set("x-grant-lookup", "foreign-client");
    return new Response(text, { status: reply.status, headers });
  });
  assert.equal(legacyOutcomeName(result?.outcome), "fail", JSON.stringify(result));
});

it("D2-3 fails when one denied category has the same fields but different raw body text", async (t) => {
  const result = await d2(t, (reply, text) => {
    const reformatted = JSON.stringify(JSON.parse(text), null, 2);
    return new Response(reformatted, { status: reply.status, headers: reply.headers });
  });
  assert.equal(legacyOutcomeName(result?.outcome), "fail", JSON.stringify(result));
});

it("D2-3 ignores a header that differs only because of the transport (date, request id)", async (t) => {
  const result = await d2(t, (reply, text) => {
    const headers = new Headers(reply.headers);
    headers.set("x-request-id", "request-two");
    headers.set("date", "Fri, 12 Dec 2026 00:00:00 GMT");
    return new Response(text, { status: reply.status, headers });
  });
  assert.equal(legacyOutcomeName(result?.outcome), "pass", JSON.stringify(result));
});

it("D2-3 fails when one denied category sets server-timing the others lack", async (t) => {
  const result = await d2(t, (reply, text) => {
    const headers = new Headers(reply.headers);
    headers.set("server-timing", 'foreign-lookup;dur=1');
    return new Response(text, { status: reply.status, headers });
  });
  assert.equal(legacyOutcomeName(result?.outcome), "fail", JSON.stringify(result));
});

it("D2-3 fails when one denied category sets etag the others lack", async (t) => {
  const result = await d2(t, (reply, text) => {
    const headers = new Headers(reply.headers);
    headers.set("etag", 'W/"foreign"');
    return new Response(text, { status: reply.status, headers });
  });
  assert.equal(legacyOutcomeName(result?.outcome), "fail", JSON.stringify(result));
});
