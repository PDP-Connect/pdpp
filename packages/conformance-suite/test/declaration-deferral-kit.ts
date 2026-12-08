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

export type StandInOptions = NonNullable<Parameters<typeof createAuthorizationStandIn>[1]>;

export const TYPED = "AS-27b/authorization-family-typed-time-bounds";
export const CAPABILITIES = "AS-2a/authorization-family-public-capabilities";
export const UNSUPPORTED = "5.3-7/authorization-family-unsupported-selection-parameter";
export const TIME_RECORDS = ["AS-27b", "6.11-16", "6.11-17", "6.R1202-1", "6.11-14"] as const;
export const OWNER = { declarationAcceptance: "owner" } as const satisfies StandInOptions;
export const CLIENT_VISIBLE = /client-visible/u;
export const ACCESS_DENIED = /access_denied/u;
export const DECLARATION = /declaration/u;
export const REVIEW = /review/u;
export const GRAMMAR_ONLY = '"time_range":{}';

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
): Promise<Record<string, AssertionResult | undefined>> {
  const testCase = caseNamed(caseId);
  const results = await runFamilyAssertions(testCase, { families: { authorization: target } });
  // A case that judges one record keys its result by case id; a case that judges several, by `<case id>@<record id>`.
  const only = testCase.requirements.length === 1 ? testCase.requirements[0]?.id : undefined;
  return Object.fromEntries(
    results.map((result) => [only ?? result.caseId.split("@").at(-1) ?? result.caseId, result])
  );
}

export const outcomes = (results: Record<string, AssertionResult | undefined>, ids: readonly string[]) =>
  Object.fromEntries(ids.map((id) => [id, results[id]?.outcome ?? "absent"]));
export const same = (ids: readonly string[], outcome: string) => Object.fromEntries(ids.map((id) => [id, outcome]));
export const reason = (result: AssertionResult | undefined) => JSON.stringify(result);

/** The same target with the stated declaration acceptance removed. */
export function withoutAcceptance(target: AuthorizationFamily): AuthorizationFamily {
  const { declarationAcceptance: _stated, ...rest } = target as AuthorizationFamily & {
    declarationAcceptance?: unknown;
  };
  return rest as AuthorizationFamily;
}

/** The target, except that a pushed request whose authorization_details match `accepts` is accepted outright. */
export function acceptingProbes(base: AuthorizationFamily, accepts: (details: string) => boolean): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/par") {
        const details = String((await request.clone().formData()).get("authorization_details") ?? "");
        if (accepts(details)) {
          return Response.json({ request_uri: "urn:synthetic", expires_in: 60 }, { status: 201 });
        }
      }
      return base.request(request);
    },
  };
}
