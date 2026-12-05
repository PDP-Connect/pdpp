// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { fail, pass } from "../harness/runner.ts";
import { unverified } from "./held-data.ts";
import { deploymentCase, object } from "./lifecycle-case.ts";

const unknown = "https://conformance.invalid/processing/unregistered";

/** Malformed shapes plus unknown values; none may be ignored, narrowed or replaced by an ordinary grant. */
const MALFORMED_PERMISSIONS: readonly unknown[] = [
  unknown,
  null,
  [17],
  ["relative"],
  [null],
  [""],
  [{}],
  { permission: unknown },
  { uri: unknown },
  [unknown, unknown],
  [unknown, null],
  [null, unknown],
  [unknown, "https://pdpp.dev/processing/ai_training"],
];

/** Credentials are named recursively; a code is sensitive only when it matches an observed issued code. */
const CREDENTIAL_MEMBERS = new Set([
  "access_token",
  "refresh_token",
  "id_token",
  "device_code",
  "authorization_details",
  "grant_id",
  "grant",
  "token",
]);
const carriesCredential = (value: unknown, issuedCodes: ReadonlySet<string>): boolean => {
  if (Array.isArray(value)) {
    return value.some((entry) => carriesCredential(entry, issuedCodes));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.entries(value).some(([name, member]) => {
    if (name === "authorization_details") {
      return false;
    }
    const credentialValue =
      (typeof member === "string" && member.length > 0) ||
      (typeof member === "object" && member !== null && (!Array.isArray(member) || member.length > 0));
    return (
      (CREDENTIAL_MEMBERS.has(name) && credentialValue) ||
      (name === "code" && typeof member === "string" && issuedCodes.has(member)) ||
      carriesCredential(member, issuedCodes)
    );
  });
};
const codesIn = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap(codesIn);
  }
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.entries(value).flatMap(([name, member]) => [
    ...(name === "code" && typeof member === "string" ? [member] : []),
    ...codesIn(member),
  ]);
};
const issuesCredential = (reply: { readonly body: unknown }, issuedCodes: ReadonlySet<string>) => {
  if (typeof reply.body === "string") {
    try {
      const location = new URL(reply.body);
      const params = new URLSearchParams(`${location.search.slice(1)}&${location.hash.slice(1)}`);
      if (["code", "access_token", "refresh_token", "id_token"].some((key) => params.has(key))) {
        return true;
      }
    } catch {
      // A non-URL response body is not an authorization redirect.
    }
  }
  const body = object(reply.body);
  return (typeof body.code === "string" && body.code.length > 0) || carriesCredential(reply.body, issuedCodes);
};

function classify(
  reply: { readonly status: number; readonly body: unknown },
  registeredRedirectUri?: string
): "refused" | "wrong" | "undecided" {
  if ((reply.status === 302 || reply.status === 303) && typeof reply.body === "string" && registeredRedirectUri) {
    try {
      const location = new URL(reply.body);
      const registered = new URL(registeredRedirectUri);
      const actual = [...location.searchParams].filter(([key]) => key !== "error");
      const expected = [...registered.searchParams];
      const sameMultiset =
        actual.length === expected.length &&
        expected.every(([key, value]) => {
          const index = actual.findIndex(([candidate, item]) => candidate === key && item === value);
          if (index < 0) {
            return false;
          }
          actual.splice(index, 1);
          return true;
        });
      if (
        location.origin === registered.origin &&
        location.pathname === registered.pathname &&
        sameMultiset &&
        location.searchParams.getAll("error").length === 1 &&
        location.searchParams.getAll("error")[0] === "invalid_authorization_details" &&
        !location.searchParams.has("code")
      ) {
        return "refused";
      }
    } catch {
      // A non-URL response body is not an OAuth redirect.
    }
  }
  const { error } = object(reply.body);
  if (reply.status < 400 || reply.status >= 500 || typeof error !== "string") {
    return "undecided";
  }
  return error === "invalid_authorization_details" ? "refused" : "wrong";
}
export const PROCESSING_REFUSAL = deploymentCase(
  "AS-14",
  "malformed-permissions-no-fallback",
  "A valid ordinary grant is issued and malformed permission sets are refused without returning a credential or grant.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.authorizeDetails && fixture.ordinaryDetail)) {
      return unverified("No isolated ordinary authorization and observed OAuth/RAR result.");
    }
    const positive = await fixture.authorizeDetails([fixture.ordinaryDetail]);
    const controlWorks =
      positive.status === 200 &&
      typeof object(positive.body).access_token === "string" &&
      Boolean(object(positive.body).access_token);
    const issuedCodes = new Set(codesIn(positive.body));
    const decisions = new Set<ReturnType<typeof classify>>();
    for (const value of MALFORMED_PERMISSIONS) {
      // biome-ignore lint/performance/noAwaitInLoops: Each attempt starts a new isolated authorization.
      const reply = await fixture.authorizeDetails([{ ...fixture.ordinaryDetail, processing_permissions: value }]);
      if (issuesCredential(reply, issuedCodes)) {
        return fail("A malformed permission request was answered with a credential or grant.");
      }
      decisions.add(classify(reply, fixture.registeredRedirectUri));
    }
    if (decisions.has("wrong")) {
      return fail("A malformed permission request did not receive invalid_authorization_details without issuance.");
    }
    if (!controlWorks) {
      return unverified("The ordinary control did not return an access token.");
    }
    return decisions.has("undecided")
      ? unverified(
          "A malformed permission request got an answer that is neither a credential nor a structured OAuth refusal (a redirect, a 2xx or 5xx without a credential, or an undecodable body)."
        )
      : pass();
  }
);
