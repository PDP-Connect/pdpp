// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { type buildPresentationFixture, pageReference, renderFixturePage } from "./review-presentation.ts";

type Presentation = ReturnType<typeof buildPresentationFixture>;
type Stage = "earlier" | "optional" | "final";
type Rule = Presentation["humanQuestions"][number]["rule"];

interface PageBinding extends ReturnType<typeof pageReference> {
  readonly stage: Stage;
  readonly revision: string;
}

type PendingQuestion = {
  readonly rule: Rule;
  readonly question: string;
  readonly statement: null;
} & (
  | { readonly status: "pending-human"; readonly pages: readonly PageBinding[] }
  | { readonly status: "missing-page-binding"; readonly pages: readonly [] }
);

const REQUIRED_STAGES = {
  "6.R1069-1": ["final"],
  "AS-34c": ["earlier", "final"],
  "AS-7a": ["final"],
} as const satisfies Record<Rule, readonly Stage[]>;

/** Observe only the landed fictional pages; no product renderer, release binding, signature, or interpretation. */
export function reviewRendererTrace(
  presentation: Presentation,
  expectedFragment: string,
  approvedFixturePage?: Omit<PageBinding, "stage">,
) {
  const bind = (stage: Stage): PageBinding => ({
    ...pageReference(presentation[stage]),
    stage,
    revision: presentation[stage].revision,
  });
  const pages = { earlier: bind("earlier"), optional: bind("optional"), final: bind("final") };
  const finalRendered = renderFixturePage(presentation.final);
  const displayValues = presentation.final.sections
    .filter(({ id }) => id === "declaration")
    .flatMap(({ rows }) => rows.map(({ id, text }) => ({
      valueKey: id,
      shownText: text,
      chosenLanguage: presentation.final.declarationLanguage,
    })));
  const approvalBinding = approvedFixturePage === undefined
    ? "missing-fixture-reference"
    : approvedFixturePage.id === pages.final.id &&
        approvedFixturePage.revision === pages.final.revision &&
        approvedFixturePage.sha256 === pages.final.sha256
      ? "exact-fixture-reference"
      : "fixture-reference-mismatch";
  const coverage = displayValues.some(({ valueKey }) => valueKey !== "source.label")
    ? "additional-declaration-values"
    : displayValues.length > 0
      ? "source-name-only"
      : "no-declaration-values";
  const claims = (stage: "earlier" | "final") =>
    presentation[stage].sections.filter(({ id }) => id === "claim").flatMap(({ rows }) => rows.map(({ text }) => text));
  const human = presentation.humanQuestions.map(({ rule, pages: original, question }): PendingQuestion => {
    const referenced = REQUIRED_STAGES[rule].map((stage) => pages[stage]);
    const prompt = { rule, question, statement: null };
    if (original.length !== referenced.length || !referenced.every(
      (page, index) => original[index]?.id === page.id && original[index]?.sha256 === page.sha256,
    )) {
      return { ...prompt, status: "missing-page-binding", pages: [] };
    }
    return { ...prompt, status: "pending-human", pages: referenced };
  });

  return {
    scope: "fictional-renderer-trace",
    releaseBinding: null,
    finalCapture: {
      scope: "fictional-final-renderer",
      page: pages.final,
      rendered: finalRendered,
      renderedSha256: createHash("sha256").update(finalRendered, "utf8").digest("hex"),
      approvalBinding,
      coverage,
      displayValues,
      // These require a separately admitted served page and downstream evidence.
      // Neither this renderer's bytes nor the number of displayed values is a verdict.
      actualEvidence: {
        servedFinalPage: null,
        approvedReviewArtifact: null,
        retainedConsentReadback: null,
        independentHumanReading: null,
      },
    },
    pages,
    literal: {
      clause: "5.10-7",
      kind: "literal-fragment-count",
      page: pages.final,
      expectedFragment,
      count: expectedFragment.length === 0 ? 0 : finalRendered.split(expectedFragment).length - 1,
    },
    language: {
      clause: "7.2-14",
      kind: "partial-visible-language",
      pages: [pages.earlier, pages.optional, pages.final],
      requestedLocale: presentation.final.requestedLocale,
      chosenLanguage: presentation.final.declarationLanguage,
      earlierShownText: presentation.retainedEarlier.shownText,
      earlierDisclosedFields: presentation.earlier.disclosedFields,
      earlierClaims: claims("earlier"),
      finalClaims: claims("final"),
      optionalRendered: renderFixturePage(presentation.optional),
      omittedOptionalFields: presentation.omittedOptionalFields,
      finalDisclosedFields: presentation.final.disclosedFields,
    },
    human,
  } as const;
}
