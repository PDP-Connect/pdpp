// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { DeclarationLabel } from "../src/harness/selection-fixture.ts";
import { chosenLanguageKey, declarationDisplayOf, declarationLabelBinding } from "../src/tests/declaration-label-binding.ts";

const label = (text: string, language: string | null, member = "display.name"): DeclarationLabel => ({ member, language, text });
const map = { name: { en: "Library", fr: "Bibliothèque", "fr-CA": "Bibliothèque" }, defaultLanguage: "fr" };
const outcome = (...args: Parameters<typeof declarationLabelBinding>) => declarationLabelBinding(...args).outcome;

describe("rule 1: the shown string against the bound string and member", () => {
  test("a different bound text or member differs", () => {
    assert.equal(outcome(label("Library", null), label("Bibliothèque", "fr"), map, []), "differs");
    assert.equal(outcome(label("Library", null), label("Library", "en", "display.description"), map, []), "differs");
  });
  test("a label bound but not shown differs; none on either side holds", () => {
    assert.equal(outcome(undefined, label("Library", "en"), map, []), "differs");
    assert.equal(outcome(undefined, undefined, undefined, []), "holds");
  });
});

describe("rule 2: a value from a language map", () => {
  test("the key the choice rules select, bound with the text shown, holds; decided from the text, not the page's lang", () => {
    assert.equal(outcome(label("Bibliothèque", null), label("Bibliothèque", "fr"), map, []), "holds");
    assert.equal(outcome(label("Library", null), label("Library", "en"), map, ["en-GB"]), "holds");
  });
  test("fail arm: a wrong key bound", () => {
    // en is a key of the map, but its version is not the text shown.
    assert.equal(outcome(label("Bibliothèque", null), label("Bibliothèque", "en"), map, []), "differs");
    // fr-CA's version equals the text, but the choice rules select fr for an empty list.
    assert.equal(outcome(label("Bibliothèque", null), label("Bibliothèque", "fr-CA"), map, []), "differs");
    assert.equal(outcome(label("Bibliothèque", null), label("Bibliothèque", null), map, []), "differs");
  });
  test("fail arm: map text the binding omits, or text that is no version of the map", () => {
    assert.equal(outcome(label("Bibliothèque", null), undefined, map, []), "differs");
    assert.equal(outcome(label("Libreria", null), label("Libreria", "fr"), map, []), "differs");
  });
});

describe("rule 3: a plain string", () => {
  const plain = { name: "Library", defaultLanguage: "en" };
  const untagged = { name: "Library", defaultLanguage: undefined };
  test("no tag, or the default_language tag, holds; a plain name the artifact does not bind holds", () => {
    assert.equal(outcome(label("Library", null), label("Library", null), plain, []), "holds");
    assert.equal(outcome(label("Library", null), label("Library", "EN"), plain, []), "holds");
    assert.equal(outcome(label("Library", null), undefined, untagged, []), "holds");
  });
  test("fail arm: a tag other than default_language", () => {
    assert.equal(outcome(label("Library", null), label("Library", "fr"), plain, []), "differs");
  });
  test("fail arm: a language bound where the declaration states none", () => {
    assert.equal(outcome(label("Library", null), label("Library", "fr"), untagged, []), "differs");
  });
});

describe("rule 4: the page's lang attribute", () => {
  test("a lang the page gives must equal the bound tag", () => {
    assert.equal(outcome(label("Bibliothèque", "en"), label("Bibliothèque", "fr"), map, []), "differs");
    assert.equal(outcome(label("Bibliothèque", "FR"), label("Bibliothèque", "fr"), map, []), "holds");
  });
  test("no lang on the page is not compared: null against fr is not a mismatch", () => {
    assert.equal(outcome(label("Bibliothèque", null), label("Bibliothèque", "fr"), map, []), "holds");
  });
});

test("without the declaration's display, a label the rules need it for is unobserved, never a pass", () => {
  assert.equal(outcome(label("Bibliothèque", null), label("Bibliothèque", "fr"), undefined, []), "unobserved");
  assert.equal(outcome(label("Library", "en"), label("Library", "fr"), undefined, []), "differs");
});

test("Core 6.R1079-6.R1081 choice: Lookup shortens tags; no match takes default_language without regard to case", () => {
  assert.equal(chosenLanguageKey(["en", "es", "FR"], ["eo", "es-MX", "en-US"], "FR"), "es");
  assert.equal(chosenLanguageKey(["en", "es", "FR"], ["zh-Hant-x-a"], "fr"), "FR");
  assert.equal(chosenLanguageKey(["en", "es-x"], ["es-x-y"], "en"), "en");
  assert.equal(chosenLanguageKey(["en"], [], undefined), undefined);
});

test("declarationDisplayOf reads display.name and default_language", () => {
  assert.deepEqual(declarationDisplayOf({ display: { name: { fr: "B" }, default_language: "fr" } }), { name: { fr: "B" }, defaultLanguage: "fr" });
  assert.deepEqual(declarationDisplayOf({ display: { name: "B" } }), { name: "B", defaultLanguage: undefined });
  assert.equal(declarationDisplayOf(null), undefined);
});
