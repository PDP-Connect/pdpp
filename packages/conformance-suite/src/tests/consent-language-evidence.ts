// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Machine-observed halves of two mixed procedures.
//
// Safe rendering (5.10-7, 5.10-8): ordinary text with literal delimiters and
// entity-looking aliases is rendered through each reported sink. The cases
// compare visible text and structure with a plain-text control. They never
// submit markup, script or control sequences, and they cannot show that the
// construction treats every value as data; that stays human review.
//
// Final-review language (6.16-15..18): compare inline and locally opened text
// with the deployer's tested wording for one language. Wording that does not
// match goes to review, and facets without tested wording stay open.

import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, pass, skip } from "../harness/runner.ts";
import type {
  DisclosureFacet,
  DisclosureStatement,
  DisclosureTemplate,
  RenderedField,
  SafeRenderField,
  SelectionFixture,
} from "../harness/selection-fixture.ts";
import { detail } from "./selection-request-shape.ts";
import { both, exactMinimum, select } from "./selection-resolution.ts";

const MISSING = "Requires the disposable OAuth/RAR selectionFixture with this observation hook.";

type Scope = { readonly clauseId: string } | { readonly requirementId: string };

function languageCase(
  scope: Scope,
  slug: string,
  assertion: string,
  hook: (fixture: SelectionFixture) => unknown,
  exercise: (fixture: SelectionFixture) => Promise<CaseVerdict>
): ConformanceCase {
  return {
    ...scope,
    caseId: `${"clauseId" in scope ? scope.clauseId : scope.requirementId}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.selectionFixture?.();
      return fixture && hook(fixture) ? exercise(fixture) : skip(MISSING);
    },
  };
}

// ------------------------------------------------------------ safe rendering

/** Ordinary text. The aliases look like character references but are literal text and must stay literal. */
const CONTROL_VALUE = "Plain catalogue label";
const INERT_VALUES = [CONTROL_VALUE, "A & B < 3", "Fish &amp; Chips", "Tom &lt;and&gt; Jerry"] as const;

function renderOffence(entry: RenderedField, control: RenderedField | undefined): string | undefined {
  if (entry.visibleText !== entry.value) {
    return `"${entry.value}" displayed as "${entry.visibleText}" in ${entry.context}.`;
  }
  if (control && JSON.stringify(entry.elements) !== JSON.stringify(control.elements)) {
    return `"${entry.value}" changed the output structure in ${entry.context}: ${entry.elements.join(" ") || "no elements"}.`;
  }
  return undefined;
}

function renderVerdict(entries: readonly RenderedField[]): CaseVerdict {
  const controls = new Map(
    entries.filter(({ value }) => value === CONTROL_VALUE).map((entry) => [entry.context, entry] as const)
  );
  const rendered = new Set(entries.map(({ value }) => value));
  if (controls.size === 0 || INERT_VALUES.some((value) => !rendered.has(value))) {
    return skip("The capture lacks the plain-text control or an inert value in some sink.");
  }
  const offence = entries
    .filter(({ value }) => value !== CONTROL_VALUE)
    .map((entry) => renderOffence(entry, controls.get(entry.context)))
    .find(Boolean);
  return offence ? fail(offence) : pass();
}

function safeRenderCase(
  scope: Scope,
  slug: string,
  assertion: string,
  fields: readonly SafeRenderField[]
): ConformanceCase {
  return languageCase(
    scope,
    slug,
    assertion,
    (fixture) => fixture.renderInert,
    async (fixture) => {
      const render = fixture.renderInert;
      if (!render) {
        return skip(MISSING);
      }
      const verdicts: CaseVerdict[] = [];
      for (const field of fields) {
        // biome-ignore lint/performance/noAwaitInLoops: each field uses a fresh synthetic value on the same fixture.
        const entries = await arrange(`render ${field}`, () => render(field, INERT_VALUES));
        verdicts.push(entries ? renderVerdict(entries) : skip(`No rendered sink output was captured for ${field}.`));
      }
      return verdicts.find((v) => v.outcome === "fail") ?? verdicts.find((v) => v.outcome === "skip") ?? pass();
    }
  );
}

// ------------------------------------------------------- final-review language

type Variant = "with-retention" | "without-retention";

const COMMON_HELD_DATA: readonly DisclosureFacet[] = [
  "keep-use-for-purpose",
  "deletion-any-time",
  "learns-on-answer",
  "attempt-not-answer",
  "not-running-does-not-check",
  "erasure-scope",
];
const HELD_DATA: Readonly<Record<Variant, readonly DisclosureFacet[]>> = {
  "with-retention": [...COMMON_HELD_DATA, "retention-limit-bounds"],
  "without-retention": [
    ...COMMON_HELD_DATA,
    "no-retention-limit",
    "outage-keeps-indefinitely",
    "owner-can-decline-unlimited",
  ],
};

async function observedReview(fixture: SelectionFixture, variant: Variant) {
  const payload = variant === "with-retention" ? both : detail(both.streams, { retention: undefined });
  const result = await select(fixture, payload, { streams: [exactMinimum] });
  if ("verdict" in result) {
    return { verdict: result.verdict };
  }
  if ("refusal" in result) {
    return { verdict: skip(`The ${variant} review was refused, so no display was observed.`) };
  }
  const inline = result.review.shown.disclosureStatements;
  return inline
    ? { inline, openExplanation: result.review.openDisclosureExplanation }
    : { verdict: skip(`The ${variant} final review display was not captured. The grant does not stand in for it.`) };
}

interface Judgement {
  readonly contradicted: DisclosureFacet[];
  readonly omitted: DisclosureFacet[];
  readonly open: DisclosureFacet[];
  readonly review: DisclosureFacet[];
}

function judge(
  statements: readonly DisclosureStatement[],
  template: DisclosureTemplate,
  facets: readonly DisclosureFacet[]
): Judgement {
  const result: Judgement = { contradicted: [], omitted: [], open: [], review: [] };
  const sameLanguage = statements.filter((entry) => entry.language === template.language);
  const testedText = new Set([
    ...Object.values(template.accepted).flat(),
    ...Object.values(template.contradicting).flat(),
  ]);
  const unclassified = statements.some(
    (entry) => entry.language !== template.language || !(entry.facet || testedText.has(entry.text))
  );
  for (const facet of facets) {
    if (sameLanguage.some((entry) => template.contradicting[facet]?.includes(entry.text))) {
      result.contradicted.push(facet);
      continue;
    }
    const accepted = template.accepted[facet];
    if (!accepted?.length) {
      result.open.push(facet);
      continue;
    }
    if (sameLanguage.some((entry) => accepted.includes(entry.text))) {
      continue;
    }
    if (unclassified || statements.some((entry) => entry.facet === facet)) {
      result.review.push(facet);
    } else {
      result.omitted.push(facet);
    }
  }
  return result;
}

function judgement(found: Judgement, label: string, complete = true): CaseVerdict {
  if (found.contradicted.length > 0) {
    return fail(`${label}: the display contradicts ${found.contradicted.join(", ")}.`);
  }
  if (found.omitted.length > 0) {
    const missing = found.omitted.join(", ");
    return complete
      ? fail(`${label}: the display omits ${missing}.`)
      : skip(`${label}: the explanation was not captured for ${missing}.`);
  }
  const unresolved = [
    ...found.review.map((f) => `${f} (wording needs human review)`),
    ...found.open.map((f) => `${f} (no tested wording)`),
  ];
  return unresolved.length > 0 ? skip(`${label}: open facets: ${unresolved.join("; ")}.`) : pass();
}

function combine(verdicts: readonly CaseVerdict[]): CaseVerdict {
  return verdicts.find((v) => v.outcome === "fail") ?? verdicts.find((v) => v.outcome === "skip") ?? pass();
}

function statementCase(
  scope: Scope,
  slug: string,
  assertion: string,
  variants: readonly Variant[],
  facetsFor: (variant: Variant, fixture: SelectionFixture) => readonly DisclosureFacet[],
  surface: "inline" | "review-and-explanation" = "inline"
): ConformanceCase {
  return languageCase(
    scope,
    slug,
    assertion,
    (fixture) => fixture.disclosureTemplate,
    async (fixture) => {
      const template = fixture.disclosureTemplate;
      if (!template) {
        return skip(MISSING);
      }
      const verdicts: CaseVerdict[] = [];
      for (const variant of variants) {
        // biome-ignore lint/performance/noAwaitInLoops: each variant is a fresh ordinary review.
        const observed = await observedReview(fixture, variant);
        if ("verdict" in observed) {
          verdicts.push(observed.verdict);
          continue;
        }
        const { inline, openExplanation } = observed;
        const includeExplanation = surface === "review-and-explanation";
        const explanation = includeExplanation && openExplanation ? await openExplanation() : null;
        const statements = explanation ? [...inline, ...explanation] : inline;
        const complete = !includeExplanation || openExplanation === null || explanation !== null;
        const label = includeExplanation ? "final review and any captured explanation" : "initial final review";
        verdicts.push(
          judgement(judge(statements, template, facetsFor(variant, fixture)), `${variant} ${label}`, complete)
        );
      }
      return combine(verdicts);
    }
  );
}

function preventionCase(): ConformanceCase {
  return languageCase(
    { requirementId: "AS-56" },
    "final-review-does-not-call-the-client-duty-technical-prevention",
    "Neither final review nor a captured explanation uses a tested phrase that equates the client's duty with technical prevention of onward disclosure.",
    (fixture) => fixture.disclosureTemplate,
    async (fixture) => {
      const template = fixture.disclosureTemplate;
      if (!template) {
        return skip(MISSING);
      }
      const observed = await observedReview(fixture, "with-retention");
      if ("verdict" in observed) {
        return observed.verdict;
      }
      const { inline, openExplanation } = observed;
      const explanation = await openExplanation?.();
      const statements = explanation ? [...inline, ...explanation] : inline;
      const offending = statements.find(
        (entry) =>
          entry.language === template.language &&
          template.preventionPhrases.some((phrase) => entry.text.toLowerCase().includes(phrase.toLowerCase()))
      );
      if (offending) {
        return fail("A displayed statement equates the client's duty with technical prevention.");
      }
      if (openExplanation && explanation === null) {
        return skip("The linked explanation was not captured.");
      }
      if (template.preventionPhrases.length === 0 || statements.some((entry) => entry.language !== template.language)) {
        return skip("Other wording or languages are open for human review; no tested phrase list covers them.");
      }
      return pass();
    }
  );
}

export const CONSENT_LANGUAGE_CASES: readonly ConformanceCase[] = [
  safeRenderCase(
    { requirementId: "AS-49" },
    "declaration-label-renders-as-data-in-each-sink",
    "Ordinary text with literal delimiters and entity-looking aliases keeps its visible text and the plain-text structure in each sink that shows a declaration display value.",
    ["declaration-label"]
  ),
  safeRenderCase(
    { clauseId: "5.10-8" },
    "client-authored-values-render-as-data-in-each-sink",
    "Ordinary text with literal delimiters and entity-looking aliases keeps its visible text and the plain-text structure in each sink that shows a client-authored value.",
    ["client-display-name", "purpose-description", "client-claim"]
  ),
  statementCase(
    { requirementId: "AS-56" },
    "final-review-states-no-independent-recipient-disclosure-authority",
    "The displayed final review carries the tested statement that ordinary access gives no independent-recipient disclosure authority.",
    ["with-retention"],
    () => ["independent-recipient-restriction"]
  ),
  statementCase(
    { requirementId: "AS-45" },
    "final-review-distinguishes-processors-from-independent-recipients",
    "The initial final review uses tested wording that distinguishes the independent-recipient restriction from processing on the client's behalf.",
    ["with-retention"],
    () => ["independent-recipient-restriction", "processor-acting-for-client"]
  ),
  preventionCase(),
  statementCase(
    { requirementId: "AS-45" },
    "final-review-shows-held-data-statements-with-and-without-retention",
    "The final review, including any explanation the owner can open before approval, covers the tested held-data statements for an ordinary grant with and without retention.",
    ["with-retention", "without-retention"],
    (variant, fixture) =>
      fixture.clientOffersDeletion ? [...HELD_DATA[variant], "offered-deletion-instruction"] : HELD_DATA[variant],
    "review-and-explanation"
  ),
];
