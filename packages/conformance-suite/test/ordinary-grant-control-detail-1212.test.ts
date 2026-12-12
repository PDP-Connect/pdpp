// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-36d's ordinary-grant control passes only when five conditions hold. Its failure detail names each condition with
// the value observed, so a failed control says which one failed instead of always claiming processing authority.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ordinaryGrantControlFailure } from "../src/tests/authorization-family-admission.ts";

const GRANT = { grant_id: "grant-1", purpose_code: "https://pdpp.dev/purpose/ai_training" };

function names(detail: string, ...parts: string[]) {
  for (const part of parts) {
    assert.ok(detail.includes(part), `${JSON.stringify(part)} is not in: ${detail}`);
  }
}

test("a grant_id mismatch is named with both observed values", () => {
  names(
    ordinaryGrantControlFailure({ response: { status: 200 }, grant: GRANT }, { grant_id: "grant-2" }),
    "token exchange HTTP 200 (observed 200)",
    "no processing_permissions in the token result's grant (observed absent)",
    `introspected grant_id equals the token result's (observed "grant-2" against "grant-1")`
  );
});

test("a processing permission on the grant is named with its value", () => {
  names(
    ordinaryGrantControlFailure(
      {
        response: { status: 200 },
        grant: { ...GRANT, processing_permissions: ["https://pdpp.dev/processing/ai_training"] },
      },
      { grant_id: "grant-1" }
    ),
    `no processing_permissions in the token result's grant (observed ["https://pdpp.dev/processing/ai_training"])`
  );
});

test("a changed purpose and an absent introspection grant are named", () => {
  names(
    ordinaryGrantControlFailure(
      {
        response: { status: 200 },
        grant: { grant_id: "grant-1", purpose_code: "https://pdpp.dev/purpose/personalization" },
      },
      {}
    ),
    `grant purpose_code https://pdpp.dev/purpose/ai_training (observed "https://pdpp.dev/purpose/personalization")`,
    `(observed absent against "grant-1")`
  );
});

test("a missing token response and grant do not throw", () => {
  names(ordinaryGrantControlFailure({ response: undefined }, {}), "(observed no response)");
});

test("a processing permission on the introspected grant is named with its value", () => {
  names(
    ordinaryGrantControlFailure(
      { response: { status: 200 }, grant: GRANT },
      { grant_id: "grant-1", processing_permissions: ["x"] }
    ),
    `no processing_permissions in the introspected grant (observed ["x"])`,
    `introspected grant_id equals the token result's (observed "grant-1" against "grant-1")`
  );
});
