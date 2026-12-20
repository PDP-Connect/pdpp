// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";

/** A journey with no browser: the page answers `evaluate` from a fixed body text and a fixed set of selectors present. */
function journeyWith(refusalNotice: string | undefined, bodyText: string, present: readonly string[], code?: { readonly attribute: string; readonly value: string | null }) {
  const page = {
    evaluate: (expression: string) =>
      Promise.resolve(
        expression.includes("innerText") ? bodyText : expression.includes("getAttribute") ? (code?.value ?? null) : present.some((selector) => expression.includes(JSON.stringify(selector)))
      ),
  };
  const journey = Object.create(AuthorizationJourney.prototype) as unknown as Record<string, unknown> & Pick<AuthorizationJourney, "shownRefusal">;
  journey.run = { parameters: { ...(refusalNotice !== undefined && { refusalNotice }), ...(code && { refusalCodeAttribute: code.attribute }) } };
  journey.page = () => Promise.resolve(page);
  return journey;
}

test("a page with the kit's refusal notice and no error is the product's refusal, with no code", async () => {
  const journey = journeyWith("[data-testid=notice]", "We couldn't open this request", ["[data-testid=notice]"]);
  assert.deepEqual(await journey.shownRefusal(), {});
});

test("a page without the notice, or a kit that names none, is no refusal", async () => {
  assert.equal(await journeyWith("[data-testid=notice]", "Loading", []).shownRefusal(), undefined);
  assert.equal(await journeyWith(undefined, "We couldn't open this request", ["[data-testid=notice]"]).shownRefusal(), undefined);
});

test("an OAuth error the page shows as JSON is still read first", async () => {
  const journey = journeyWith("[data-testid=notice]", JSON.stringify({ error: "invalid_request" }), ["[data-testid=notice]"]);
  assert.deepEqual(await journey.shownRefusal(), { error: "invalid_request" });
});

test("a notice whose element carries the error code answers with that error", async () => {
  const journey = journeyWith("[data-testid=notice]", "This request cannot be approved", ["[data-testid=notice]"], { attribute: "data-error-code", value: "invalid_authorization_details" });
  assert.deepEqual(await journey.shownRefusal(), { error: "invalid_authorization_details" });
  const bare = journeyWith("[data-testid=notice]", "x", ["[data-testid=notice]"], { attribute: "data-error-code", value: null });
  assert.deepEqual(await bare.shownRefusal(), {});
});
