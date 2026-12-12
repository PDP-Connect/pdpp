// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ClientRequest } from "../src/harness/client-adapter.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import {
  authorizationMarkers,
  isUnrecognisedAuthorizationAttempt,
  peerRequestEvidence,
  unrecognisedAttemptReason,
} from "../src/harness/unrecognised-authorization-attempt.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";

// Shaped like a real product's request, recorded once. A fixture only: no product runs here.
const uuShaped = JSON.parse(
  readFileSync(new URL("./fixtures/uu-api-account-par-request.json", import.meta.url), "utf8")
) as ClientRequest;

test("a JSON POST to a product's own path carrying authorization members is an unrecognised attempt", () => {
  assert.deepEqual(authorizationMarkers(uuShaped), ["authorization_details", "code_challenge"]);
  assert.equal(isUnrecognisedAuthorizationAttempt(uuShaped), true);
});

test("the same members at the advertised /par or /authorize are recognised, and a plain read is not an attempt", () => {
  assert.equal(isUnrecognisedAuthorizationAttempt({ ...uuShaped, path: "/par" }), false);
  assert.equal(isUnrecognisedAuthorizationAttempt({ ...uuShaped, path: "/authorize" }), false);
  assert.equal(
    isUnrecognisedAuthorizationAttempt({
      headers: {},
      method: "GET",
      path: "/v1/streams",
      query: {},
      queryString: "",
    }),
    false
  );
});

test("a form-encoded or query-string attempt at an unknown path is found too", () => {
  const form = { headers: {}, method: "POST", path: "/x", query: {}, body: "response_type=code&client_id=a" };
  assert.equal(isUnrecognisedAuthorizationAttempt(form), true);
  const query = { headers: {}, method: "GET", path: "/y", query: {}, queryString: "?code_challenge=abc" };
  assert.equal(isUnrecognisedAuthorizationAttempt(query), true);
});

test("the reason quotes method, path and content type, and names the advertised endpoints", () => {
  const text = unrecognisedAttemptReason([uuShaped]);
  assert.ok(text.includes("unrecognised authorization attempt: POST /api/pdpp/par with content type application/json"));
  assert.ok(text.includes("peer answered HTTP 404"));
  assert.ok(text.includes("/authorize and /par"));
});

test("the evidence row carries the digest, length and a bounded excerpt, and states no verdict", () => {
  const row = peerRequestEvidence(uuShaped, 1, 1);
  assert.equal(row.request.method, "POST");
  assert.equal(row.request.url, "/api/pdpp/par");
  assert.equal(row.response.status, 404);
  assert.ok(row.response.body.includes(`sha256 ${uuShaped.bodySha256}`));
  assert.ok(row.response.body.includes(`${uuShaped.bodyBytes} byte(s)`));
  assert.ok(row.response.body.includes("Unrecognised authorization attempt"));
  assert.ok(row.response.body.includes("code_challenge_method"));
  assert.equal(row.wire?.request.target, "/api/pdpp/par");
});

test("credentials in the body never reach the evidence", () => {
  const secret = "tok_live_SECRET_VALUE";
  const body = { client_id: "c", code_challenge: "x", access_token: secret, client_secret: secret };
  const raw = JSON.stringify(body);
  const row = peerRequestEvidence({ ...uuShaped, body, bodyExcerpt: raw, bodyBytes: raw.length }, 1, 1);
  assert.ok(!JSON.stringify(row).includes(secret));
});

test("an unquotable path is not copied onto the reason line", () => {
  const text = unrecognisedAttemptReason([{ ...uuShaped, path: "/a b\nINJECT" }]);
  assert.ok(!text.includes("INJECT"));
  assert.ok(text.includes("path not quotable"));
});

// A client that sends UU API's shape to a path of its own, against the real fixture: no case passes it, no case fails it
// (Core states no MUST about that path), and each case that could not run says what the client sent.

test("a client that posts its own JSON shape to its own path: Not run with the request quoted, never Pass or Fail", async () => {
  const fixture = await startClientFixture();
  try {
    const sent = JSON.stringify((uuShaped as { body: unknown }).body);
    const post = async () => {
      const response = await fetch(`${fixture.url}/api/pdpp/par`, {
        body: sent,
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      return { ok: false as const, status: response.status };
    };
    const refused = async () => ({ ok: false as const, status: 501 });
    const client = { authorize: post, fixture, readPage: refused, syncAgain: refused, syncOnce: refused };
    const context = { ...makeContext(new SelfTestAdapter(), []), client };
    const outcomes: Record<string, number> = {};
    let quoted = 0;
    const passedIds: string[] = [];
    const failed: { id: string }[] = [];
    for (const conformanceCase of CLIENT_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: cases share one fixture's request log.
      const result = await runCase(conformanceCase, context);
      if (result.outcome === "fail") {
        failed.push({ id: conformanceCase.caseId });
      }
      if (result.outcome === "pass") {
        passedIds.push(conformanceCase.caseId);
      }
      outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
      if (result.reason?.text.includes("POST /api/pdpp/par with content type application/json")) {
        quoted += 1;
        assert.ok(result.evidence?.some((row) => row.response.body.includes("Unrecognised authorization attempt")));
      }
    }
    assert.deepEqual(passedIds, []);
    // Any Fail here must be one a client that sends nothing at all also gets: the unrecognised attempt adds none.
    const silentFixture = await startClientFixture();
    try {
      const silent = {
        authorize: refused,
        fixture: silentFixture,
        readPage: refused,
        syncAgain: refused,
        syncOnce: refused,
      };
      const silentContext = { ...makeContext(new SelfTestAdapter(), []), client: silent };
      const baseline: string[] = [];
      for (const conformanceCase of CLIENT_CASES) {
        // biome-ignore lint/performance/noAwaitInLoops: cases share one fixture's request log.
        if ((await runCase(conformanceCase, silentContext)).outcome === "fail") {
          baseline.push(conformanceCase.caseId);
        }
      }
      // A client that sends nothing has broken no conditional duty, so it gets no Fail at all.
      assert.deepEqual(baseline, []);
      assert.deepEqual(
        failed.map(({ id }) => id),
        baseline
      );
    } finally {
      await silentFixture.close();
    }
    assert.ok(quoted > 0, "at least one case names the unrecognised attempt");
  } finally {
    await fixture.close();
  }
});
