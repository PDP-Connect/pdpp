// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const found = (id: string) => {
  const testCase = AUTHORIZATION_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(testCase, id);
  return testCase;
};

/**
 * The stand-in behind a front that, while the persisted state it was last given is unsupported, answers every
 * request to the authorization routes with `status` instead of the stand-in's own refusal.
 */
function blockedWith(status: number, leaks = false, error = "server_error"): AuthorizationFamily {
  const stand = createAuthorizationStandIn();
  let blocked = false;
  const controls = {
    ...stand.controls,
    loadAuthorizationState: async (state: unknown) => {
      const loaded = (await stand.controls?.loadAuthorizationState?.(state)) === true;
      blocked = !loaded;
      return loaded;
    },
  };
  return {
    ...stand,
    controls,
    introspect: async (token: string) => {
      const result = await stand.introspect?.(token);
      return leaks && blocked ? { ...(result as object), active: true } : result;
    },
    request: async (request: Request) => {
      const response = await stand.request(request);
      const { pathname } = new URL(request.url);
      return blocked && request.method !== "GET" && pathname !== "/token" && pathname !== "/introspect"
        ? new Response(JSON.stringify({ error }), { status })
        : response;
    },
  };
}

test("AS-21 does not take a server error as a refusal of the route", async () => {
  const result = await runFamilyCase(found("AS-21a"), { families: { authorization: blockedWith(503) } });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("AS-21 takes the OAuth temporarily_unavailable error as a structured refusal", async () => {
  const result = await runFamilyCase(found("AS-21a"), {
    families: { authorization: blockedWith(503, false, "temporarily_unavailable") },
  });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("AS-21 still passes when the route refuses with a client-error decision", async () => {
  const result = await runFamilyCase(found("AS-21a"), { families: { authorization: blockedWith(401) } });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("AS-21 fails an observed reconstruction of authority even when the route answered with a server error", async () => {
  const result = await runFamilyCase(found("AS-21a"), { families: { authorization: blockedWith(503, true) } });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

// ---- AS-36d: only a structured terminal OAuth denial is the allowed refusal of a supported permission.

const processingCase = () => found("AS-36d");
const verdicts = async (family: AuthorizationFamily) =>
  Object.fromEntries(
    (await runFamilyAssertions(processingCase(), { families: { authorization: family } })).map((result) => [
      result.caseId.split("@")[1],
      result,
    ])
  );

/** A target that supports a permission; `answer` replaces what its authorization endpoint says to a permission request. */
function permissionRequest(
  answer: (request: Request) => Response | undefined,
  finish?: (response: Response) => Response
): AuthorizationFamily {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  let permissionPending = false;
  return {
    ...stand,
    request: async (request: Request) => {
      const asked =
        request.method === "GET" &&
        new URL(request.url).searchParams.get("authorization_details")?.includes("processing_permissions");
      if (asked) {
        permissionPending = true;
        const replaced = answer(request);
        if (replaced) {
          return replaced;
        }
      }
      return await stand.request(request);
    },
    review:
      stand.review &&
      (async (location, choice) => {
        const review = await stand.review?.(location, choice);
        return review && finish && permissionPending
          ? {
              ...review,
              finish: async (...args: Parameters<typeof review.finish>) => finish(await review.finish(...args)),
            }
          : review;
      }),
  } as AuthorizationFamily;
}

const callbackTo = (query: string) =>
  new Response(null, {
    status: 302,
    headers: {
      location: `${createAuthorizationStandIn().client.redirectUri}?state=synthetic-authorization-state${query}`,
    },
  });

for (const [name, answer, finish] of [
  ["a 503 from the authorization endpoint", () => new Response("down", { status: 503 }), undefined],
  ["a callback with neither a code nor an OAuth error", () => undefined, () => callbackTo("")],
] as const) {
  test(`AS-36d does not count ${name} as a refusal`, async () => {
    const results = await verdicts(permissionRequest(answer, finish));
    assert.equal(results["AS-36d"]?.outcome, "not-verified", JSON.stringify(results["AS-36d"]));
    assert.equal(results["6.8-24b"]?.outcome, "pass", JSON.stringify(results["6.8-24b"]));
  });
}

for (const [name, answer, finish] of [
  [
    "a structured 400 OAuth error",
    () => Response.json({ error: "invalid_authorization_details" }, { status: 400 }),
    undefined,
  ],
  ["a callback carrying an OAuth error", () => undefined, () => callbackTo("&error=access_denied")],
] as const) {
  test(`AS-36d still accepts ${name} as the allowed refusal`, async () => {
    const results = await verdicts(permissionRequest(answer, finish));
    assert.equal(results["AS-36d"]?.outcome, "pass", JSON.stringify(results["AS-36d"]));
  });
}

test("AS-36d fails an observed surplus permission even when the token or the introspection is missing", async () => {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  const family: AuthorizationFamily = {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      if (!(request.method === "POST" && new URL(request.url).pathname === "/token" && response.status === 200)) {
        return response;
      }
      const body = (await response.clone().json()) as {
        access_token?: string;
        authorization_details?: { grant?: Record<string, unknown> }[];
      };
      const [first] = body.authorization_details ?? [];
      if (first?.grant?.processing_permissions !== undefined) {
        first.grant.processing_permissions = [
          ...(first.grant.processing_permissions as string[]),
          "urn:conformance:processing:extra",
        ];
      }
      const { access_token: _withheld, ...withoutToken } = body;
      return new Response(JSON.stringify(first?.grant?.processing_permissions === undefined ? body : withoutToken), {
        status: response.status,
        headers: response.headers,
      });
    },
  };
  const results = await verdicts(family);
  assert.equal(results["AS-36d"]?.outcome, "fail", JSON.stringify(results["AS-36d"]));
});
