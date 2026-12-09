// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { observeConsentUiLocale } from "../src/tests/consent-ui-locale.ts";

function page(renderedHtml: string, language: string | null = null) {
  return { renderedHtml, displayedAccessMode: { language, mode: "single_use" as const } };
}

test("the supported request locale is read from the captured review, not an owner control", () => {
  const french = page('<!doctype html><html lang="fr"><main>Une seule utilisation</main></html>', "fr");
  const english = page('<main lang="en">For one use</main>', "en");
  assert.equal(observeConsentUiLocale(french, ["fr"], ["en", "fr"]), "matched");
  const canadianFrench = page('<main lang="fr-CA">Une seule utilisation</main>', "fr-CA");
  assert.equal(observeConsentUiLocale(canadianFrench, ["fr"], ["en", "fr"]), "matched");
  assert.equal(observeConsentUiLocale(english, ["fr"], ["en", "fr"]), "different");
  assert.equal(observeConsentUiLocale(english, ["fr"], ["en"]), "fallback");
  assert.equal(observeConsentUiLocale(english, ["fr"], undefined), "unobserved");
});

test("request order and region fallback follow Lookup for advertised UI languages", () => {
  const french = page("<html lang=fr><p>Une seule utilisation</p></html>");
  const spanish = page("<html lang='es'><p>Para un solo uso</p></html>", "es");
  assert.equal(observeConsentUiLocale(french, ["eo", "fr-CA", "es"], ["en", "es", "fr"]), "matched");
  assert.equal(observeConsentUiLocale(spanish, ["eo", "fr-CA", "es"], ["en", "es", "fr"]), "different");
  assert.equal(observeConsentUiLocale(spanish, ["eo", "es-MX", "fr"], ["en", "es", "fr"]), "matched");
});

test("a label or capture metadata alone does not prove the language of visible AS prose", () => {
  const langOnly = '<html data-lang="fr"><p>Une seule utilisation</p></html>';
  const nested = '<div><script>const markup = "<html lang=fr>";</script></div>';
  const fakeAttribute = `<html data-caption='fake lang="fr"'><p>Content</p></html>`;
  assert.equal(observeConsentUiLocale(page(langOnly, "fr"), ["fr"], ["fr"]), "unobserved");
  assert.equal(observeConsentUiLocale(page(nested, "fr"), ["fr"], ["fr"]), "unobserved");
  assert.equal(observeConsentUiLocale(page(fakeAttribute, "fr"), ["fr"], ["fr"]), "unobserved");
  assert.equal(
    observeConsentUiLocale({ renderedHtml: "<main lang=fr></main>" }, ["fr"], ["fr"]),
    "unobserved"
  );
  assert.equal(observeConsentUiLocale(page("<main lang=fr>For one use</main>", "en"), ["fr"], ["fr"]), "different");
});
