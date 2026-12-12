// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { capturedExchanges, isNonDecision } from "../harness/http.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { deploymentCase, lifecycleControlGap, object } from "./lifecycle-case.ts";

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

/** Credential members are named recursively; `code` is sensitive only at the response level. */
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
const carriesCredential = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.some(carriesCredential);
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
    return (CREDENTIAL_MEMBERS.has(name) && credentialValue) || carriesCredential(member);
  });
};
export const issuesCredential = (reply: { readonly body: unknown }) => {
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
  return (typeof body.code === "string" && body.code.length > 0) || carriesCredential(reply.body);
};

export function classifyProcessingRefusal(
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
  if (isNonDecision(reply.status) || reply.status < 400 || reply.status >= 500 || typeof error !== "string") {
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
      return lifecycleControlGap(
        fixture,
        ["authorizeDetails", "ordinaryDetail"],
        "No isolated ordinary authorization and observed OAuth/RAR result."
      );
    }
    const { authorizeDetails, ordinaryDetail } = fixture;
    // The verdict rests on the control grant and on every refusal, so each authorization is a deciding exchange.
    const positive = await decidingRun(() => authorizeDetails([ordinaryDetail]));
    const controlWorks =
      positive.status === 200 &&
      typeof object(positive.body).access_token === "string" &&
      Boolean(object(positive.body).access_token);
    const decisions = new Set<ReturnType<typeof classifyProcessingRefusal>>();
    const refusals = [positive];
    for (const value of MALFORMED_PERMISSIONS) {
      // biome-ignore lint/performance/noAwaitInLoops: Each attempt starts a new isolated authorization.
      const reply = await decidingRun(() =>
        authorizeDetails([{ ...ordinaryDetail, processing_permissions: value }])
      );
      refusals.push(reply);
      if (issuesCredential(reply)) {
        return fail("A malformed permission request was answered with a credential or grant.");
      }
      decisions.add(classifyProcessingRefusal(reply, fixture.registeredRedirectUri));
    }
    if (decisions.has("wrong")) {
      return fail("A malformed permission request did not receive invalid_authorization_details without issuance.");
    }
    if (!controlWorks) {
      const text = "The ordinary control did not return an access token.";
      if (positive.status >= 400 && positive.status < 500 && !isNonDecision(positive.status)) {
        return notRun(
          reason.productAnswered(
            "lifecycleDeployment.open.authorizeDetails",
            `${text} Make the ordinary authorization succeed before running the case again.`
          )
        );
      }
      return inconclusive(text);
    }
    return decisions.has("undecided")
      ? inconclusive(
          "A malformed permission request neither issued a credential nor returned a decisive OAuth refusal (for example, a timeout or throttle)."
        )
      : pass(capturedExchanges(...refusals));
  }
);
