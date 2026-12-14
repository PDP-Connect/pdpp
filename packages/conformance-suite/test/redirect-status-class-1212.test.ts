// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// RFC 6749 §1.7 leaves the redirection method to the AS, and Core 1419 makes the actual status authoritative for
// redirection. An account page may answer its authorization entry with Next.js redirect(), which is HTTP 307. The authorization
// family must follow that entry to the owner's review, and read a callback delivered with any redirect status.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import type { Sent } from "../src/tests/authorization-family-support.ts";
import { decideSentRefusals, refusalOutcome } from "../src/tests/authorization-family-support.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const CALLBACK = "https://fixture.invalid/callback";
const REVIEW = "https://fixture.invalid/review";

function redirect(status: number, location: string) {
  return new Response(null, { status, headers: { location } });
}

/** An entry that redirects the owner to review with `entryStatus`, and a code and a refusal delivered with `callbackStatus`. */
function exchange(viaPar: boolean, entryStatus: number, callbackStatus: number) {
  const readReview = { called: 0 };
  const review: AuthorizationReview = {
    artifact: null,
    finish: () => Promise.resolve(redirect(callbackStatus, `${CALLBACK}?code=control&state=control`)),
    retained: () => Promise.resolve(null),
    revision: "fixture-review",
    shown: null,
  };
  const family = {
    client: { id: "inert-fixture", redirectUri: CALLBACK },
    observeReviewEntry(location: string) {
      readReview.called += 1;
      return Promise.resolve(location === REVIEW ? review : null);
    },
  } as AuthorizationFamily;
  const entry = { name: viaPar ? "pushed authorization request" : "authorization request", viaPar };
  const toReview = redirect(entryStatus, REVIEW);
  const control: Sent = {
    entry,
    open: () => Promise.resolve(toReview),
    response: viaPar
      ? Response.json({ request_uri: "urn:fixture:control", expires_in: 60 }, { status: 201 })
      : toReview,
    state: "control",
  };
  const refused = redirect(callbackStatus, `${CALLBACK}?error=invalid_authorization_details&state=probe`);
  const probe: Sent = { entry, open: () => Promise.resolve(refused), response: refused, state: "probe" };
  return { control, family, probe, readReview };
}

for (const viaPar of [false, true]) {
  const route = viaPar ? "PAR" : "direct";
  for (const status of [301, 302, 303, 307, 308]) {
    test(`${route}: an entry redirect with HTTP ${status} is followed to the owner's review`, async () => {
      const { control, family, probe, readReview } = exchange(viaPar, status, 302);
      const { decisions } = await decideSentRefusals(family, [control], [[probe]]);
      const verdict = refusalOutcome(decisions, [0], "Fixture public refusal");
      assert.equal(readReview.called, 1);
      assert.equal(legacyOutcomeName(verdict.outcome), "pass", JSON.stringify(verdict));
    });

    test(`${route}: a code and a refusal delivered to the callback with HTTP ${status} are read`, async () => {
      const { control, family, probe } = exchange(viaPar, 302, status);
      const { decisions } = await decideSentRefusals(family, [control], [[probe]]);
      const verdict = refusalOutcome(decisions, [0], "Fixture public refusal");
      assert.equal(legacyOutcomeName(verdict.outcome), "pass", JSON.stringify(verdict));
    });
  }

  test(`${route}: a 3xx without a redirect meaning (HTTP 304) is not followed`, async () => {
    const { control, family, probe, readReview } = exchange(viaPar, 304, 302);
    const { decisions } = await decideSentRefusals(family, [control], [[probe]]);
    const verdict = refusalOutcome(decisions, [0], "Fixture public refusal");
    assert.equal(readReview.called, 0);
    assert.notEqual(legacyOutcomeName(verdict.outcome), "pass", JSON.stringify(verdict));
  });
}
