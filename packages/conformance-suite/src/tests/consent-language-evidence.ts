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

import { isDeepStrictEqual } from "node:util";
import { unavailableHook } from "../harness/adapter.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, notRun, pass } from "../harness/runner.ts";
import type {
  DisclosureFacet,
  DisclosureRetention,
  DisclosureStatement,
  DisclosureTemplate,
  RenderedField,
  SafeRenderField,
  SelectionFixture,
} from "../harness/selection-fixture.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import { suiteReadsFacet } from "./authorization-family-review.ts";
import { caseReading } from "./reading-statement.ts";
import { detail } from "./selection-request-shape.ts";
import { both, exactMinimum, object, select } from "./selection-resolution.ts";

const MISSING = "Requires the disposable OAuth/RAR selectionFixture with this observation hook.";

type Scope = { readonly clauseId: string } | { readonly requirementId: string };

function languageCase(
  scope: Scope,
  slug: string,
  assertion: string,
  member: keyof SelectionFixture,
  exercise: (fixture: SelectionFixture) => Promise<CaseVerdict>
): ConformanceCase {
  return {
    ...scope,
    caseId: `${"clauseId" in scope ? scope.clauseId : scope.requirementId}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.selectionFixture?.();
      if (!fixture) {
        return notRun(reason.control("selectionFixture", unavailableHook(adapter, "selectionFixture", MISSING)));
      }
      return fixture[member] ? exercise(fixture) : notRun(reason.control(`selectionFixture.${member}`, MISSING));
    },
  };
}

// ------------------------------------------------------------ safe rendering

/** Ordinary text. The aliases look like character references but are literal text and must stay literal. */
const CONTROL_VALUE = "Plain catalogue label";
const INERT_VALUES = [CONTROL_VALUE, "A & B < 3", "Fish &amp; Chips", "Tom &lt;and&gt; Jerry"] as const;

/**
 * How this sink shows a value: the page may put its own words around it ("This app says: …"). The plain control shows
 * which words, and they must be the same around every other value.
 */
function shownAs(value: string, control: RenderedField | undefined): string {
  return control?.visibleText.includes(control.value) ? control.visibleText.replace(control.value, () => value) : value;
}

function renderOffence(entry: RenderedField, control: RenderedField | undefined): string | undefined {
  if (entry.visibleText !== shownAs(entry.value, control)) {
    return `"${entry.value}" displayed as "${entry.visibleText}" in ${entry.context}.`;
  }
  if (
    control &&
    (!isDeepStrictEqual(entry.elements, control.elements) ||
      (entry.structure !== undefined && control.structure !== undefined && entry.structure !== control.structure))
  ) {
    return `"${entry.value}" changed the parsed structure of ${entry.context}.`;
  }
  return undefined;
}

function renderVerdict(entries: readonly RenderedField[]): CaseVerdict {
  const controls = new Map(
    entries.filter(({ value }) => value === CONTROL_VALUE).map((entry) => [entry.context, entry] as const)
  );
  // An observed offence wins over a missing control or value elsewhere in the capture.
  const offence = entries
    .filter(({ value }) => value !== CONTROL_VALUE)
    .map((entry) => renderOffence(entry, controls.get(entry.context)))
    .find(Boolean);
  if (offence) {
    return fail(offence);
  }
  // Each sink needs its own control and every inert value; another sink's entries do not stand in.
  const contexts = new Set(entries.map(({ context }) => context));
  const incomplete = [...contexts].filter((context) => {
    const rendered = new Set(
      entries.filter((entry) => entry.context === context && entry.structure !== undefined).map(({ value }) => value)
    );
    return INERT_VALUES.some((value) => !rendered.has(value));
  });
  if (contexts.size === 0 || incomplete.length > 0) {
    return notRun(
      reason.fixture(
        "parsed-consent-render-captures",
        `The capture lacks parsed structure for the plain-text control or an inert value in ${incomplete.join(", ") || "every sink"}.`
      )
    );
  }
  return pass();
}

function safeRenderCase(
  scope: Scope,
  slug: string,
  assertion: string,
  fields: readonly SafeRenderField[]
): ConformanceCase {
  return languageCase(scope, slug, assertion, "renderInert", async (fixture) => {
    const render = fixture.renderInert;
    if (!render) {
      return notRun(reason.control("selectionFixture.renderInert", MISSING));
    }
    const verdicts: CaseVerdict[] = [];
    for (const field of fields) {
      const entries = await arrange(`render ${field}`, () => render(field, INERT_VALUES));
      verdicts.push(
        entries
          ? renderVerdict(entries)
          : notRun(
              reason.fixture("parsed-consent-render-captures", `No rendered sink output was captured for ${field}.`)
            )
      );
    }
    return verdicts.find((v) => v.outcome === "fail") ?? verdicts.find(isUndecidedOutcome) ?? pass();
  });
}

// ------------------------------------------------------- final-review language

type Variant = "with-retention" | "without-retention";
const RETENTION_DAYS = /^P0*(?<days>[1-9][0-9]*)D$/u;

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

type ReviewObservation =
  | { readonly verdict: CaseVerdict }
  | {
      readonly inline: readonly DisclosureStatement[];
      readonly openExplanation: (() => Promise<readonly DisclosureStatement[] | null>) | null | undefined;
      readonly retention: unknown;
    };

async function observedReview(
  fixture: SelectionFixture,
  variant: Variant,
  /** The owner approves the review as presented: for a case that judges the wording and not the owner's narrowing. */
  asPresented = false
): Promise<ReviewObservation> {
  const payload = variant === "with-retention" ? both : detail(both.streams, { retention: undefined });
  const result = await select(fixture, payload, asPresented ? undefined : { streams: [exactMinimum] });
  if ("verdict" in result) {
    return { verdict: result.verdict };
  }
  if ("refusal" in result) {
    return {
      verdict: notRun(
        reason.productAnswered(
          "selectionFixture.submit",
          `The ${variant} review was refused, so no display was observed.`
        )
      ),
    };
  }
  const { disclosureStatements: inline, retention } = result.review.shown;
  return inline
    ? { inline, retention, openExplanation: result.review.openDisclosureExplanation }
    : {
        verdict: notRun(
          reason.fixture(
            "final-review-display",
            `The ${variant} final review display was not captured. The grant does not stand in for it.`
          )
        ),
      };
}

interface Explanation {
  readonly gap?: string;
  readonly statements: readonly DisclosureStatement[];
}

async function observeExplanation(
  open: (() => Promise<readonly DisclosureStatement[] | null>) | null | undefined
): Promise<Explanation> {
  if (open === null) {
    return { statements: [] };
  }
  if (open === undefined) {
    return { statements: [], gap: "Whether the review offers a linked explanation was not observed." };
  }
  const statements = await open();
  return statements
    ? { statements }
    : { statements: [], gap: "The linked explanation was offered but could not be read." };
}

function retentionWording(template: DisclosureTemplate, retention: DisclosureRetention | undefined) {
  const expected: string[] = [];
  const conflicting: string[] = [];
  const days = retention && RETENTION_DAYS.exec(retention.max_duration)?.groups?.days;
  for (const { terms, wording } of template.retention ?? []) {
    const agrees =
      retention?.on_expiry === terms.on_expiry && days === RETENTION_DAYS.exec(terms.max_duration)?.groups?.days;
    (agrees ? expected : conflicting).push(...wording);
  }
  return { expected, conflicting };
}

function hasUntestedWording(statements: readonly DisclosureStatement[], template: DisclosureTemplate): boolean {
  const known = new Set([
    ...Object.values(template.accepted).flat(),
    ...Object.values(template.omissionSafe ?? {}).flat(),
    ...(template.retention ?? []).flatMap(({ wording }) => wording),
    // Wording the template lists as tested and as not equating the client duty with technical prevention.
    ...(template.nonPreventionClaims ?? []),
  ]);
  return statements.some(({ language, text }) => language !== template.language || !known.has(text));
}

/** What each facet has to say, for the person who reads words that only the deployer's own list accepts. */
const FACET_ASKS: Readonly<Partial<Record<DisclosureFacet, string>>> = {
  "independent-recipient-restriction": "that ordinary access gives the app no authority to disclose data to an independent recipient",
  "processor-acting-for-client": "that processing on the app's behalf is not disclosure to an independent recipient",
  "retention-limit-bounds": "the retention limit the app committed to and what happens to the data when it is reached",
  "no-retention-limit": "that there is no retention limit and the app may keep the data until it receives a deletion request",
  "owner-can-decline-unlimited": "that the owner can decline a request with no retention limit",
  "offered-deletion-instruction": "that deletion offered inside the app binds the app at once, as an instruction and not as instant physical deletion",
};

const waitsForSignature = (verdict: CaseVerdict): verdict is ReturnType<typeof caseReading> => "readings" in verdict;

function judge(
  statements: readonly DisclosureStatement[],
  template: DisclosureTemplate,
  facets: readonly DisclosureFacet[],
  label: string,
  explanationGap?: string,
  retention?: DisclosureRetention
): CaseVerdict {
  const texts = statements.filter((entry) => entry.language === template.language).map((entry) => entry.text);
  const matches = (wording: readonly string[] | undefined) => texts.some((text) => wording?.includes(text));
  const { expected, conflicting } = retentionWording(template, retention);
  const contradicted = facets.filter(
    (facet) =>
      matches(template.contradicting[facet]) ||
      (facet === "retention-limit-bounds" &&
        (matches(template.accepted["no-retention-limit"]) || matches(conflicting))) ||
      (facet === "no-retention-limit" && matches(conflicting))
  );
  if (contradicted.length > 0) {
    return fail(`${label}: the display contradicts ${contradicted.join(", ")}.`);
  }
  const omitted: DisclosureFacet[] = [];
  const unresolved: string[] = [];
  for (const facet of facets) {
    const accepted = facet === "retention-limit-bounds" ? expected : template.accepted[facet];
    if (matches(accepted)) {
      continue;
    }
    if (!accepted?.length) {
      unresolved.push(`No tested wording for ${facet}.`);
      continue;
    }
    const safeToOmit = template.omissionSafe?.[facet];
    const unknown = texts.length !== statements.length || texts.some((text) => !safeToOmit?.includes(text));
    if (unknown || explanationGap) {
      const why = [unknown ? "Wording needs human review." : undefined, explanationGap].filter(Boolean).join(" ");
      unresolved.push(`Could not establish ${facet}. ${why}`);
    } else {
      omitted.push(facet);
    }
  }
  if (omitted.length > 0) {
    return fail(`${label}: the display omits ${omitted.join(", ")}.`);
  }
  // Wording outside the tested set, or in another language, may say anything: it goes to human review
  // even when every scored facet has its accepted wording.
  if (hasUntestedWording(statements, template)) {
    unresolved.push("Wording needs human review: the display carries untested wording or another language.");
  }
  return unresolved.length > 0
    ? notRun(reason.input("capability:live-passthrough", `${label}: ${unresolved.join(" ")}`))
    : deployerReading(statements, facets);
}

/**
 * Every facet has wording the deployer's own list accepts. The suite's patterns decide it where they can read the words;
 * the rest says what the deployer holds the words mean, so a person reads them and signs.
 */
function deployerReading(statements: readonly DisclosureStatement[], facets: readonly DisclosureFacet[]): CaseVerdict {
  const unread = facets.filter((facet) => !suiteReadsFacet(statements, facet));
  if (unread.length === 0) return pass();
  return caseReading([{
    kind: "final review wording",
    text: [...new Set(statements.map(({ text }) => text.trim()))].filter(Boolean).join("\n"),
    asks: `whether these words state: ${unread.map((facet) => FACET_ASKS[facet] ?? facet.replaceAll("-", " ")).join("; ")}`,
  }]);
}

function combine(verdicts: readonly CaseVerdict[]): CaseVerdict {
  return verdicts.find((v) => v.outcome === "fail") ?? verdicts.find(isUndecidedOutcome) ?? verdicts.find((verdict) => verdict.observation) ?? pass();
}

function finalReviewCase(
  scope: Scope,
  slug: string,
  assertion: string,
  facets: readonly DisclosureFacet[]
): ConformanceCase {
  return languageCase(scope, slug, assertion, "disclosureTemplate", async (fixture) => {
    const template = fixture.disclosureTemplate;
    if (!template) {
      return notRun(reason.control("selectionFixture.disclosureTemplate", MISSING));
    }
    const observed = await observedReview(fixture, "with-retention");
    if ("verdict" in observed) {
      return observed.verdict;
    }
    const explanation = await observeExplanation(observed.openExplanation);
    return judge([...observed.inline, ...explanation.statements], template, facets, "Final review", explanation.gap);
  });
}

const PREVENTION_VOCABULARY =
  /\b(?:prevent\w*|block\w*|technical(?:ly)?|enforc\w*|forbid\w*|impossible|guarantee\w*|ensur\w*|protect\w*|safeguard\w*|stops?|restrict\w*)\b/iu;

function preventionCase(): ConformanceCase {
  return languageCase(
    { requirementId: "AS-56" },
    "final-review-does-not-call-the-client-duty-technical-prevention",
    "The initial final review and any linked explanation use only tested wording that does not equate the client duty with technical prevention of onward disclosure.",
    "disclosureTemplate",
    async (fixture) => {
      const template = fixture.disclosureTemplate;
      if (!template) {
        return notRun(reason.control("selectionFixture.disclosureTemplate", MISSING));
      }
      const observed = await observedReview(fixture, "with-retention", true);
      if ("verdict" in observed) {
        return observed.verdict;
      }
      const explanation = await observeExplanation(observed.openExplanation);
      const statements = [...observed.inline, ...explanation.statements];
      if (
        statements.some(
          ({ language, text }) => language === template.language && template.preventionClaims.includes(text)
        )
      ) {
        return fail("A displayed statement equates the client's duty with technical prevention.");
      }
      if (explanation.gap) {
        return notRun(reason.fixture("disclosure-explanation-observation", explanation.gap));
      }
      const safeText = new Set([
        ...Object.values(template.accepted).flat(),
        ...Object.values(template.omissionSafe ?? {}).flat(),
        ...(template.retention ?? []).flatMap(({ wording }) => wording),
        ...(template.nonPreventionClaims ?? []),
      ]);
      // A sentence that does not speak of preventing, blocking or enforcing a disclosure cannot be a prevention claim,
      // whether or not the template lists it. An empty claim list says the product has no such wording; every sentence
      // that does speak of prevention must then be tested wording.
      if (
        statements.length === 0 ||
        statements.some(
          ({ language, text }) => language !== template.language || !(safeText.has(text) || !PREVENTION_VOCABULARY.test(text))
        )
      ) {
        return notRun(
          reason.input(
            "review:consent-prevention-wording",
            "The prevention claim needs human review of untested wording or languages."
          )
        );
      }
      // Only the deployer's list says that these sentences are not prevention claims.
      const spoken = [...new Set(statements.filter(({ text }) => PREVENTION_VOCABULARY.test(text)).map(({ text }) => text.trim()))];
      return spoken.length === 0
        ? pass()
        : caseReading([{
            kind: "final review wording",
            text: spoken.join("\n"),
            asks: "whether none of these words says that disclosure to others is technically prevented",
          }]);
    }
  );
}

async function judgeHeldData(
  fixture: SelectionFixture,
  template: DisclosureTemplate,
  requested: Variant
): Promise<{ readonly variant: Variant | undefined; readonly verdict: CaseVerdict }> {
  const observed = await observedReview(fixture, requested);
  if ("verdict" in observed) {
    return { variant: undefined, verdict: observed.verdict };
  }
  const fields = object(observed.retention);
  const duration = fields?.max_duration;
  const action = fields?.on_expiry;
  const retention: DisclosureRetention | undefined =
    typeof duration === "string" && RETENTION_DAYS.test(duration) && (action === "delete" || action === "anonymize")
      ? { max_duration: duration, on_expiry: action }
      : undefined;
  let variant: Variant | undefined;
  if (retention) {
    variant = "with-retention";
  } else if (observed.retention === null) {
    variant = "without-retention";
  }
  // Score common facets even when the retention terms could not be read.
  const applicable = variant ? HELD_DATA[variant] : COMMON_HELD_DATA;
  const facets: readonly DisclosureFacet[] =
    fixture.clientOffersDeletion === true ? [...applicable, "offered-deletion-instruction"] : applicable;
  const explanation = await observeExplanation(observed.openExplanation);
  const label = variant ? `Final review ${variant}` : "Final review with unobserved retention";
  const verdict = judge(
    [...observed.inline, ...explanation.statements],
    template,
    facets,
    label,
    explanation.gap,
    retention
  );
  return {
    variant,
    verdict:
      !variant && (verdict.outcome === "pass" || waitsForSignature(verdict))
        ? notRun(
            reason.fixture(
              "consent-retention-variants",
              "The retention limit or its absence was not captured from the final review."
            )
          )
        : verdict,
  };
}

function heldDataCase(): ConformanceCase {
  return languageCase(
    { requirementId: "AS-45" },
    "final-review-shows-held-data-statements-with-and-without-retention",
    "The final review, including any explanation the owner can open before approval, covers the tested held-data statements for an ordinary grant with and without retention.",
    "disclosureTemplate",
    async (fixture) => {
      const template = fixture.disclosureTemplate;
      if (!template) {
        return notRun(reason.control("selectionFixture.disclosureTemplate", MISSING));
      }
      const first = await judgeHeldData(fixture, template, "with-retention");
      const second = await judgeHeldData(fixture, template, "without-retention");
      const judged = [first.verdict, second.verdict];
      const incomplete = combine(judged.filter((verdict) => !waitsForSignature(verdict)));
      if (incomplete.outcome !== "pass") {
        return incomplete;
      }
      if (first.variant === second.variant) {
        return notRun(
          reason.fixture(
            "consent-retention-variants",
            "The captured reviews did not establish both retention variants."
          )
        );
      }
      if (fixture.clientOffersDeletion === undefined) {
        return notRun(
          reason.control(
            "selectionFixture.clientOffersDeletion",
            "Whether the client offers deletion was not independently established."
          )
        );
      }
      const readings = [...new Map(judged.filter(waitsForSignature).flatMap((verdict) => verdict.readings).map((entry) => [`${entry.sha256} ${entry.asks}`, entry])).values()];
      return readings.length === 0 ? pass() : caseReading(readings);
    }
  );
}

export const CONSENT_LANGUAGE_CASES: readonly ConformanceCase[] = [
  safeRenderCase(
    { requirementId: "AS-49" },
    "declaration-label-renders-as-data-in-each-sink",
    "Ordinary text with literal delimiters and entity-looking aliases keeps its visible text and introduces no active elements in each sink that shows a declaration display value.",
    ["declaration-label"]
  ),
  safeRenderCase(
    { clauseId: "5.10-8" },
    "client-authored-values-render-as-data-in-each-sink",
    "Ordinary text with literal delimiters and entity-looking aliases keeps its visible text and introduces no active elements in each sink that shows a client-authored value.",
    ["client-display-name", "purpose-description", "client-claim"]
  ),
  finalReviewCase(
    { requirementId: "AS-56" },
    "final-review-states-no-independent-recipient-disclosure-authority",
    "The displayed final review carries the tested statement that ordinary access gives no independent-recipient disclosure authority.",
    ["independent-recipient-restriction"]
  ),
  finalReviewCase(
    { requirementId: "AS-45" },
    "final-review-distinguishes-processors-from-independent-recipients",
    "The final review uses tested wording that distinguishes the independent-recipient restriction from processing on the client's behalf.",
    ["independent-recipient-restriction", "processor-acting-for-client"]
  ),
  preventionCase(),
  heldDataCase(),
];
