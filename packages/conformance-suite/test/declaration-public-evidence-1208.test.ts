// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Three ways a declaration-deferral check could Fail a target that did nothing wrong, each closed by a stricter
// precondition for the Fail (never a new Pass):
// - A public unsupported-capability refusal (Core 1218, 1222) is not a declaration-dependent one, so a refusal beside an
//   accepted matched request is a Fail only with independent evidence that the capability is publicly supported.
// - AS-2a (Core 2515) takes public-validation evidence only; a private-eligibility probe cannot decide it.
// - An authorization code that is empty is not an issuance.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import {
  acceptingProbes,
  CAPABILITIES,
  CLIENT_VISIBLE,
  family,
  OWNER,
  outcomes,
  reason,
  recordsOf,
  refusing,
  SUITE_CAUSE,
  same,
  TARGET_CAUSE,
  TYPED,
  UNSUPPORTED,
} from "./declaration-deferral-kit.ts";

const PUBLIC_CAPABILITY = /publicly supports/u;
const RESOURCES = (details: string) => details.includes('"resources"');
/** Only the probe on the stream with no time field: its matched control is the same stream with no time_range. */
const UNTIMED_PROBE = (details: string) => details.includes('"fixture_optional"') && details.includes("time_range");
/** Every request that asks for a time_range on a stream that has the field. */
const TIMED_CONTROL = (details: string) => details.includes("time_range") && !details.includes('"fixture_optional"');

// --- Fix 1: a public capability refusal is not a declaration-dependent one ----------------------------------------

test("5.3-7: a refusal of the resources probe beside its accepted control is Not verified, since no evidence shows resources selection is publicly supported", async () => {
  const unsupported = await recordsOf(UNSUPPORTED, refusing(family(OWNER), RESOURCES));
  assert.equal(unsupported["5.3-7"]?.outcome, "not-verified", reason(unsupported["5.3-7"]));
  assert.match(reason(unsupported["5.3-7"]), PUBLIC_CAPABILITY);
  assert.match(reason(unsupported["5.3-7"]), SUITE_CAUSE);
});

test("5.3-7: a leak on the time_range probe still fails the record when resources selection is refused in public", async () => {
  const leaking = family({ ...OWNER, acceptanceFault: "leaks-error" });
  const unsupported = await recordsOf(UNSUPPORTED, refusing(leaking, RESOURCES));
  assert.equal(unsupported["5.3-7"]?.outcome, "fail", reason(unsupported["5.3-7"]));
  assert.match(reason(unsupported["5.3-7"]), CLIENT_VISIBLE);
});

test("a code issued for the resources probe in review is still a Fail", async () => {
  const unsupported = await recordsOf(UNSUPPORTED, family({ ...OWNER, acceptanceFault: "approves-in-review" }));
  assert.equal(unsupported["5.3-7"]?.outcome, "fail", reason(unsupported["5.3-7"]));
});

test("a time_range probe on a stream with no time field is a Fail only while a valid time_range request is accepted into review", async () => {
  const leaking = family({ ...OWNER, acceptanceFault: "leaks-error" });
  const witnessed = await recordsOf(TYPED, leaking);
  assert.equal(witnessed["6.11-14"]?.outcome, "fail", reason(witnessed["6.11-14"]));
  // The same request, but the target refuses every valid time_range request: the refusal may be of time_range itself.
  const refused = await recordsOf(TYPED, refusing(leaking, TIMED_CONTROL));
  assert.equal(refused["6.11-14"]?.outcome, "not-verified", reason(refused["6.11-14"]));
  assert.match(reason(refused["6.11-14"]), PUBLIC_CAPABILITY);
  assert.match(reason(refused["6.11-14"]), TARGET_CAUSE);
});

// --- Fix 2: AS-2a takes only public-validation evidence -------------------------------------------------------------

test("AS-2a under per-owner acceptance is decided by its public probe whatever the private probes showed", async () => {
  for (const acceptanceFault of [undefined, "leaks-error", "approves-in-review"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each target is its own run.
    const capabilities = await recordsOf(
      CAPABILITIES,
      family({ ...OWNER, ...(acceptanceFault && { acceptanceFault }) })
    );
    assert.equal(capabilities["AS-2a"]?.outcome, "pass", `${acceptanceFault}: ${reason(capabilities["AS-2a"])}`);
  }
});

test("AS-2a fails when the public empty-field-list request is accepted, under per-owner acceptance too", async () => {
  const capabilities = await recordsOf(
    CAPABILITIES,
    acceptingProbes(family(OWNER), (details) => details.includes('"fields":[]'))
  );
  assert.equal(capabilities["AS-2a"]?.outcome, "fail", reason(capabilities["AS-2a"]));
});

test("AS-2a still fails when acceptance is public and the target accepts an undeclared stream", async () => {
  // The public stand-in refuses an undeclared stream; this target accepts it.
  const capabilities = await recordsOf(
    CAPABILITIES,
    acceptingProbes(family(), (details) => details.includes('"name":"undeclared"'))
  );
  assert.equal(capabilities["AS-2a"]?.outcome, "fail", reason(capabilities["AS-2a"]));
});

// --- Fix 3: an empty code is not an issuance ---------------------------------------------------------------------------

/** The target, except that the redirect to the client's callback carries `code` as given, wherever it was issued. */
function withCodeRedirect(base: AuthorizationFamily, code: string): AuthorizationFamily {
  const rewrite = (response: Response) => {
    const location = response.headers.get("location");
    const target = location ? URL.parse(location, base.client.redirectUri) : null;
    if (!target?.searchParams.has("code")) {
      return response;
    }
    target.searchParams.set("code", code);
    return new Response(null, { status: 302, headers: { Location: target.href } });
  };
  return {
    ...base,
    request: async (request: Request) => rewrite(await base.request(request)),
    review: async (location, choice) => {
      const reviewed = await base.review?.(location, choice);
      return reviewed
        ? { ...reviewed, finish: async (decision, revision) => rewrite(await reviewed.finish(decision, revision)) }
        : reviewed;
    },
  } as AuthorizationFamily;
}

/** The target, except that a request matching `issued` is answered with a code on the client's callback, before any review. */
function issuingBeforeReview(base: AuthorizationFamily, issued: (details: string) => boolean, code: string) {
  let pushedState = "";
  const callback = (state: string) => {
    const url = new URL(base.client.redirectUri);
    url.search = new URLSearchParams({ code, state }).toString();
    return new Response(null, { status: 302, headers: { Location: url.href } });
  };
  return {
    ...base,
    request: async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/par") {
        const fields = await request.clone().formData();
        if (issued(String(fields.get("authorization_details") ?? ""))) {
          pushedState = String(fields.get("state") ?? "");
          return Response.json({ request_uri: "urn:issued", expires_in: 60 }, { status: 201 });
        }
      }
      if (request.method === "GET" && url.pathname === "/authorize") {
        const direct = url.searchParams.get("authorization_details") ?? "";
        if (url.searchParams.get("request_uri") === "urn:issued") {
          return callback(pushedState);
        }
        if (!url.searchParams.has("request_uri") && issued(direct)) {
          return callback(url.searchParams.get("state") ?? "");
        }
      }
      return base.request(request);
    },
  } as AuthorizationFamily;
}

test("a code issued in review that is empty is not an issuance: the probe is Not verified, a real code still fails", async () => {
  const approving = family({ ...OWNER, acceptanceFault: "approves-in-review" });
  const empty = await recordsOf(TYPED, withCodeRedirect(approving, ""));
  assert.deepEqual(
    outcomes(empty, ["6.11-14", "AS-27b"]),
    same(["6.11-14", "AS-27b"], "not-verified"),
    reason(empty["6.11-14"])
  );
  const real = await recordsOf(TYPED, withCodeRedirect(approving, "issued-code"));
  assert.equal(real["6.11-14"]?.outcome, "fail", reason(real["6.11-14"]));
});

test("a callback redirect with an empty code before any review is not an issuance either", async () => {
  const empty = await recordsOf(TYPED, issuingBeforeReview(family(OWNER), UNTIMED_PROBE, ""));
  assert.equal(empty["6.11-14"]?.outcome, "not-verified", reason(empty["6.11-14"]));
  const real = await recordsOf(TYPED, issuingBeforeReview(family(OWNER), UNTIMED_PROBE, "issued-code"));
  assert.equal(real["6.11-14"]?.outcome, "fail", reason(real["6.11-14"]));
});
