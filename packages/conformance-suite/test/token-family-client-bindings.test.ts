// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-18b ("Never returns `pdpp_instance_bindings` to a client", Core 2534) is judged on what the client itself
// receives: the token response and the introspection answer to the client's own credential. The family's
// `introspect` is the resource server's channel, where Core 2002 puts the bindings, so a binding there is no
// leak to a client.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import type { LegacyAssertionResult } from "../src/report/interim-legacy.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const CASE_ID = "8.L1995a/token-family-introspection-response-members";
const CLIENT_CHANNEL_INPUT = /introspection answer to the client's own credential/u;
const BINDINGS = [{ source_id: "https://source.example", stream: "s", instance_id: "h", rs_instance: "i" }];

type Channels = Pick<TokenLifecycleFamily, "introspect" | "introspectAsClient">;

async function as18b(
  channels: (family: TokenLifecycleFamily) => Partial<Channels>,
  record = "AS-18b"
): Promise<LegacyAssertionResult> {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, {
    clock: () => Date.parse("2026-12-01T00:00:00Z"),
  });
  try {
    const { introspectAsClient: _clientChannel, ...base } = peer.tokenLifecycle;
    const family: TokenLifecycleFamily = { ...base, ...channels(peer.tokenLifecycle) };
    const results = await runLegacyFamilyAssertions(testCase, { families: { tokens: family } });
    const result = results.find(({ caseId }) => caseId === `${CASE_ID}@${record}`);
    assert.ok(result, JSON.stringify(results));
    return result;
  } finally {
    await peer.close();
  }
}

const withBindings = async (answer: Promise<unknown>) => ({
  ...((await answer) as object),
  pdpp_instance_bindings: BINDINGS,
});

test("bindings on the resource server's introspection channel do not fail AS-18b when the client's own call is refused", async () => {
  const result = await as18b((family) => ({
    introspect: (token) => withBindings(family.introspect(token)),
    introspectAsClient: () => Promise.resolve({ status: 401, body: { error: "invalid_client" } }),
  }));
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  assert.ok(
    result.outcome === "pass" && result.evidence.some(({ observation }) => observation.includes("HTTP 401")),
    JSON.stringify(result)
  );
});

test("AS-18b fails when the client's own introspection call is answered with bindings", async () => {
  const result = await as18b((family) => ({
    introspectAsClient: async (token) => ({ status: 200, body: await withBindings(family.introspect(token)) }),
  }));
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("without a client channel AS-18b is Not verified naming it, even when the RS channel carries bindings", async () => {
  const result = await as18b((family) => ({ introspect: (token) => withBindings(family.introspect(token)) }));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(result.outcome === "not-verified" ? result.missingInput : "", CLIENT_CHANNEL_INPUT);
});

// Core 2014 repeats Core 2534: 8.3-18 is the same client-facing duty as AS-18b and takes the same observation.
test("8.3-18 takes the client-channel observation AS-18b takes", async () => {
  const refused = await as18b(
    (family) => ({
      introspect: (token) => withBindings(family.introspect(token)),
      introspectAsClient: () => Promise.resolve({ status: 401, body: { error: "invalid_client" } }),
    }),
    "8.3-18"
  );
  assert.equal(refused.outcome, "pass", JSON.stringify(refused));
  const leaked = await as18b(
    (family) => ({
      introspectAsClient: async (token) => ({ status: 200, body: await withBindings(family.introspect(token)) }),
    }),
    "8.3-18"
  );
  assert.equal(leaked.outcome, "fail", JSON.stringify(leaked));
  const unobserved = await as18b(
    (family) => ({ introspect: (token) => withBindings(family.introspect(token)) }),
    "8.3-18"
  );
  assert.equal(unobserved.outcome, "not-verified", JSON.stringify(unobserved));
  assert.match(unobserved.outcome === "not-verified" ? unobserved.missingInput : "", CLIENT_CHANNEL_INPUT);
});
