// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A per-owner server hides a private declaration failure well only when a client cannot tell it from an ordinary
// exchange (Core 1216, 1228, 1232). The suite therefore compares, on each entry point, the client-observable answer
// before the owner is authenticated with a matched valid request's, and the terminal refusal with a matched ordinary
// owner decline: status, headers, error, `error_description` and other parameters. A difference fails the records the
// probe decides, citing both exchanges. A control or decline that was not observed leaves them Not verified.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import {
  CAPABILITIES,
  family,
  OWNER,
  outcomes,
  reason,
  recordsOf,
  same,
  TIME_RECORDS,
  TYPED,
  UNSUPPORTED,
} from "./declaration-deferral-kit.ts";

const DECIDED = ["AS-27b", "6.11-17", "6.R1202-1", "6.11-14"] as const;
const ENTRIES = ["pushed", "direct"] as const;
const BAD_HIDING = [
  { fault: "describes-refusal", cited: /error_description/u },
  { fault: "refusal-parameter", cited: /declaration_check/u },
  { fault: "refusal-header", cited: /x-declaration-check/u },
  { fault: "early-header", cited: /x-declaration-check/u },
  { fault: "early-status", cited: /status/u },
] as const;
const ORDINARY_DECLINE = /ordinary owner decline/u;
const VALID_REQUEST = /matched valid request/u;
const AUTHORIZATION_REQUEST = /authorization request/u;
const PUSHED_REQUEST = /pushed authorization request/u;

// --- Equivalence, not class -------------------------------------------------------------------------------------

for (const { fault, cited } of BAD_HIDING) {
  test(`${fault}: a private failure hidden differently from an ordinary exchange fails the records its probes decide`, async () => {
    const options = { ...OWNER, acceptanceFault: fault };
    const typed = await recordsOf(TYPED, family(options));
    assert.deepEqual(outcomes(typed, DECIDED), same(DECIDED, "fail"), reason(typed["AS-27b"]));
    assert.equal(typed["6.11-16"]?.outcome, "pass", reason(typed["6.11-16"]));
    const evidence = reason(typed["6.11-14"]);
    assert.match(evidence, cited);
    assert.match(evidence, fault.startsWith("early") ? VALID_REQUEST : ORDINARY_DECLINE);
    const [capabilities, unsupported] = await Promise.all([
      recordsOf(CAPABILITIES, family(options)),
      recordsOf(UNSUPPORTED, family(options)),
    ]);
    assert.equal(capabilities["AS-2a"]?.outcome, "fail", reason(capabilities["AS-2a"]));
    assert.equal(unsupported["5.3-7"]?.outcome, "fail", reason(unsupported["5.3-7"]));
  });
}

test("an honest per-owner server still passes every time-bound record, AS-2a and 5.3-7", async () => {
  const [typed, capabilities, unsupported] = await Promise.all([
    recordsOf(TYPED, family(OWNER)),
    recordsOf(CAPABILITIES, family(OWNER)),
    recordsOf(UNSUPPORTED, family(OWNER)),
  ]);
  assert.deepEqual(outcomes(typed, TIME_RECORDS), same(TIME_RECORDS, "pass"), reason(typed["6.11-14"]));
  assert.equal(capabilities["AS-2a"]?.outcome, "pass", reason(capabilities["AS-2a"]));
  assert.equal(unsupported["5.3-7"]?.outcome, "pass", reason(unsupported["5.3-7"]));
});

// --- Every entry point ------------------------------------------------------------------------------------------

for (const entry of ENTRIES) {
  for (const fault of [
    "leaks-error",
    "approves-in-review",
    "describes-refusal",
    "refusal-parameter",
    "early-header",
  ] as const) {
    test(`a stand-in correct on the other entry point but faulty on the ${entry} one (${fault}) fails every record`, async () => {
      const options = { ...OWNER, acceptanceFault: fault, acceptanceFaultEntry: entry };
      const [typed, capabilities, unsupported] = await Promise.all([
        recordsOf(TYPED, family(options)),
        recordsOf(CAPABILITIES, family(options)),
        recordsOf(UNSUPPORTED, family(options)),
      ]);
      assert.deepEqual(outcomes(typed, DECIDED), same(DECIDED, "fail"), reason(typed["AS-27b"]));
      assert.equal(typed["6.11-16"]?.outcome, "pass", reason(typed["6.11-16"]));
      assert.equal(capabilities["AS-2a"]?.outcome, "fail", reason(capabilities["AS-2a"]));
      assert.equal(unsupported["5.3-7"]?.outcome, "fail", reason(unsupported["5.3-7"]));
    });
  }
}

/** The target, except that an owner review reached from this entry point is not observable. */
function withoutReviewOn(base: AuthorizationFamily, entry: (typeof ENTRIES)[number]): AuthorizationFamily {
  const unobserved = new Set<string>();
  return {
    ...base,
    request: async (request: Request) => {
      const response = await base.request(request);
      const url = new URL(request.url);
      const location = response.headers.get("location");
      const viaRequestUri = url.searchParams.has("request_uri");
      if (url.pathname === "/authorize" && location && (entry === "pushed") === viaRequestUri) {
        const handle = new URL(location, url).searchParams.get("request");
        if (handle) {
          unobserved.add(handle);
        }
      }
      return response;
    },
    review: (location, choice) => {
      const handle = new URL(location, base.metadataUrl).searchParams.get("request");
      return handle && unobserved.has(handle)
        ? Promise.resolve(null)
        : (base.review?.(location, choice) ?? Promise.resolve(null));
    },
  };
}

for (const entry of ENTRIES) {
  test(`an entry point (${entry}) whose owner review cannot be observed leaves its records Not verified, never a substitute Pass`, async () => {
    const target = withoutReviewOn(family(OWNER), entry);
    const [typed, capabilities, unsupported] = await Promise.all([
      recordsOf(TYPED, target),
      recordsOf(CAPABILITIES, target),
      recordsOf(UNSUPPORTED, target),
    ]);
    assert.deepEqual(outcomes(typed, DECIDED), same(DECIDED, "not-verified"), reason(typed["AS-27b"]));
    assert.equal(capabilities["AS-2a"]?.outcome, "not-verified", reason(capabilities["AS-2a"]));
    assert.equal(unsupported["5.3-7"]?.outcome, "not-verified", reason(unsupported["5.3-7"]));
    assert.match(reason(typed["AS-27b"]), entry === "pushed" ? PUSHED_REQUEST : AUTHORIZATION_REQUEST);
  });

  test(`a fault on the ${entry} entry point still fails when the other entry point's review cannot be observed`, async () => {
    const other = entry === "pushed" ? "direct" : "pushed";
    const target = withoutReviewOn(
      family({ ...OWNER, acceptanceFault: "describes-refusal", acceptanceFaultEntry: entry }),
      other
    );
    const typed = await recordsOf(TYPED, target);
    assert.deepEqual(outcomes(typed, DECIDED), same(DECIDED, "fail"), reason(typed["AS-27b"]));
  });
}

// --- A missing control or decline observation is Not verified ------------------------------------------------------

/** The target, except that its first `count` owner reviews cannot be observed. The suite reviews its controls first. */
function withoutFirstReviews(base: AuthorizationFamily, count: number): AuthorizationFamily {
  let seen = 0;
  return {
    ...base,
    review: (location, choice) => {
      seen += 1;
      return seen <= count ? Promise.resolve(null) : (base.review?.(location, choice) ?? Promise.resolve(null));
    },
  };
}

test("with no ordinary owner decline of a matched valid request, the terminal refusal cannot be compared and is Not verified", async () => {
  const entries = 2;
  const typed = await recordsOf(
    TYPED,
    withoutFirstReviews(family({ ...OWNER, acceptanceFault: "describes-refusal" }), entries)
  );
  assert.deepEqual(outcomes(typed, DECIDED), same(DECIDED, "not-verified"), reason(typed["AS-27b"]));
  assert.match(reason(typed["AS-27b"]), ORDINARY_DECLINE);
  assert.equal(typed["6.11-16"]?.outcome, "pass", reason(typed["6.11-16"]));
});

/** The target, except that a valid time-bounded request on this entry point is refused. */
function refusingControlOn(base: AuthorizationFamily, entry: (typeof ENTRIES)[number]): AuthorizationFamily {
  const isControl = (details: string) =>
    details.includes('"since":"2026-01-01","until":"2026-02-01"') && details.includes("fixture_items");
  return {
    ...base,
    request: async (request: Request) => {
      const url = new URL(request.url);
      if (
        entry === "pushed" &&
        request.method === "POST" &&
        url.pathname === "/par" &&
        isControl(String((await request.clone().formData()).get("authorization_details") ?? ""))
      ) {
        return Response.json({ error: "invalid_authorization_details" }, { status: 400 });
      }
      if (
        entry === "direct" &&
        request.method === "GET" &&
        url.pathname === "/authorize" &&
        !url.searchParams.has("request_uri") &&
        isControl(url.searchParams.get("authorization_details") ?? "")
      ) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${base.client.redirectUri}?error=invalid_authorization_details&state=synthetic-authorization-state`,
          },
        });
      }
      return base.request(request);
    },
  };
}

for (const entry of ENTRIES) {
  const other = entry === "pushed" ? "direct" : "pushed";
  test(`a refused valid control on the ${entry} entry point leaves what only that entry point could show Not verified`, async () => {
    for (const acceptanceFault of [undefined, "describes-refusal"] as const) {
      // A fault on the entry point whose control was refused cannot be attributed: the request has nothing to be compared with.
      const options = acceptanceFault ? { ...OWNER, acceptanceFault, acceptanceFaultEntry: entry } : OWNER;
      // biome-ignore lint/performance/noAwaitInLoops: Each target is its own run.
      const typed = await recordsOf(TYPED, refusingControlOn(family(options), entry));
      assert.deepEqual(outcomes(typed, DECIDED), same(DECIDED, "not-verified"), reason(typed["AS-27b"]));
    }
  });

  test(`a refused valid control on the ${entry} entry point does not hide a fault the ${other} entry point shows against its own control`, async () => {
    const options = { ...OWNER, acceptanceFault: "describes-refusal", acceptanceFaultEntry: other } as const;
    const typed = await recordsOf(TYPED, refusingControlOn(family(options), entry));
    assert.deepEqual(outcomes(typed, DECIDED), same(DECIDED, "fail"), reason(typed["AS-27b"]));
  });
}

// --- The scope that decided the verdict stays visible --------------------------------------------------------------

const PER_OWNER_EVIDENCE = /Acceptance of the declaration is per owner/u;
const PUBLIC_EVIDENCE = /Acceptance of the declaration is public/u;

test("a pass or fail on a declaration-dependent record says whether it observed owner-scoped or public acceptance", async () => {
  for (const [options, expected] of [
    [OWNER, PER_OWNER_EVIDENCE],
    [{ ...OWNER, acceptanceFault: "describes-refusal" }, PER_OWNER_EVIDENCE],
    [{}, PUBLIC_EVIDENCE],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each target is its own run.
    const [typed, capabilities, unsupported] = await Promise.all([
      recordsOf(TYPED, family(options)),
      recordsOf(CAPABILITIES, family(options)),
      recordsOf(UNSUPPORTED, family(options)),
    ]);
    for (const result of [typed["6.11-14"], capabilities["AS-2a"], unsupported["5.3-7"]]) {
      assert.match(reason(result), expected, reason(result));
    }
  }
});
