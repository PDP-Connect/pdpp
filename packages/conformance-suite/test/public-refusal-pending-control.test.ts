// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { legacyOutcomeName } from "../src/harness/runner.ts";
import type { Sent } from "../src/tests/authorization-family-support.ts";
import { decideSentRefusals, refusalOutcome } from "../src/tests/authorization-family-support.ts";

type Opening = "review" | "sign-in" | "issued";

/** Inert exchange observations exercise the public-family decision path, not a verdict stub. */
function exchange(viaPar: boolean, opening: Opening, invalid: "refused" | "issued" | "unbound" = "refused") {
  const callback = "https://fixture.invalid/callback";
  const readReview = { called: 0 };
  const review: AuthorizationReview = {
    artifact: null,
    // The owner approves the control and the AS issues its code (the final answer of a valid control, Core 1218).
    finish: () =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: `${callback}?code=control&state=control` } })
      ),
    retained: () => Promise.resolve(null),
    revision: "fixture-review",
    shown: null,
  };
  const family = {
    client: { id: "inert-fixture", redirectUri: callback },
    observeReviewEntry(location: string) {
      readReview.called += 1;
      return Promise.resolve(location === "https://fixture.invalid/review" ? review : null);
    },
  } as AuthorizationFamily;

  const entry = { name: viaPar ? "pushed authorization request" : "authorization request", viaPar };
  const redirect = (url: string) => new Response(null, { status: 302, headers: { location: url } });
  const pending =
    opening === "issued"
      ? redirect(`${callback}?code=control&state=control`)
      : redirect(`https://fixture.invalid/${opening}`);
  const control: Sent = {
    entry,
    open: () => Promise.resolve(pending),
    response: viaPar ? Response.json({ request_uri: "urn:fixture:control", expires_in: 60 }, { status: 201 }) : pending,
    state: "control",
  };
  const invalidReply =
    invalid === "issued"
      ? redirect(`${callback}?code=inert-observation&state=probe`)
      : redirect(
          `${callback}?error=invalid_authorization_details&state=${invalid === "unbound" ? "not-probe" : "probe"}`
        );
  const probe: Sent = {
    entry,
    open: () => Promise.resolve(invalidReply),
    response: invalidReply,
    state: "probe",
  };
  return { control, family, probe, readReview };
}

for (const viaPar of [false, true]) {
  const route = viaPar ? "PAR" : "direct";
  for (const [opening, expected] of [
    ["review", "pass"],
    ["sign-in", "not-verified"],
    ["issued", "not-verified"],
  ] as const) {
    test(`${route}: correlated public refusal with ${opening} on the valid control is ${expected}`, async () => {
      const { control, family, probe, readReview } = exchange(viaPar, opening);
      const { decisions } = await decideSentRefusals(family, [control], [[probe]]);
      const verdict = refusalOutcome(decisions, [0], "Fixture public refusal");
      assert.equal(legacyOutcomeName(verdict.outcome), expected, JSON.stringify(verdict));
      assert.equal(readReview.called, opening === "issued" ? 0 : 1);
    });
  }
}

test("an uncorrelated refusal stays Not verified despite an observed valid review", async () => {
  const { control, family, probe } = exchange(false, "review", "unbound");
  const { decisions } = await decideSentRefusals(family, [control], [[probe]]);
  assert.equal(legacyOutcomeName(refusalOutcome(decisions, [0], "Fixture public refusal").outcome), "not-verified");
});

test("correlated issuance for the invalid request without review remains Fail", async () => {
  const { control, family, probe } = exchange(false, "sign-in", "issued");
  const { decisions } = await decideSentRefusals(family, [control], [[probe]]);
  assert.equal(refusalOutcome(decisions, [0], "Fixture public refusal").outcome, "fail");
});

test("an observed review on the direct entry cannot stand in for a PAR control", async () => {
  const direct = exchange(false, "review");
  const pushed = exchange(true, "sign-in");
  const { decisions } = await decideSentRefusals(direct.family, [direct.control, pushed.control], [[pushed.probe]]);
  assert.equal(legacyOutcomeName(refusalOutcome(decisions, [0], "Fixture public refusal").outcome), "not-verified");
});

test("an observed review on the same entry cannot stand in for a named control of another shape", async () => {
  const unrelated = exchange(false, "review");
  const matched = exchange(false, "issued");
  const { decisions } = await decideSentRefusals(
    unrelated.family,
    [unrelated.control, matched.control],
    [[matched.probe]],
    [[matched.control]]
  );
  assert.equal(legacyOutcomeName(refusalOutcome(decisions, [0], "Fixture public refusal").outcome), "not-verified");
});
