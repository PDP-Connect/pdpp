// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A probe invalid in its own grammar is refused in public whoever owns the declaration's acceptance. An answer that is no
// decision (429, 408, 5xx, no status, a lost connection) says nothing about that refusal: the probe reads Not verified and
// the target's to answer, never Fail. An answer that accepts the probe, or refuses it the wrong way, is still a decision.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import {
  acceptingProbes,
  family,
  GRAMMAR_ONLY,
  OWNER,
  reason,
  recordsOf,
  TARGET_CAUSE,
  TYPED,
} from "./declaration-deferral-kit.ts";

type Answer = () => Response | Promise<Response>;

const isProbe = (details: string) => details.includes(GRAMMAR_ONLY);

/** The target, except that the public-grammar probe gets `answer` on the entry points named, instead of a decision. */
function answeringProbe(
  base: AuthorizationFamily,
  answer: Answer,
  entries: { readonly pushed: boolean; readonly direct: boolean }
): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      const url = new URL(request.url);
      if (
        entries.pushed &&
        request.method === "POST" &&
        url.pathname === "/par" &&
        isProbe(String((await request.clone().formData()).get("authorization_details") ?? ""))
      ) {
        return answer();
      }
      if (
        entries.direct &&
        request.method === "GET" &&
        url.pathname === "/authorize" &&
        !url.searchParams.has("request_uri") &&
        isProbe(url.searchParams.get("authorization_details") ?? "")
      ) {
        return answer();
      }
      return base.request(request);
    },
  };
}

const NON_DECISIONS: readonly (readonly [string, Answer])[] = [
  ["503", () => new Response(null, { status: 503 })],
  ["429", () => new Response(null, { status: 429, headers: { "Retry-After": "1" } })],
  ["408", () => new Response(null, { status: 408 })],
  ["500 with a body that is not JSON", () => new Response("upstream failure", { status: 500 })],
  ["no status", () => Response.error()],
];

for (const scope of ["public", "owner"] as const) {
  const options = scope === "owner" ? OWNER : {};
  for (const [name, answer] of NON_DECISIONS) {
    for (const [where, entries] of [
      ["pushed entry point", { pushed: true, direct: false }],
      ["both entry points", { pushed: true, direct: true }],
    ] as const) {
      test(`a ${name} answer to a public-grammar probe on the ${where} reads Not verified, target-owned (acceptance: ${scope})`, async () => {
        const typed = await recordsOf(TYPED, answeringProbe(family(options), answer, entries));
        const result = typed["6.11-16"];
        assert.equal(result?.outcome, "not-verified", reason(result));
        assert.match(reason(result), TARGET_CAUSE);
      });
    }
  }
}

test("a lost connection on a public-grammar probe reads Not verified, never Fail", async () => {
  const lost = answeringProbe(family(), () => Promise.reject(new TypeError("fetch failed")), {
    pushed: true,
    direct: false,
  });
  const typed = await recordsOf(TYPED, lost);
  assert.equal(typed["6.11-16"]?.outcome, "not-verified", reason(typed["6.11-16"]));
});

test("a 5xx or 429 on one entry point does not hide a public-grammar probe the other entry point accepted", async () => {
  const mixed = acceptingProbes(
    answeringProbe(family(), () => new Response(null, { status: 503 }), { pushed: false, direct: true }),
    isProbe
  );
  const typed = await recordsOf(TYPED, mixed);
  assert.equal(typed["6.11-16"]?.outcome, "fail", reason(typed["6.11-16"]));
});

for (const scope of ["public", "owner"] as const) {
  test(`a public-grammar probe the target accepts still fails (acceptance: ${scope})`, async () => {
    const typed = await recordsOf(TYPED, acceptingProbes(family(scope === "owner" ? OWNER : {}), isProbe));
    assert.equal(typed["6.11-16"]?.outcome, "fail", reason(typed["6.11-16"]));
  });
}

test("a public-grammar probe refused in public passes as before", async () => {
  const typed = await recordsOf(TYPED, family());
  assert.equal(typed["6.11-16"]?.outcome, "pass", reason(typed["6.11-16"]));
});

// A bare 2xx or 3xx answer to an authorization request is how a server presents sign-in or review (Core 1218 lets it check
// the request after sign-in). With no request handle or Location to follow, the suite sees no final answer: Not verified.
test("a 2xx or 3xx answer to a public-grammar probe that is no acceptance handle shows no final answer", async () => {
  for (const status of [200, 204, 302]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each target is its own run; the order does not matter.
    const typed = await recordsOf(
      TYPED,
      answeringProbe(family(), () => new Response(null, { status }), { pushed: true, direct: false })
    );
    assert.equal(typed["6.11-16"]?.outcome, "not-verified", `${status}: ${reason(typed["6.11-16"])}`);
    assert.match(reason(typed["6.11-16"]), TARGET_CAUSE, `${status}`);
  }
});
