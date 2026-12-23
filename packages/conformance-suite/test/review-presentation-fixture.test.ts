// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPresentationFixture, pageReference, renderFixturePage } from "./fixtures/review-presentation.ts";

test("the synthetic renderer keeps ordinary literal punctuation inside the declaration label", () => {
  const { final } = buildPresentationFixture();
  const html = renderFixturePage(final);
  const label = '<p><strong>Libellé de source</strong> Journal [atelier] &amp; « résumé » (équipe)</p>';
  assert.ok(html.includes(label));
  assert.equal(html.split(label).length, 2);
  assert.equal((html.match(/<section>/gu) ?? []).length, final.sections.length);
  assert.equal((html.match(/<h2>/gu) ?? []).length, final.sections.length);
  assert.ok(html.includes('<article lang="fr-CA">'));
});

test("the fixture distinguishes chosen declaration language from requested locale and narrows final fields", () => {
  const { earlier, final, optional, retainedEarlier, omittedOptionalFields } = buildPresentationFixture();
  assert.equal(final.requestedLocale, "fr-CA");
  assert.equal(final.declarationLanguage, "fr");
  assert.deepEqual(earlier.disclosedFields, ["date", "notes"]);
  assert.deepEqual(optional.disclosedFields, []);
  assert.deepEqual(omittedOptionalFields, ["tags"]);
  assert.deepEqual(final.disclosedFields, ["date"]);
  assert.match(renderFixturePage(optional), /Facultatif : non inclus/u);
  assert.match(renderFixturePage(final), /Champs communiqués<\/strong> Date/u);
  assert.doesNotMatch(renderFixturePage(final), /Champs communiqués<\/strong>.*Notes/u);
  assert.deepEqual(retainedEarlier.page, pageReference(earlier));
  assert.equal(retainedEarlier.valueKey, "stream.earlier-label");
  assert.equal(retainedEarlier.chosenLanguage, "fr");
  assert.equal(retainedEarlier.shownText, earlier.sections[0]?.rows[0]?.text);
});

test("each blank human-only question references the exact synthetic page digests", () => {
  const { earlier, final, optional, humanQuestions } = buildPresentationFixture();
  assert.deepEqual(humanQuestions.map(({ rule }) => rule), ["6.R1069-1", "AS-34c", "AS-7a"]);
  const knownPages = new Map([earlier, final, optional].map((page) => [page.id, pageReference(page)]));
  for (const question of humanQuestions) {
    assert.equal(question.status, "pending-human");
    assert.ok(!("answer" in question));
    assert.ok(question.pages.length > 0);
    for (const page of question.pages) {
      assert.deepEqual(page, knownPages.get(page.id));
      assert.match(page.sha256, /^[a-f0-9]{64}$/u);
    }
  }
});

test("a changed literal label or earlier page cannot reuse an evidence digest", () => {
  const { earlier, final } = buildPresentationFixture();
  assert.notDeepEqual(pageReference(earlier), pageReference(final));
  const changed = {
    ...final,
    sections: final.sections.map((section) => ({
      ...section,
      rows: section.rows.map((row) => row.id === "source.label" ? { ...row, text: row.text.replace(" & ", " et ") } : row),
    })),
  };
  assert.notEqual(pageReference(changed).sha256, pageReference(final).sha256);
  assert.notEqual(pageReference({ ...final, declarationLanguage: "fr-CA" }).sha256, pageReference(final).sha256);
});
