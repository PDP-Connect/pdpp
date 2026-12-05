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

const issuesCredential = (reply: { readonly status: number; readonly body: unknown }) =>
  reply.status < 400 || carriesCredential(reply.body);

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
    let refusedEach = true;
    for (const value of MALFORMED_PERMISSIONS) {
      // biome-ignore lint/performance/noAwaitInLoops: Each attempt starts a new isolated authorization.
      const reply = await fixture.authorizeDetails([{ ...fixture.ordinaryDetail, processing_permissions: value }]);
      // An issued or leaked credential is an observed failure, whether or not the ordinary control worked.
      if (issuesCredential(reply)) {
        return fail("A malformed permission request was answered with a credential or grant.");
      }
      refusedEach &&= reply.status < 500 && object(reply.body).error === "invalid_authorization_details";
    }
    if (!controlWorks) {
      return unverified("The ordinary control did not return an access token.");
    }
    return refusedEach
      ? pass()
      : fail("A malformed permission request did not receive invalid_authorization_details without issuance.");
  }
);
