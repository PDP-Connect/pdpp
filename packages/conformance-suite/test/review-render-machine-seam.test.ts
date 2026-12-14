// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { buildPresentationFixture, pageReference, renderFixturePage } from "./fixtures/review-presentation.ts";
import { reviewRendererTrace } from "./fixtures/review-render-machine-seam.ts";

const EXPECTED_FRAGMENT = "<p><strong>Libellé de source</strong> Journal [atelier] &amp; « résumé » (équipe)</p>";

test("exact final fixture bytes and an approved fixture reference bind distinct declaration values, not product evidence", () => {
  const fixture = buildPresentationFixture();
  const approved = { ...pageReference(fixture.final), revision: fixture.final.revision };
  const { finalCapture, language } = reviewRendererTrace(fixture, EXPECTED_FRAGMENT, approved);
  const rendered = renderFixturePage(fixture.final);
  assert.equal(finalCapture.scope, "fictional-final-renderer");
  assert.equal(finalCapture.approvalBinding, "exact-fixture-reference");
  assert.equal(finalCapture.coverage, "additional-declaration-values");
  assert.deepEqual(finalCapture.page, { stage: "final", ...approved });
  assert.equal(finalCapture.rendered, rendered);
  assert.equal(finalCapture.renderedSha256, createHash("sha256").update(rendered, "utf8").digest("hex"));
  assert.deepEqual(finalCapture.displayValues, [
    { valueKey: "source.label", shownText: "Journal [atelier] & « résumé » (équipe)", chosenLanguage: "fr" },
    { valueKey: "field.label", shownText: "Date d’entrée", chosenLanguage: "fr" },
  ]);
  assert.deepEqual(finalCapture.actualEvidence, {
    servedFinalPage: null, approvedReviewArtifact: null, retainedConsentReadback: null, independentHumanReading: null,
  });
  assert.deepEqual(language.earlierDisclosedFields, ["date", "notes"]);
  assert.deepEqual(language.finalDisclosedFields, ["date"]);
  assert.deepEqual(language.earlierClaims, ["Nous préparerons un résumé (date et notes)."]);
  assert.deepEqual(language.finalClaims, ["Nous préparerons un résumé limité à la date."]);
  assert.match(language.optionalRendered, /Facultatif : non inclus/u);
  assert.deepEqual(language.omittedOptionalFields, ["tags"]);
});

test("each declaration display value independently invalidates the captured final binding, even at the same revision", () => {
  const fixture = buildPresentationFixture();
  const approved = { ...pageReference(fixture.final), revision: fixture.final.revision };
  const original = reviewRendererTrace(fixture, EXPECTED_FRAGMENT, approved);
  const alternatives = [
    ["source.label", "Inventaire < 3 & (atelier)"],
    ["field.label", "Date locale [atelier] & repère"],
  ] as const;
  for (const [key, shownText] of alternatives) {
    const final = {
      ...fixture.final,
      sections: fixture.final.sections.map((section) => ({
        ...section,
        rows: section.rows.map((row) => row.id === key ? { ...row, text: shownText } : row),
      })),
    };
    const fragment = key === "source.label"
      ? "<p><strong>Libellé de source</strong> Inventaire &lt; 3 &amp; (atelier)</p>"
      : EXPECTED_FRAGMENT;
    const result = reviewRendererTrace({ ...fixture, final }, fragment, approved);
    assert.equal(result.literal.count, 1);
    assert.equal(result.finalCapture.approvalBinding, "fixture-reference-mismatch");
    assert.equal(result.finalCapture.page.revision, approved.revision);
    assert.notEqual(result.finalCapture.page.sha256, approved.sha256);
    assert.notEqual(result.finalCapture.renderedSha256, original.finalCapture.renderedSha256);
    assert.deepEqual(result.finalCapture.displayValues, original.finalCapture.displayValues.map(
      (value) => value.valueKey === key ? { ...value, shownText } : value,
    ));
    assert.deepEqual(result.pages.earlier, original.pages.earlier);
    assert.deepEqual(result.pages.optional, original.pages.optional);
    assert.equal(result.human.find(({ rule }) => rule === "AS-34c")?.status, "missing-page-binding");
  }
});

test("a source-name-only final page, wrong stage, changed language or unbound reference never becomes AS-34c evidence", () => {
  const fixture = buildPresentationFixture();
  const approved = { ...pageReference(fixture.final), revision: fixture.final.revision };
  const missing = reviewRendererTrace(fixture, EXPECTED_FRAGMENT);
  assert.equal(missing.finalCapture.approvalBinding, "missing-fixture-reference");
  const earlier = { ...pageReference(fixture.earlier), revision: fixture.earlier.revision };
  assert.equal(reviewRendererTrace(fixture, EXPECTED_FRAGMENT, earlier).finalCapture.approvalBinding, "fixture-reference-mismatch");
  assert.equal(reviewRendererTrace(fixture, EXPECTED_FRAGMENT, {
    ...approved, revision: "fixture-different-approval-r2",
  }).finalCapture.approvalBinding, "fixture-reference-mismatch");

  const nameOnly = {
    ...fixture.final,
    sections: fixture.final.sections.map((section) => section.id !== "declaration" ? section : ({
      ...section, rows: section.rows.filter((row) => row.id === "source.label"),
    })),
  };
  const narrow = reviewRendererTrace({ ...fixture, final: nameOnly }, EXPECTED_FRAGMENT, {
    ...pageReference(nameOnly), revision: nameOnly.revision,
  });
  assert.equal(narrow.finalCapture.approvalBinding, "exact-fixture-reference");
  assert.equal(narrow.finalCapture.coverage, "source-name-only");
  assert.equal(narrow.finalCapture.actualEvidence.independentHumanReading, null);
  assert.equal(narrow.finalCapture.actualEvidence.retainedConsentReadback, null);

  const relocalized = { ...fixture.final, declarationLanguage: "fr-CA" } as const;
  const different = reviewRendererTrace({ ...fixture, final: relocalized }, EXPECTED_FRAGMENT, approved);
  assert.equal(different.finalCapture.approvalBinding, "fixture-reference-mismatch");
  assert.deepEqual(different.finalCapture.displayValues.map(({ chosenLanguage }) => chosenLanguage), ["fr-CA", "fr-CA"]);
  assert.equal(different.finalCapture.actualEvidence.servedFinalPage, null);
});

test("the literal observation compares the exact fixture renderer output without making a language or human decision", () => {
  const fixture = buildPresentationFixture();
  const trace = reviewRendererTrace(fixture, EXPECTED_FRAGMENT);
  assert.deepEqual(trace.literal, {
    clause: "5.10-7",
    kind: "literal-fragment-count",
    page: trace.pages.final,
    expectedFragment: EXPECTED_FRAGMENT,
    count: 1,
  });
  assert.equal(trace.releaseBinding, null);
  assert.ok(trace.human.every(({ statement }) => statement === null));

  const mismatch = reviewRendererTrace(fixture, EXPECTED_FRAGMENT.replace("«", "["));
  assert.equal(mismatch.literal.count, 0);
  assert.deepEqual(mismatch.language, trace.language);
  assert.deepEqual(mismatch.human, trace.human);
  assert.equal(reviewRendererTrace(fixture, "").literal.count, 0);
});

test("visible language records the earlier choice, optional omission, and final display as partial observations", () => {
  const fixture = buildPresentationFixture();
  const { language, pages } = reviewRendererTrace(fixture, EXPECTED_FRAGMENT);
  assert.equal(language.clause, "7.2-14");
  assert.equal(language.kind, "partial-visible-language");
  assert.deepEqual(language.pages, [pages.earlier, pages.optional, pages.final]);
  assert.deepEqual([language.requestedLocale, language.chosenLanguage], ["fr-CA", "fr"]);
  assert.equal(language.earlierShownText, "Journal [atelier] : date et notes");
  assert.match(language.optionalRendered, /Facultatif : non inclus/u);
  assert.deepEqual(language.omittedOptionalFields, ["tags"]);
  assert.deepEqual(language.finalDisclosedFields, ["date"]);
  assert.ok(!Object.hasOwn(language, "outcome"));
});

test("the exact original human questions remain unanswered and are bound to page IDs, revisions, and digests", () => {
  const fixture = buildPresentationFixture();
  const trace = reviewRendererTrace(fixture, EXPECTED_FRAGMENT);
  for (const stage of ["earlier", "optional", "final"] as const) {
    const { id, sha256 } = pageReference(fixture[stage]);
    assert.deepEqual(trace.pages[stage], { stage, id, sha256, revision: fixture[stage].revision });
  }
  assert.deepEqual(trace.human.map(({ rule, pages }) => [rule, pages]), [
    ["6.R1069-1", [trace.pages.final]],
    ["AS-34c", [trace.pages.earlier, trace.pages.final]],
    ["AS-7a", [trace.pages.final]],
  ]);
  assert.deepEqual(trace.human.map(({ question }) => question), fixture.humanQuestions.map(({ question }) => question));
  assert.ok(trace.human.every(({ status, statement }) => status === "pending-human" && statement === null));
});

test("a stale earlier-page reference cannot be credited to an optional page or a new revision", () => {
  const fixture = buildPresentationFixture();
  const earlier = { ...fixture.earlier, revision: "fixture-earlier-r2" };
  const stale = reviewRendererTrace({ ...fixture, earlier }, EXPECTED_FRAGMENT);
  assert.deepEqual(stale.human.map(({ status }) => status), ["pending-human", "missing-page-binding", "pending-human"]);
  assert.deepEqual(stale.human[1]?.pages, []);

  const wrongStage = reviewRendererTrace({
    ...fixture,
    humanQuestions: fixture.humanQuestions.map((question) =>
      question.rule === "AS-34c" ? { ...question, pages: [pageReference(fixture.optional), pageReference(fixture.final)] } : question),
  }, EXPECTED_FRAGMENT);
  assert.equal(wrongStage.human[1]?.status, "missing-page-binding");
  assert.equal(wrongStage.human[1]?.statement, null);
});
