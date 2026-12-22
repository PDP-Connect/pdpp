// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionOutcome, Evidence } from "../src/report/result.ts";
import { callbackBoundVerdict, grantContentIn } from "../src/tests/authorization-family-grants.ts";
import { refusalCallbackParameters } from "../src/tests/authorization-family-support.ts";

test("a refusal callback binds a sent state and identifies exactly one error", () => {
  const verdict = (query: string, state?: string) => refusalCallbackParameters(new URLSearchParams(query), state);
  assert.equal(verdict("error=access_denied&state=expected", "expected"), true);
  assert.equal(verdict("error=access_denied", "expected"), false);
  assert.equal(verdict("error=access_denied&state=other", "expected"), false);
  assert.equal(verdict("error=access_denied&state=expected&state=expected", "expected"), false);
  assert.equal(verdict("error=access_denied&error=access_denied", undefined), false);
  assert.equal(verdict("error=invalid_request", undefined), false);
  assert.equal(verdict("error=access_denied", undefined), true);
});

const REDIRECT = "https://app.example.com/callback";
const PASS: AssertionOutcome = { outcome: "pass", evidence: [{ source: "x", observation: "ok" }] };
const ISSUED = ["grt_0123456789abcdef01234567", "tok-access-0123456789", "tok-refresh-0123456789", "fixture_items"];
const GRANT_CONTENT_DETAIL = /parameter handoff carries grant content/u;
const encode = (text: string) => Buffer.from(text).toString("base64url");
const callbackWith = (extra: Record<string, string>) =>
  new URLSearchParams({ code: "c", state: "synthetic-authorization-state", ...extra });
/** The recorded callback row the page tool keeps: the landed navigation, as the recorder wrote it. */
const rowFor = (query: URLSearchParams, path = "/callback"): Evidence =>
  ({
    source: "x",
    observation: "HTTP 200",
    wire: { request: { target: `${path}?${query}`, headers: {} }, response: { headers: {}, body: "" } },
  }) as unknown as Evidence;
/** The verdict for a callback whose live value and recorded value are the same. */
const judge = (extra: Record<string, string>, verdict: AssertionOutcome = PASS) => {
  const query = callbackWith(extra);
  return callbackBoundVerdict(verdict, query, REDIRECT, ISSUED, [rowFor(query)]);
};

test("an opaque extension parameter is no fault: the verdict stands", () => {
  const verdict = judge({ handoff: "Zm9vYmFyYmF6cXV4" });
  assert.equal(verdict.outcome, "pass");
  assert.equal(judge({ handoff: "k3n2-opaque-session-ticket" }).outcome, "pass");
});

test("a parameter that embeds a grant id or token fails, naming the parameter", () => {
  const values = {
    plain: "grt_0123456789abcdef01234567",
    base64url: encode("grant=grt_ffffffffffffffffffffffff"),
    json: encode(JSON.stringify({ grant_id: "x" })),
    jwt: `${encode('{"alg":"none"}')}.${encode(JSON.stringify({ streams: ["fixture_items"] }))}.sig`,
    issuedToken: encode("tok-access-0123456789"),
    bearer: "Bearer abcdefghijkl",
  };
  for (const [kind, value] of Object.entries(values)) {
    const verdict = judge({ handoff: value });
    assert.equal(verdict.outcome, "fail", kind);
    assert.match(verdict.outcome === "fail" ? verdict.detail : "", GRANT_CONTENT_DETAIL, kind);
  }
});

test("a registered query parameter or a known one is not judged", () => {
  assert.equal(judge({ iss: "https://issuer.example" }).outcome, "pass");
  assert.equal(
    (() => {
      const query = callbackWith({ tenant: "grt_0123456789abcdef01234567" });
      return callbackBoundVerdict(PASS, query, `${REDIRECT}?tenant=a`, ISSUED, [rowFor(query)]).outcome;
    })(),
    "pass"
  );
});

test("a value the evidence did not keep is not run", () => {
  assert.equal(judge({ handoff: "[redacted]" }).outcome, "not-run");
});

test("the verdict reads the recorded row, not the live value", () => {
  const live = callbackWith({ handoff: "grt_0123456789abcdef01234567" });
  const recordedOpaque = rowFor(callbackWith({ handoff: "k3n2-opaque-session-ticket" }));
  assert.equal(callbackBoundVerdict(PASS, live, REDIRECT, ISSUED, [recordedOpaque]).outcome, "pass");
  const recordedGrant = rowFor(live);
  const opaqueLive = callbackWith({ handoff: "k3n2-opaque-session-ticket" });
  assert.equal(callbackBoundVerdict(PASS, opaqueLive, REDIRECT, ISSUED, [recordedGrant]).outcome, "fail");
});

test("a missing callback row, or a row for another path, is not run", () => {
  const live = callbackWith({ handoff: "k3n2-opaque-session-ticket" });
  assert.equal(callbackBoundVerdict(PASS, live, REDIRECT, ISSUED, []).outcome, "not-run");
  assert.equal(callbackBoundVerdict(PASS, live, REDIRECT, ISSUED, [rowFor(live, "/other")]).outcome, "not-run");
});

test("a callback with no extra parameter needs no row", () => {
  assert.equal(callbackBoundVerdict(PASS, callbackWith({}), REDIRECT, ISSUED, []).outcome, "pass");
});

test("a verdict that is not a pass is left alone", () => {
  const fail: AssertionOutcome = { outcome: "fail", detail: "d", evidence: [{ source: "x", observation: "d" }] };
  assert.equal(judge({ handoff: "grt_0123456789abcdef01234567" }, fail), fail);
});

test("grantContentIn finds nothing in an opaque value", () => {
  assert.equal(grantContentIn("a8Fk29xQ", ISSUED), undefined);
});

test("a callback the decision route's own reply names is the recorded callback", () => {
  const query = callbackWith({ handoff: "k3n2-opaque-session-ticket" });
  const reply = (body: string, headers: Record<string, string> = {}) =>
    ({ source: "x", observation: "HTTP 200", wire: { request: { target: "/api/decide", headers: {} }, response: { headers, body } } }) as unknown as Evidence;
  assert.equal(callbackBoundVerdict(PASS, query, REDIRECT, ISSUED, [reply(JSON.stringify({ redirect_uri: `${REDIRECT}?${query}` }))]).outcome, "pass");
  assert.equal(callbackBoundVerdict(PASS, query, REDIRECT, ISSUED, [reply("", { Location: `${REDIRECT}?${query}` })]).outcome, "pass");
  const leaked = callbackWith({ handoff: "grt_0123456789abcdef01234567" });
  assert.equal(callbackBoundVerdict(PASS, leaked, REDIRECT, ISSUED, [reply(JSON.stringify({ redirect_uri: `${REDIRECT}?${leaked}` }))]).outcome, "fail");
  assert.equal(callbackBoundVerdict(PASS, query, REDIRECT, ISSUED, [reply("{}")]).outcome, "not-run");
});

test("a callback the suite's own listener recorded counts as the recorded exchange", async () => {
  const { recordProductExchange, withExchangeLog } = await import("../src/harness/case-exchanges.ts");
  const query = callbackWith({ handoff: "k3n2-opaque-session-ticket" });
  const { exchanges } = await withExchangeLog(async () => {
    recordProductExchange({ method: "GET", url: `http://127.0.0.1:41234/callback?${query}`, status: 200 });
  });
  assert.equal(callbackBoundVerdict(PASS, query, "http://127.0.0.1:41234/callback", ISSUED, exchanges).outcome, "pass");
  // Broken twin: with no recorded row, the same callback is not judged.
  assert.equal(callbackBoundVerdict(PASS, query, "http://127.0.0.1:41234/callback", ISSUED, []).outcome, "not-run");
});
