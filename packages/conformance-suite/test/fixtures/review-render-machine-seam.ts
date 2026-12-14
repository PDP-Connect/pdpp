// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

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
export function reviewRendererTrace(presentation: Presentation, expectedFragment: string) {
  const bind = (stage: Stage): PageBinding => ({
    ...pageReference(presentation[stage]),
    stage,
    revision: presentation[stage].revision,
  });
  const pages = { earlier: bind("earlier"), optional: bind("optional"), final: bind("final") };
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
    pages,
    literal: {
      clause: "5.10-7",
      kind: "literal-fragment-count",
      page: pages.final,
      expectedFragment,
      count: expectedFragment.length === 0 ? 0 : renderFixturePage(presentation.final).split(expectedFragment).length - 1,
    },
    language: {
      clause: "7.2-14",
      kind: "partial-visible-language",
      pages: [pages.earlier, pages.optional, pages.final],
      requestedLocale: presentation.final.requestedLocale,
      chosenLanguage: presentation.final.declarationLanguage,
      earlierShownText: presentation.retainedEarlier.shownText,
      optionalRendered: renderFixturePage(presentation.optional),
      omittedOptionalFields: presentation.omittedOptionalFields,
      finalDisclosedFields: presentation.final.disclosedFields,
    },
    human,
  } as const;
}
