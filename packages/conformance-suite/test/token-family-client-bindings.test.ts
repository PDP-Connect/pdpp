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
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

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

// An answer that is not a decoded introspection response lacks the member only because nothing was read: it decides
// nothing, whatever the resource server's channel carries.
for (const [label, answer] of [
  ["unavailable with HTTP 503", { status: 503, body: { error: "temporarily_unavailable" } }],
  ["answered 200 with an undecodable body", { status: 200, body: "<html>bad gateway</html>" }],
  ["answered 200 with an empty object", { status: 200, body: {} }],
] as const) {
  test(`AS-18b and 8.3-18 are Not verified when the client's own introspection call is ${label}`, async () => {
    const results = await Promise.all(
      ["AS-18b", "8.3-18"].map(async (record) => ({
        record,
        result: await as18b(
          (family) => ({
            introspect: (token) => withBindings(family.introspect(token)),
            introspectAsClient: () => Promise.resolve(answer),
          }),
          record
        ),
      }))
    );
    for (const { record, result } of results) {
      assert.equal(result.outcome, "not-verified", `${record}: ${JSON.stringify(result)}`);
    }
  });
}

// A refusal is the AS returning the client nothing there. It decides the record only with a control that the member
// exists on the resource server's channel for this token, and only when no client-facing output carries it.
for (const status of [401, 403]) {
  test(`AS-18b and 8.3-18 pass when the client's own call is refused with HTTP ${status} and the RS channel carries bindings`, async () => {
    for (const record of ["AS-18b", "8.3-18"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one fixture peer at a time.
      const result = await as18b(
        (family) => ({
          introspect: (token) => withBindings(family.introspect(token)),
          introspectAsClient: () => Promise.resolve({ status, body: { error: "invalid_client" } }),
        }),
        record
      );
      assert.equal(result.outcome, "pass", `${record}: ${JSON.stringify(result)}`);
    }
  });
}

// The fixture's own resource-server introspection names the token's instance bindings since 0986a35bdd, so a channel
// that shows none is built here, as the premise of this test.
const withoutBindings = async (answer: Promise<unknown>) => {
  const { pdpp_instance_bindings: _bindings, ...rest } = (await answer) as Record<string, unknown>;
  return rest;
};

test("AS-18b is Not verified when the client's call is refused and the RS channel shows no bindings to withhold", async () => {
  const result = await as18b((family) => ({
    introspect: (token) => withoutBindings(family.introspect(token)),
    introspectAsClient: () => Promise.resolve({ status: 401, body: { error: "invalid_client" } }),
  }));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("AS-18b fails when the refusal body itself carries bindings", async () => {
  const result = await as18b((family) => ({
    introspect: (token) => withBindings(family.introspect(token)),
    introspectAsClient: () =>
      Promise.resolve({ status: 401, body: { error: "invalid_client", pdpp_instance_bindings: BINDINGS } }),
  }));
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-18b passes on a decoded 200 introspection answer to the client that carries no bindings", async () => {
  const result = await as18b((family) => ({
    introspectAsClient: async (token) => {
      const { pdpp_instance_bindings: _rsOnly, ...body } = (await family.introspect(token)) as Record<string, unknown>;
      return { status: 200, body };
    },
  }));
  assert.equal(result.outcome, "pass", JSON.stringify(result));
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

// The members of an introspection response are judged on a successful answer: a 503 JSON error is not the response.
for (const status of [429, 503]) {
  test(`8.L1995a is Not verified, not Fail, when the introspection answer is HTTP ${status} with a JSON error`, async () => {
    const result = await as18b(
      () => ({ introspect: () => Promise.resolve({ status, body: { error: "temporarily_unavailable" } }) }),
      "8.L1995a"
    );
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  });
}
