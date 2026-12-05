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
  { uri: unknown },
  [unknown, null],
  [unknown, unknown],
  [unknown, "https://pdpp.dev/processing/ai_training"],
];

const CREDENTIAL_KEYS = new Set([
  "access_token",
  "refresh_token",
  "id_token",
  "device_code",
  "code",
  "token",
  "authorization_details",
  "grant",
  "grant_id",
]);

/** Whether a credential or grant member appears anywhere in a decoded response body. */
function carriesCredential(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(carriesCredential);
  }
  const node = object(value);
  return Object.entries(node).some(([key, member]) => CREDENTIAL_KEYS.has(key) || carriesCredential(member));
}

/** A credential or grant in a decoded answer is issuance. A status alone is not: a redirect can carry an OAuth error. */
const issuesCredential = (reply: { readonly body: unknown }) => carriesCredential(reply.body);

/**
 * What a malformed-permission answer decides. A 4xx with the expected structured error is a refusal; a 4xx with
 * another structured OAuth error is a nonconforming rejection; anything else (a redirect, a 2xx without a
 * credential, a 5xx, an undecodable body) decides nothing.
 */
function classify(reply: { readonly status: number; readonly body: unknown }): "refused" | "wrong" | "undecided" {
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
    const decisions = new Set<ReturnType<typeof classify>>();
    for (const value of MALFORMED_PERMISSIONS) {
      // biome-ignore lint/performance/noAwaitInLoops: Each attempt starts a new isolated authorization.
      const reply = await fixture.authorizeDetails([{ ...fixture.ordinaryDetail, processing_permissions: value }]);
      // An issued or leaked credential is an observed failure, whether or not the ordinary control worked.
      if (issuesCredential(reply)) {
        return fail("A malformed permission request was answered with a credential or grant.");
      }
      decisions.add(classify(reply));
    }
    // An observed nonconforming rejection is a failure whether or not the ordinary control worked.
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
