// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { localeThatShowsTheList, observeConsentUiLocale, showsTheList } from "../src/tests/consent-ui-locale.ts";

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

test("the list is shown at work only by a language other than the one the server falls back to", () => {
  const english = page('<main lang="en-GB">For one use</main>', "en");
  const french = page("<html lang=fr><p>Une seule utilisation</p></html>");
  assert.equal(localeThatShowsTheList(["en", "en-US", "fr"], english), "fr");
  assert.equal(localeThatShowsTheList(["en", "fr"], undefined), undefined);
  // Exactly one advertised language leaves nothing else to choose.
  assert.equal(localeThatShowsTheList(["en"], english), "en");
  assert.equal(localeThatShowsTheList(["en-US", "en-GB"], undefined), undefined);
  assert.equal(localeThatShowsTheList(["en-US", "en-GB"], english), "en-US");
  assert.equal(localeThatShowsTheList([], english), undefined);
  // A server that answers every request in English matches a request for English; that shows nothing.
  assert.equal(showsTheList(["en", "fr"], [english, english], ["matched", "fallback"], 1), false);
  assert.equal(showsTheList(["en", "fr"], [english, english, french], ["matched", "fallback", "matched"], 1), true);
  assert.equal(showsTheList(["en"], [english, english], ["matched", "fallback"], 1), true);
  assert.equal(showsTheList(["en", "fr"], [french], ["matched"], 1), false);
});

test("request order and region fallback follow Lookup for advertised UI languages", () => {
  const french = page("<html lang=fr><p>Une seule utilisation</p></html>");
  const spanish = page("<html lang='es'><p>Para un solo uso</p></html>", "es");
  assert.equal(observeConsentUiLocale(french, ["eo", "fr-CA", "es"], ["en", "es", "fr"]), "matched");
  assert.equal(observeConsentUiLocale(spanish, ["eo", "fr-CA", "es"], ["en", "es", "fr"]), "different");
  assert.equal(observeConsentUiLocale(spanish, ["eo", "es-MX", "fr"], ["en", "es", "fr"]), "matched");
});

test("a page that names its language without the region matches the region that was asked for", () => {
  const portuguese = page('<main lang="pt">Uma única utilização</main>', "pt");
  const english = page('<main lang="en">For one use</main>', "en");
  assert.equal(observeConsentUiLocale(portuguese, ["pt-BR"], ["en", "pt-BR"]), "matched");
  assert.equal(observeConsentUiLocale(english, ["pt-BR"], ["en", "pt-BR"]), "different");
});

test("two regional variants distinguish following the list from reusing the fallback", () => {
  const offered = ["pt-BR", "pt-PT"];
  const br = page('<main lang="pt-BR">Uma utilização</main>', "pt-BR");
  const pt = page('<main lang="pt-PT">Uma utilização</main>', "pt-PT");
  assert.equal(localeThatShowsTheList(offered, br), "pt-PT");
  assert.equal(observeConsentUiLocale(pt, ["eo", "pt-PT"], offered), "matched");
  assert.equal(observeConsentUiLocale(br, ["eo", "pt-PT"], offered), "different");
  assert.equal(observeConsentUiLocale(page('<main lang="pt">Uma utilização</main>'), ["pt-PT"], offered), "unobserved");
  assert.equal(showsTheList(offered, [br, pt], ["fallback", "matched"], 0), true);
  assert.equal(showsTheList(offered, [br, br], ["fallback", "matched"], 0), false);
});

test("a label or capture metadata alone does not prove the language of visible AS prose", () => {
  const langOnly = '<html data-lang="fr"><p>Une seule utilisation</p></html>';
  const nested = '<div><script>const markup = "<html lang=fr>";</script></div>';
  const fakeAttribute = `<html data-caption='fake lang="fr"'><p>Content</p></html>`;
  assert.equal(observeConsentUiLocale(page(langOnly, "fr"), ["fr"], ["fr"]), "unobserved");
  assert.equal(observeConsentUiLocale(page(nested, "fr"), ["fr"], ["fr"]), "unobserved");
  assert.equal(observeConsentUiLocale(page(fakeAttribute, "fr"), ["fr"], ["fr"]), "unobserved");
  assert.equal(observeConsentUiLocale({ renderedHtml: "<main lang=fr></main>" }, ["fr"], ["fr"]), "unobserved");
  assert.equal(observeConsentUiLocale(page("<main lang=fr>For one use</main>", "en"), ["fr"], ["fr"]), "different");
});
