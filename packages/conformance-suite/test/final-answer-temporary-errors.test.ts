// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RFC 6749 §4.1.2.1 defines temporarily_unavailable and server_error as the redirect form of HTTP 503 and 500. An answer that
// carries one describes the server's state, not the request, so it neither accepts nor refuses it: Not verified, never a
// Fail and never a Pass. This holds for an invalid request's final answer and for a valid control alike.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { family, GRAMMAR_ONLY, reason, recordsOf, TARGET_CAUSE, TYPED } from "./declaration-deferral-kit.ts";

const RAR_ENVELOPE = "AS-1/authorization-family-rar-envelope";

/** The authorization endpoint answers a direct request that `unavailable` matches with an RFC 6749 §4.1.2.1 error callback. */
function unavailableOnDirect(
  base: AuthorizationFamily,
  error: string,
  unavailable: (details: string) => boolean
): AuthorizationFamily {
  return {
    ...base,
    request: (request: Request) => {
      const url = new URL(request.url);
      if (
        request.method === "GET" &&
        url.pathname === "/authorize" &&
        !url.searchParams.has("request_uri") &&
        unavailable(url.searchParams.get("authorization_details") ?? "")
      ) {
        const callback = new URL(url.searchParams.get("redirect_uri") ?? "https://client.conformance.invalid/callback");
        callback.searchParams.set("error", error);
        callback.searchParams.set("state", url.searchParams.get("state") ?? "");
        return Promise.resolve(new Response(null, { status: 302, headers: { location: callback.href } }));
      }
      return base.request(request);
    },
  };
}

for (const error of ["temporarily_unavailable", "server_error"]) {
  test(`a ${error} callback to a public-grammar probe reads Not verified, target-owned, never Fail (6.11-16)`, async () => {
    const typed = await recordsOf(
      TYPED,
      unavailableOnDirect(family(), error, (details) => details.includes(GRAMMAR_ONLY))
    );
    assert.equal(typed["6.11-16"]?.outcome, "not-verified", reason(typed["6.11-16"]));
    assert.match(reason(typed["6.11-16"]), TARGET_CAUSE);
    assert.match(reason(typed["6.11-16"]), new RegExp(error, "u"));
  });

  test(`a ${error} callback to the valid control reads Not verified, not a refused control that fails AS-1`, async () => {
    const records = await recordsOf(
      RAR_ENVELOPE,
      unavailableOnDirect(family(), error, (details) => !details.includes("unknown-type"))
    );
    assert.equal(records["AS-1"]?.outcome, "not-verified", reason(records["AS-1"]));
    assert.match(reason(records["AS-1"]), TARGET_CAUSE);
  });
}

test("a callback error that is not temporary is still a decision (access_denied to a public-grammar probe fails 6.11-16)", async () => {
  const typed = await recordsOf(
    TYPED,
    unavailableOnDirect(family(), "access_denied", (details) => details.includes(GRAMMAR_ONLY))
  );
  assert.equal(typed["6.11-16"]?.outcome, "fail", reason(typed["6.11-16"]));
});
