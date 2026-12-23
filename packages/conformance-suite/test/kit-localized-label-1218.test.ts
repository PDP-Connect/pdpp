// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { localizedLabelMatches } from "../src/harness/seed/localized-label.ts";
const member = "streams.items.display.label";
const expected = { FR: "Entrées du carnet", es: "Entradas del cuaderno", en: "Notebook entries" };
test("requested regional tag matches the selected primary-language label", () => {
  assert.ok(localizedLabelMatches([{ member, language: "es-MX", text: expected.es }], member, expected, "es"));
});
test("declaration default case matches its uppercase key", () => {
  assert.ok(localizedLabelMatches([{ member, language: "fr", text: expected.FR }], member, expected, "FR"));
});
test("wrong language or text does not match", () => {
  assert.equal(localizedLabelMatches([{ member, language: "en", text: expected.es }], member, expected, "es"), false);
  assert.equal(localizedLabelMatches([{ member, language: "es", text: expected.en }], member, expected, "es"), false);
  assert.equal(localizedLabelMatches([], member, expected, "es"), false);
});
