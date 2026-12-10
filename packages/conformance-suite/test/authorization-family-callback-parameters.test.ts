// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionOutcome } from "../src/report/result.ts";
import { callbackBoundVerdict, grantContentIn } from "../src/tests/authorization-family-grants.ts";

const REDIRECT = "https://app.example.com/callback";
const PASS: AssertionOutcome = { outcome: "pass", evidence: [{ source: "x", observation: "ok" }] };
const ISSUED = ["grt_0123456789abcdef01234567", "tok-access-0123456789", "tok-refresh-0123456789", "fixture_items"];
const GRANT_CONTENT_DETAIL = /parameter handoff carries grant content/u;
const encode = (text: string) => Buffer.from(text).toString("base64url");
const callbackWith = (extra: Record<string, string>) =>
  new URLSearchParams({ code: "c", state: "synthetic-authorization-state", ...extra });

test("an opaque extension parameter is no fault: the verdict stands", () => {
  const verdict = callbackBoundVerdict(PASS, callbackWith({ handoff: "Zm9vYmFyYmF6cXV4" }), REDIRECT, ISSUED);
  assert.equal(verdict.outcome, "pass");
  assert.equal(
    callbackBoundVerdict(PASS, callbackWith({ handoff: "k3n2-opaque-session-ticket" }), REDIRECT, ISSUED).outcome,
    "pass"
  );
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
    const verdict = callbackBoundVerdict(PASS, callbackWith({ handoff: value }), REDIRECT, ISSUED);
    assert.equal(verdict.outcome, "fail", kind);
    assert.match(verdict.outcome === "fail" ? verdict.detail : "", GRANT_CONTENT_DETAIL, kind);
  }
});

test("a registered query parameter or a known one is not judged", () => {
  assert.equal(
    callbackBoundVerdict(PASS, callbackWith({ iss: "https://issuer.example" }), REDIRECT, ISSUED).outcome,
    "pass"
  );
  assert.equal(
    callbackBoundVerdict(PASS, callbackWith({ tenant: "grt_0123456789abcdef01234567" }), `${REDIRECT}?tenant=a`, ISSUED)
      .outcome,
    "pass"
  );
});

test("a value the evidence did not keep is not run", () => {
  const verdict = callbackBoundVerdict(PASS, callbackWith({ handoff: "[redacted]" }), REDIRECT, ISSUED);
  assert.equal(verdict.outcome, "not-run");
});

test("a verdict that is not a pass is left alone", () => {
  const fail: AssertionOutcome = { outcome: "fail", detail: "d", evidence: [{ source: "x", observation: "d" }] };
  assert.equal(
    callbackBoundVerdict(fail, callbackWith({ handoff: "grt_0123456789abcdef01234567" }), REDIRECT, ISSUED),
    fail
  );
});

test("grantContentIn finds nothing in an opaque value", () => {
  assert.equal(grantContentIn("a8Fk29xQ", ISSUED), undefined);
});
