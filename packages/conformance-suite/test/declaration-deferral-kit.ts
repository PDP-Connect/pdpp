// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Shared helpers for the declaration-deferral tests: the per-owner stand-in, one case's records, and wrappers that
// remove or replace one thing a target says or does.

import assert from "node:assert/strict";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { legacyAssertion } from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

export type StandInOptions = NonNullable<Parameters<typeof createAuthorizationStandIn>[1]>;

export const TYPED = "AS-27b/authorization-family-typed-time-bounds";
export const CAPABILITIES = "AS-2a/authorization-family-public-capabilities";
export const UNSUPPORTED = "5.3-7/authorization-family-unsupported-selection-parameter";
export const TIME_RECORDS = ["AS-27b", "6.11-16", "6.11-17", "6.R1202-1", "6.11-14"] as const;
export const OWNER = { declarationAcceptance: "owner" } as const satisfies StandInOptions;
export const CLIENT_VISIBLE = /client-visible/u;
export const NONINTERACTIVE = /noninteractive/u;
// The suite cannot compare a deferral with an ordinary decline on every entry point; the operator signs that statement.
export const SUITE_CAUSE = /"cause":"suite"/u;
export const OPERATOR_STATEMENT = /A signed operator statement that every supported entry point answers like an ordinary owner decline/u;
export const TARGET_CAUSE = /"cause":"target"/u;
export const MATCHED_VALID_REQUEST = /matched valid request/u;
export const AUTHORIZATION_CODE = /authorization code/u;
export const ENTRY_NAMED = /pushed authorization request|OAuth authorization endpoint/u;
export const DECLARATION = /declaration/u;
export const REVIEW = /review/u;
export const GRAMMAR_ONLY = '"time_range":{}';
/** What every Not verified owner-scope record says it cannot establish (Core 1216, 1228, 1232). */
export const PRIVACY_EQUIVALENCE = /privacy equivalence.*ordinary owner decline.*every supported entry point/isu;
export const ENTRIES_OBSERVED = /Entry points observed: pushed authorization request, authorization request\./u;
/** The declaration-dependent records, and the one that no declaration decides. */
export const DEPENDENT = ["AS-27b", "6.11-17", "6.R1202-1", "6.11-14"] as const;

export const caseNamed = (caseId: string) => {
  const found = AUTHORIZATION_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};

export function family(options: StandInOptions = {}): AuthorizationFamily {
  return createAuthorizationStandIn(undefined, { supportsProcessingPermission: false, ...options });
}

export async function recordsOf(
  caseId: string,
  target: AuthorizationFamily
): Promise<Record<string, LegacyAssertionResult | undefined>> {
  const testCase = caseNamed(caseId);
  const results = await runFamilyAssertions(testCase, { families: { authorization: target } });
  // A case that judges one record keys its result by case id; a case that judges several, by `<case id>@<record id>`.
  const only = testCase.requirements.length === 1 ? testCase.requirements[0]?.id : undefined;
  return Object.fromEntries(
    results.map((result) => [only ?? result.caseId.split("@").at(-1) ?? result.caseId, legacyAssertion(result)])
  );
}

export const outcomes = (results: Record<string, LegacyAssertionResult | undefined>, ids: readonly string[]) =>
  Object.fromEntries(ids.map((id) => [id, results[id]?.outcome ?? "absent"]));
export const same = (ids: readonly string[], outcome: string) => Object.fromEntries(ids.map((id) => [id, outcome]));
export const reason = (result: AssertionResult | LegacyAssertionResult | undefined) => JSON.stringify(result);

/** The same target with the stated declaration acceptance removed. */
export function withoutAcceptance(target: AuthorizationFamily): AuthorizationFamily {
  const { declarationAcceptance: _stated, ...rest } = target as AuthorizationFamily & {
    declarationAcceptance?: unknown;
  };
  return rest as AuthorizationFamily;
}

/**
 * The target, except that a pushed request whose authorization_details match `accepts` is accepted outright: the server
 * takes it in and, when the client follows its request_uri, issues a code bound to the state the request carried.
 */
export function acceptingProbes(base: AuthorizationFamily, accepts: (details: string) => boolean): AuthorizationFamily {
  const states = new Map<string, string>();
  return {
    ...base,
    request: async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/par") {
        const form = await request.clone().formData();
        if (accepts(String(form.get("authorization_details") ?? ""))) {
          const handle = `urn:synthetic:${states.size}`;
          states.set(handle, String(form.get("state") ?? ""));
          return Response.json({ request_uri: handle, expires_in: 60 }, { status: 201 });
        }
      }
      const handle = url.searchParams.get("request_uri");
      const state = request.method === "GET" && handle !== null ? states.get(handle) : undefined;
      if (state !== undefined) {
        const callback = new URL(base.client.redirectUri);
        callback.search = new URLSearchParams({ code: "synthetic-issued-code", state }).toString();
        return new Response(null, { status: 302, headers: { Location: callback.href } });
      }
      return base.request(request);
    },
  };
}

/** A valid time-bounded request with no `time_range`: the matched control of the stream-without-a-time-field probe. */
export const UNTIMED_CONTROL = (details: string) =>
  details.includes('"fixture_optional"') && !details.includes("time_range");

const REFUSAL = "invalid_authorization_details";

/** The target, except that a request whose authorization_details match `refused` is refused as invalid on either entry point. */
export function refusing(base: AuthorizationFamily, refused: (details: string) => boolean): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      const url = new URL(request.url);
      if (
        request.method === "POST" &&
        url.pathname === "/par" &&
        refused(String((await request.clone().formData()).get("authorization_details") ?? ""))
      ) {
        return Response.json({ error: REFUSAL }, { status: 400 });
      }
      if (
        request.method === "GET" &&
        url.pathname === "/authorize" &&
        !url.searchParams.has("request_uri") &&
        refused(url.searchParams.get("authorization_details") ?? "")
      ) {
        const callback = new URL(base.client.redirectUri);
        callback.search = new URLSearchParams({
          error: REFUSAL,
          state: url.searchParams.get("state") ?? "",
        }).toString();
        return new Response(null, { status: 302, headers: { Location: callback.href } });
      }
      return base.request(request);
    },
  };
}

/** What a hop can answer instead of a decision: a status, or no answer at all. */
export type Interruption = 429 | 503 | "network";

/** The target, except that the answer to a pushed request's second hop (the authorization request citing its handle) is interrupted. */
export function interruptingFollow(base: AuthorizationFamily, interruption: Interruption): AuthorizationFamily {
  return {
    ...base,
    request: (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/authorize" && url.searchParams.has("request_uri")) {
        if (interruption === "network") {
          return Promise.reject(new TypeError("fetch failed"));
        }
        return Promise.resolve(new Response(null, { status: interruption }));
      }
      return base.request(request);
    },
  };
}
