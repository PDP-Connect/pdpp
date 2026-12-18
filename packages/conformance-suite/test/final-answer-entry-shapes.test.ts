// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What an authorization entry point may answer (RFC 9126 §2.2, RFC 6749 §3.1 and §4.1.2; Core 1232): the pushed-request
// endpoint answers 201 with a request_uri and expires_in, or an OAuth error, and never an owner-interaction answer; a
// direct authorization request answers with a redirect, or with a page the owner reviews, never an empty 204. A rate limit
// or a server error decides nothing.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { family, reason, recordsOf } from "./declaration-deferral-kit.ts";

const PUSHED = "6.12-25/authorization-family-pushed-request-binding-answers";
const ENVELOPE = "AS-1/authorization-family-rar-envelope";
const NAMES_ERROR_CODE = /body error code login_required/u;
const PROBE = "pushed-binding-probe";

/** The target, except that a pushed request whose body matches `when` is answered by `make`. */
function pushedAnswering(
  base: AuthorizationFamily,
  when: (body: string) => boolean,
  make: () => Response
): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/par" && when(await request.clone().text())) {
        return make();
      }
      return base.request(request);
    },
  };
}

/** The target, except that every direct authorization request is answered by `make`. */
function directAnswering(base: AuthorizationFamily, make: () => Response): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) =>
      request.method === "GET" &&
      new URL(request.url).pathname === "/authorize" &&
      !new URL(request.url).searchParams.has("request_uri")
        ? make()
        : base.request(request),
  };
}

const probeOnly = (body: string) => decodeURIComponent(body).includes(PROBE);
const anything = () => true;

test("the clean target passes 6.12-25: 201 with a request_uri for the valid request, an OAuth error for the invalid one", async () => {
  const records = await recordsOf(PUSHED, family());
  assert.equal(records["6.12-25"]?.outcome, "pass", reason(records["6.12-25"]));
});

for (const [name, make] of [
  ["200", () => new Response("{}", { status: 200 })],
  ["204", () => new Response(null, { status: 204 })],
  ["302 to sign-in", () => Response.redirect("https://as.conformance.invalid/sign-in", 302)],
  ["201 without a request_uri", () => Response.json({ expires_in: 60 }, { status: 201 })],
  ["a login_required error", () => Response.json({ error: "login_required" }, { status: 400 })],
  ["an interaction_required error", () => Response.json({ error: "interaction_required" }, { status: 400 })],
] as const) {
  test(`a pushed-request endpoint that answers a publicly invalid request with ${name} fails 6.12-25`, async () => {
    const records = await recordsOf(PUSHED, pushedAnswering(family(), probeOnly, make));
    assert.equal(records["6.12-25"]?.outcome, "fail", reason(records["6.12-25"]));
  });
}

test("a pushed-request endpoint that answers the invalid request with 400 invalid_authorization_details passes 6.12-25", async () => {
  const target = pushedAnswering(family(), probeOnly, () =>
    Response.json({ error: "invalid_authorization_details" }, { status: 400 })
  );
  const records = await recordsOf(PUSHED, target);
  assert.equal(records["6.12-25"]?.outcome, "pass", reason(records["6.12-25"]));
});

for (const status of [429, 500, 503]) {
  test(`a pushed-request endpoint that answers ${status} decides nothing: 6.12-25 is Not verified, never Fail`, async () => {
    const records = await recordsOf(
      PUSHED,
      pushedAnswering(family(), anything, () => new Response(null, { status }))
    );
    assert.equal(records["6.12-25"]?.outcome, "not-verified", reason(records["6.12-25"]));
  });
}

test("a server that advertises no pushed-request endpoint makes 6.12-25 not applicable", async () => {
  const records = await recordsOf(PUSHED, family({ pushedRequests: false }));
  assert.equal(records["6.12-25"]?.outcome, "not-applicable", reason(records["6.12-25"]));
});

for (const [name, make] of [
  ["204", () => new Response(null, { status: 204 })],
  ["302 with no Location", () => new Response(null, { status: 302 })],
] as const) {
  test(`a direct authorization request answered with ${name} fails AS-1`, async () => {
    const records = await recordsOf(ENVELOPE, directAnswering(family({ pushedRequests: false }), make));
    assert.equal(records["AS-1"]?.outcome, "fail", reason(records["AS-1"]));
  });
}

test("a failing pushed-request answer names the OAuth error code the target gave, so its maker sees which refusal to remove", async () => {
  const target = pushedAnswering(family(), probeOnly, () =>
    Response.json({ error: "login_required" }, { status: 400 })
  );
  const records = await recordsOf(PUSHED, target);
  assert.equal(records["6.12-25"]?.outcome, "fail");
  assert.match(reason(records["6.12-25"]), NAMES_ERROR_CODE);
});
