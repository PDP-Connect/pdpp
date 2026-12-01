// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { fail, pass } from "../harness/runner.ts";
import { unverified } from "./held-data.ts";
import { deploymentCase, object } from "./lifecycle-case.ts";

const unknown = "https://conformance.invalid/processing/unregistered";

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
    if (
      positive.status !== 200 ||
      typeof object(positive.body).access_token !== "string" ||
      !object(positive.body).access_token
    ) {
      return unverified("The ordinary control did not return an access token.");
    }
    for (const value of [
      unknown,
      null,
      [17],
      ["relative"],
      [unknown, unknown],
      [unknown, "https://pdpp.dev/processing/ai_training"],
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: Each attempt starts a new isolated authorization.
      const reply = await fixture.authorizeDetails([{ ...fixture.ordinaryDetail, processing_permissions: value }]);
      const body = object(reply.body);
      if (
        !(
          reply.status >= 400 &&
          reply.status < 500 &&
          body.error === "invalid_authorization_details" &&
          ["access_token", "refresh_token", "code", "authorization_details", "grant_id"].every((key) => !(key in body))
        )
      ) {
        return fail("A malformed permission request did not receive invalid_authorization_details without issuance.");
      }
    }
    return pass();
  }
);
