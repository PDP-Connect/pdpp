// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";

/** Execute the same page expression against an isolated minimal document; no browser is needed. */
function journeyWith(refusalNotice: string | undefined, bodyText: string, present: readonly string[], code?: { readonly attribute: string; readonly value: string | null }) {
  const page = {
    evaluate: async (expression: string): Promise<unknown> => runInNewContext(expression, {
      getComputedStyle: () => ({ visibility: "visible" }),
      document: {
        body: { innerText: bodyText },
        querySelectorAll: (selector: string) => present.includes(selector) ? [{
          getClientRects: () => [{}],
          hasAttribute: (name: string) => code?.attribute === name && code.value !== null,
          getAttribute: (name: string) => code?.attribute === name ? code.value : null,
        }] : [],
      },
    }),
  };
  const journey = Object.create(AuthorizationJourney.prototype) as unknown as Record<string, unknown> & Pick<AuthorizationJourney, "shownRefusal">;
  journey.run = { parameters: { ...(refusalNotice !== undefined && { refusalNotice }), ...(code && { refusalCodeAttribute: code.attribute }) } };
  journey.page = () => Promise.resolve(page);
  return journey;
}

test("a page with the kit's refusal notice and no error is a code-free owner-page observation", async () => {
  const journey = journeyWith("[data-testid=notice]", "We couldn't open this request", ["[data-testid=notice]"]);
  assert.deepEqual(await journey.shownRefusal(), { via: "owner-page" });
});

test("a page without the notice, or a kit that names none, is no refusal", async () => {
  assert.equal(await journeyWith("[data-testid=notice]", "Loading", []).shownRefusal(), undefined);
  assert.equal(await journeyWith(undefined, "We couldn't open this request", ["[data-testid=notice]"]).shownRefusal(), undefined);
});

test("a legacy JSON error page contributes a code, without a body or status", async () => {
  const raw = JSON.stringify({ error: "invalid_request", error_description: "private", status: 400 });
  const journey = journeyWith("[data-testid=notice]", raw, []);
  assert.deepEqual(await journey.shownRefusal(), { via: "owner-page", code: "invalid_request" });
  const withNotice = journeyWith("[data-testid=notice]", raw, ["[data-testid=notice]"], { attribute: "data-error-code", value: "access_denied" });
  assert.deepEqual(await withNotice.shownRefusal(), { via: "owner-page", code: "access_denied" });
});

test("a JSON error page in the Core envelope contributes its code, and an answer that is no error is no refusal", async () => {
  const page = (body: unknown) => journeyWith(undefined, JSON.stringify(body), []).shownRefusal();
  assert.deepEqual(await page({ error: { code: "invalid_request", type: "invalid_request_error", message: "private" } }), { via: "owner-page", code: "invalid_request" });
  assert.equal(await page({ error: { message: "private" } }), undefined);
  // A code that is not a usable name shows no refusal: the approval simply did not finish.
  assert.equal(await page({ error: { code: "" } }), undefined);
  assert.equal(await page({ error: "not a code!" }), undefined);
  assert.equal(await page({ data: [] }), undefined);
});

test("a notice whose element carries the error code reports that code", async () => {
  const journey = journeyWith("[data-testid=notice]", "This request cannot be approved", ["[data-testid=notice]"], { attribute: "data-error-code", value: "invalid_authorization_details" });
  assert.deepEqual(await journey.shownRefusal(), { via: "owner-page", code: "invalid_authorization_details" });
  const bare = journeyWith("[data-testid=notice]", "x", ["[data-testid=notice]"], { attribute: "data-error-code", value: null });
  assert.deepEqual(await bare.shownRefusal(), { via: "owner-page" });
});
