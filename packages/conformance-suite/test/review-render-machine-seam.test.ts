// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPresentationFixture, pageReference } from "./fixtures/review-presentation.ts";
import { reviewRendererTrace } from "./fixtures/review-render-machine-seam.ts";

const EXPECTED_FRAGMENT = "<p><strong>Libellé de source</strong> Journal [atelier] &amp; « résumé » (équipe)</p>";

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
