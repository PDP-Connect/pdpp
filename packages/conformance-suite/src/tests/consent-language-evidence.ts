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
// Final-review language (6.16-15..18): the displayed statements are compared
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
  "offered-deletion-instruction",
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

async function observedStatements(fixture: SelectionFixture, variant: Variant) {
  const payload = variant === "with-retention" ? both : detail(both.streams, { retention: undefined });
  const result = await select(fixture, payload, { streams: [exactMinimum] });
  if ("verdict" in result) {
    return { verdict: result.verdict };
  }
  if ("refusal" in result) {
    return { verdict: skip(`The ${variant} review was refused, so no display was observed.`) };
  }
  const statements = result.review.shown.disclosureStatements;
  return statements
    ? { statements }
    : { verdict: skip(`The ${variant} final review display was not captured. The grant does not stand in for it.`) };
}

interface Judgement {
  readonly contradicted: DisclosureFacet[];
  readonly matchedAt: Map<DisclosureFacet, number>;
  readonly omitted: DisclosureFacet[];
  readonly open: DisclosureFacet[];
  readonly review: DisclosureFacet[];
}

function judge(
  statements: readonly DisclosureStatement[],
  template: DisclosureTemplate,
  facets: readonly DisclosureFacet[]
): Judgement {
  const result: Judgement = { contradicted: [], matchedAt: new Map(), omitted: [], open: [], review: [] };
  for (const facet of facets) {
    const accepted = template.accepted[facet];
    if (!accepted?.length) {
      result.open.push(facet);
      continue;
    }
    const sameLanguage = statements.filter((entry) => entry.language === template.language);
    if (sameLanguage.some((entry) => template.contradicting[facet]?.includes(entry.text))) {
      result.contradicted.push(facet);
      continue;
    }
    const at = statements.findIndex((entry) => entry.language === template.language && accepted.includes(entry.text));
    if (at >= 0) {
      result.matchedAt.set(facet, at);
    } else if (statements.some((entry) => entry.facet === facet)) {
      result.review.push(facet);
    } else if (statements.some((entry) => entry.language !== template.language)) {
      result.review.push(facet);
    } else {
      result.omitted.push(facet);
    }
  }
  return result;
}

function judgement(found: Judgement, label: string): CaseVerdict {
  if (found.contradicted.length > 0) {
    return fail(`${label}: the display contradicts ${found.contradicted.join(", ")}.`);
  }
  if (found.omitted.length > 0) {
    return fail(`${label}: the display omits ${found.omitted.join(", ")}.`);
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
  facetsFor: (variant: Variant) => readonly DisclosureFacet[],
  extra?: (found: Judgement, template: DisclosureTemplate) => CaseVerdict | undefined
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
        const observed = await observedStatements(fixture, variant);
        if ("verdict" in observed) {
          verdicts.push(observed.verdict);
          continue;
        }
        const found = judge(observed.statements, template, facetsFor(variant));
        verdicts.push(extra?.(found, template) ?? judgement(found, variant));
      }
      return combine(verdicts);
    }
  );
}

function distinct(found: Judgement): CaseVerdict | undefined {
  const [first, second] = [
    found.matchedAt.get("independent-recipient-restriction"),
    found.matchedAt.get("processor-acting-for-client"),
  ];
  return first !== undefined && first === second
    ? fail("One statement serves both the independent-recipient restriction and the processor facet.")
    : undefined;
}

function preventionCase(): ConformanceCase {
  return languageCase(
    { requirementId: "AS-56" },
    "final-review-does-not-call-the-client-duty-technical-prevention",
    "No displayed final-review statement uses a tested phrase that equates the client's duty with technical prevention of onward disclosure.",
    (fixture) => fixture.disclosureTemplate,
    async (fixture) => {
      const template = fixture.disclosureTemplate;
      if (!template) {
        return skip(MISSING);
      }
      const observed = await observedStatements(fixture, "with-retention");
      if ("verdict" in observed) {
        return observed.verdict;
      }
      const { statements } = observed;
      const offending = statements.find(
        (entry) =>
          entry.language === template.language &&
          template.preventionPhrases.some((phrase) => entry.text.toLowerCase().includes(phrase.toLowerCase()))
      );
      if (offending) {
        return fail("A displayed statement equates the client's duty with technical prevention.");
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
    "The displayed final review carries separate tested statements for the independent-recipient restriction and for parties acting for the client.",
    ["with-retention"],
    () => ["independent-recipient-restriction", "processor-acting-for-client"],
    distinct
  ),
  preventionCase(),
  statementCase(
    { requirementId: "AS-45" },
    "final-review-shows-held-data-statements-with-and-without-retention",
    "The displayed final review carries each tested held-data statement for a grant with and without retention.",
    ["with-retention", "without-retention"],
    (variant) => HELD_DATA[variant]
  ),
];
