// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { fail, pass } from "../harness/runner.ts";
import { unverified } from "./held-data.ts";
import { deploymentCase, object } from "./lifecycle-case.ts";

const unknown = "https://conformance.invalid/processing/unregistered";

const MALFORMED_SETS: readonly unknown[] = [
  unknown,
  null,
  [17],
  ["relative"],
  [null],
  [""],
  [{}],
  { permission: unknown },
  [unknown, unknown],
  [unknown, null],
  [unknown, "https://pdpp.dev/processing/ai_training"],
];

/** Members that carry a credential or a grant. A refusal has none of them, at any depth. */
const CREDENTIAL_MEMBERS = new Set([
  "access_token",
  "refresh_token",
  "id_token",
  "device_code",
  "authorization_details",
  "grant_id",
  "grant",
]);

/** The authorization-code member is a credential only on the response itself: a nested `code` names an error. */
const carriesCredential = (value: unknown, topLevel = true): boolean => {
  if (Array.isArray(value)) {
    return value.some((entry) => carriesCredential(entry, false));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.entries(value).some(
    ([name, member]) =>
      CREDENTIAL_MEMBERS.has(name) || (topLevel && name === "code") || carriesCredential(member, false)
  );
};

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
    const controlWorked =
      positive.status === 200 &&
      typeof object(positive.body).access_token === "string" &&
      !!object(positive.body).access_token;
    // The malformed sets are probed even when the control did not work: a credential or grant returned for one of
    // them is a failure whatever the control shows. Only a refusal needs the control to mean anything.
    const replies: { readonly status: number; readonly body: unknown }[] = [];
    for (const value of MALFORMED_SETS) {
      // biome-ignore lint/performance/noAwaitInLoops: Each attempt starts a new isolated authorization.
      replies.push(await fixture.authorizeDetails([{ ...fixture.ordinaryDetail, processing_permissions: value }]));
    }
    if (replies.some((reply) => carriesCredential(reply.body))) {
      return fail("A malformed permission request received a credential or grant.");
    }
    if (!controlWorked) {
      return unverified("The ordinary control did not return an access token.");
    }
    return replies.every(
      (reply) =>
        reply.status >= 400 && reply.status < 500 && object(reply.body).error === "invalid_authorization_details"
    )
      ? pass()
      : fail("A malformed permission request did not receive invalid_authorization_details without issuance.");
  }
);
