// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { SelectionOutcome } from "../harness/adapter.ts";
import { unavailableHook } from "../harness/adapter.ts";
import { capturedExchanges, isNonDecision } from "../harness/http.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import type {
  OwnerSelection,
  OwnerSelectionResult,
  SelectionDecision,
  SelectionFixture,
  SelectionInstanceBinding,
  SelectionReviewTerms,
  StreamChoices,
} from "../harness/selection-fixture.ts";
import {
  DECLARATION_SELECTION_FIXTURE as DECLARATION,
  SELECTION_FIXTURE as FIXTURE,
  selectionSubmissionOutcome,
} from "../harness/selection-fixture.ts";
import { failedChecks, shownJson, withUnmet } from "../harness/shown-value.ts";
import type { Evidence } from "../report/result.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import { compareConsentTimes } from "../source/consent-time.ts";
import {
  accepted,
  acceptedOutcome,
  DATA_ACCESS,
  DATE_RANGE,
  deniedOutcome as denied,
  detail,
  INSTANT_RANGE,
  MINIMUM_RANGE,
  mainStream,
  PURPOSE_CODE,
  PURPOSE_DESCRIPTION,
  RETENTION,
} from "./selection-request-shape.ts";

const optional = { name: FIXTURE.optional, fields: [FIXTURE.floor] };
const required = { ...mainStream, necessity: "required" };
const FIRST_COMPONENT_CHARACTER = /^\["(?<first>.)/u;

/** Rewrite the first character of the first array component as a \uXXXX escape the canonical form would not write. */
function escapeFirstComponentCharacter(canonical: string): string {
  const match = FIRST_COMPONENT_CHARACTER.exec(canonical);
  const first = match?.groups?.first;
  if (match === null || first === undefined) {
    return canonical;
  }
  return `["\\u${first.charCodeAt(0).toString(16).padStart(4, "0")}${canonical.slice(match[0].length)}`;
}

export const both = detail([required, optional]);
/** The owner's field narrowing alone: it keeps the request's own time window, so no date narrowing is set up. */
export const fieldMinimum = { name: FIXTURE.stream, fields: [FIXTURE.minimum] };
export const exactMinimum = { name: FIXTURE.stream, fields: [FIXTURE.minimum], timeRange: MINIMUM_RANGE };

export const INSTANT_MINIMUM_CEILING = {
  since: "2026-01-01T00:00:00Z",
  until: "2026-01-02T00:00:00Z",
};
const instantMinimum = {
  since: "2026-01-01T01:00:00.123456789+01:00",
  until: "2026-01-01T00:00:00.876543219Z",
};

// IERS Bulletin C 52 inserted 23:59:60 UTC on 2016-12-31.
export const LEAP_SECOND_RANGE = {
  since: "2017-01-01t00:59:60.125+01:00",
  until: "2017-01-01t00:00:00z",
};

export function selectionCase(
  requirementId: string,
  slug: string,
  assertion: string,
  exercise: (fixture: SelectionFixture) => Promise<CaseVerdict>
): ConformanceCase {
  return {
    requirementId,
    caseId: `${requirementId}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.selectionFixture?.();
      return fixture
        ? exercise(fixture)
        : notRun(
            reason.control(
              "selectionFixture",
              unavailableHook(adapter, "selectionFixture", "Requires the disposable OAuth/RAR selectionFixture.")
            )
          );
    },
  };
}

/**
 * The exchanges a selection case decided on, as shape-only evidence: the request the adapter made and
 * the status and body shape it got back, the same capture rule `request()` applies to HTTP responses.
 * An answer the adapter did not record a request for adds nothing, so a case resting on it stays bare.
 */
function decisive(...outcomes: readonly SelectionOutcome[]): readonly Evidence[] {
  // A redirect answer's Location is a header of the exchange; its value is redacted like any other header value.
  return capturedExchanges(
    ...outcomes.map((outcome) =>
      outcome.redirect ? { ...outcome, headers: [["location", outcome.redirect.location]] as const } : outcome
    )
  );
}

export async function select(
  fixture: SelectionFixture,
  payload: unknown,
  /** Omit to approve the staged review as presented, with no owner narrowing. */
  choice: OwnerSelection | undefined,
  options?: Parameters<SelectionFixture["submit"]>[1]
): Promise<
  | (OwnerSelectionResult & {
      readonly streamChoices: StreamChoices | undefined;
      /** The staged submission that opened this owner review. */
      readonly submitted: SelectionOutcome;
    })
  | { readonly verdict: CaseVerdict }
> {
  const staged = await fixture.submit([payload], options);
  if (!staged) {
    return { verdict: inconclusive("No target observation for the staged selection.") } as const;
  }
  // Authority an observed response already carries is judged first: a refusal that issued a grant or token is a
  // violation, however the owner review was or was not reached.
  const body = object(staged.outcome.body);
  if (body?.authorization_details !== undefined || body?.access_token !== undefined) {
    return { verdict: fail("The staged client result exposed a grant or token before owner choices.") } as const;
  }
  if (isNonDecision(staged.outcome.status)) {
    return {
      verdict: inconclusive(`The staged selection returned HTTP ${staged.outcome.status}, which is not a decision.`),
    } as const;
  }
  if (!staged.choose && staged.outcome.refusalReason === "local-policy") {
    return {
      verdict: notRun(
        reason.productAnswered(
          "selectionFixture.submit",
          "Local authorization policy prevented the requested owner review."
        )
      ),
    } as const;
  }
  if (
    !(
      staged.choose &&
      (accepted(staged.outcome) || (staged.outcome.status === 200 && staged.outcome.errorCode === undefined))
    )
  ) {
    if (staged.outcome.status >= 400 && staged.outcome.status < 500 && staged.outcome.errorCode) {
      return { verdict: fail("An independently valid selection did not reach owner review.") } as const;
    }
    return { verdict: inconclusive("The valid selection produced no decoded owner-review decision.") } as const;
  }
  const { streamChoices } = staged;
  const result = await staged.choose(choice);
  return result
    ? { ...result, streamChoices, submitted: selectionSubmissionOutcome(staged) }
    : {
        verdict: notRun(
          reason.input(
            "capability:owner-narrowing",
            "This owner choice was not exercised on the fixture's consent surface."
          )
        ),
      };
}

/**
 * Approve the staged review. When the owner page the target served refused to let the owner approve, neither a grant nor
 * a denial happened. A case whose Core line requires the AS to accept this request (`acceptRequired`) fails by that
 * observation, labelled for review; any other case stays inconclusive, since it needs a grant or a denial.
 */
export async function finish(observed: Awaited<ReturnType<typeof select>>, options?: { acceptRequired?: boolean }) {
  if ("verdict" in observed) {
    return observed;
  }
  if ("refusal" in observed) {
    return { decision: observed.refusal, review: undefined };
  }
  const decision = await observed.review.approve();
  const page = decision?.outcome.ownerPageRefusal;
  if (page) {
    return {
      verdict: options?.acceptRequired
        ? fail(
            `fail, under review: product page disables Approve for a Core-valid request. The owner page served at ${page.url} refused approval: ${page.reason}`
          )
        : inconclusive(
            `The owner page served at ${page.url} refused approval (${page.reason}); neither a grant nor a denial happened.`
          ),
    };
  }
  if (decision && [408, 429, 503].includes(decision.outcome.status)) {
    return {
      verdict: inconclusive(
        `The owner's approval was answered HTTP ${decision.outcome.status}, which is not a decision.`,
        decisive(decision.outcome)
      ),
    };
  }
  if (decision?.outcome.status === 409 && decision.outcome.errorCode === "stale_review") {
    // The approval carries the revision of the review just opened for it, so this answer decides neither a grant nor a denial.
    return {
      verdict: inconclusive(
        "The owner's approval of the review just opened for it was answered 409 stale_review.",
        decisive(decision.outcome)
      ),
    };
  }
  return decision
    ? { decision, review: observed.review }
    : { verdict: inconclusive("Approval returned no observed client result.") };
}

export function object(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

export function grantFrom(decision: SelectionDecision) {
  const body = object(decision.outcome.body);
  const details = body?.authorization_details;
  if (!(acceptedOutcome(decision.outcome) && Array.isArray(details)) || details.length !== 1) {
    return;
  }
  const entry = object(details[0]);
  return entry?.type === DATA_ACCESS ? object(entry.grant) : undefined;
}

function exactStrings(value: unknown, values: readonly string[]): boolean {
  return Array.isArray(value) && value.length === values.length && values.every((item) => value.includes(item));
}

function singleStream(value: unknown) {
  return Array.isArray(value) && value.length === 1 ? object(value[0]) : undefined;
}

function issuedFromFixtureDeclaration(grant: ReturnType<typeof grantFrom>): boolean {
  return (
    object(grant?.source)?.id === FIXTURE.source && object(grant?.source_declaration)?.version === FIXTURE.revision
  );
}

function exactTerms(terms: SelectionReviewTerms | undefined, clientId: string): boolean {
  return (
    terms?.clientId === clientId &&
    terms.purposeCode === PURPOSE_CODE &&
    terms.purposeDescription === PURPOSE_DESCRIPTION &&
    isDeepStrictEqual(terms.retention, RETENTION)
  );
}

function checkCapturedTerms(
  captures: readonly (readonly [surface: string, terms: SelectionReviewTerms | undefined])[],
  matches: (terms: SelectionReviewTerms) => boolean,
  expectation: string
): CaseVerdict | undefined {
  const changed = captures.find(([, terms]) => terms !== undefined && !matches(terms));
  if (changed) {
    return fail(`The ${changed[0]} omitted or changed ${expectation}.`);
  }
  const unread = captures.find(([, terms]) => terms === undefined);
  return unread
    ? notRun(reason.fixture("independent-selection-readback", `Requires an independent read of the ${unread[0]}.`))
    : undefined;
}

function exactRow(
  value: unknown,
  fixture: SelectionFixture,
  matchesInstanceIds = (ids: unknown) => exactStrings(ids, [fixture.instanceId]),
  time: { readonly since: string; readonly until: string } = MINIMUM_RANGE,
  fields: readonly string[] = [FIXTURE.floor, FIXTURE.minimum]
): boolean {
  const row = singleStream(value);
  return (
    row?.name === FIXTURE.stream &&
    exactStrings(row.fields, fields) &&
    exactStrings(row.required_fields, [FIXTURE.floor]) &&
    matchesInstanceIds(row.instance_ids) &&
    row.resources === undefined &&
    isDeepStrictEqual(row.time_constraint, {
      field: FIXTURE.timeField,
      type: "date",
      ...time,
    })
  );
}

function narrowedGrant(
  grant: ReturnType<typeof grantFrom>,
  fixture: SelectionFixture,
  matchesInstanceIds = (value: unknown) => exactStrings(value, [fixture.instanceId]),
  time: { readonly since: string; readonly until: string } = MINIMUM_RANGE,
  fields?: readonly string[]
): boolean {
  return (
    !!grant &&
    exactRow(grant.streams, fixture, matchesInstanceIds, time, fields) &&
    issuedFromFixtureDeclaration(grant) &&
    grant.purpose_code === PURPOSE_CODE &&
    (grant.purpose_description === undefined || grant.purpose_description === PURPOSE_DESCRIPTION) &&
    isDeepStrictEqual(grant.retention, RETENTION) &&
    grant.access_mode === "continuous" &&
    object(grant.client)?.client_id === fixture.clientId
  );
}

/** A handle with no eligible instance behind it: the fixture owner's handle with its last character changed. */
function ineligibleHandle(handle: string): string {
  return `${handle.slice(0, -1)}${handle.endsWith("a") ? "b" : "a"}`;
}

function soleInstanceHandle(value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length !== 1 || typeof value[0] !== "string" || !value[0].trim()) {
    return;
  }
  return value[0];
}

function observedOwnerInstance(
  grant: ReturnType<typeof grantFrom>,
  clientId: string,
  bindings: readonly SelectionInstanceBinding[] = []
): string | undefined {
  const handle = soleInstanceHandle(singleStream(grant?.streams)?.instance_ids);
  const grantId = grant?.grant_id;
  if (!handle || typeof grantId !== "string" || !grantId.trim() || !Array.isArray(bindings)) {
    return;
  }
  const matched = new Set<string>(
    bindings
      .filter(
        (row) =>
          row !== null &&
          typeof row === "object" &&
          (row.authority === "rs-enforcement" || row.authority === "target-binding") &&
          row.grantId === grantId &&
          row.clientId === clientId &&
          row.sourceId === FIXTURE.source &&
          row.stream === FIXTURE.stream &&
          row.clientHandle === handle &&
          typeof row.ownerInstanceId === "string" &&
          row.ownerInstanceId.trim().length > 0
      )
      .map(({ ownerInstanceId }) => ownerInstanceId)
  );
  // A competing mapping is inadmissible evidence, not a proven violation.
  return matched.size === 1 ? matched.values().next().value : undefined;
}

/** Judge the optional fallback from the captured client result plus an independent same-grant mapping. */
function optionalIneligibleGrantVerdict(
  fixture: SelectionFixture,
  decision: SelectionDecision,
  refusedRequired: SelectionOutcome
): CaseVerdict {
  const grant = grantFrom(decision);
  if (!narrowedGrant(grant, fixture, (value) => soleInstanceHandle(value) !== undefined)) {
    return fail("The optional result granted an ineligible stream or changed the approved disclosure.");
  }
  const observed = observedOwnerInstance(grant, fixture.clientId, decision.instanceBindings);
  if (observed === undefined) {
    return notRun(
      reason.input(
        "selectionFixture.instanceBindings",
        "An independent target or RS mapping from this grant's client handle to the selected owner instance."
      )
    );
  }
  return observed === fixture.instanceId
    ? pass(decisive(refusedRequired, decision.outcome))
    : fail("The optional fallback grant authorizes a different instance than the fixture owner's selected instance.");
}

async function narrowingControl(fixture: SelectionFixture) {
  return finish(await select(fixture, both, { streams: [exactMinimum] }));
}

/** The control for a case whose duty is not the owner's date narrowing: fields only, the request's own time window. */
async function setupControl(fixture: SelectionFixture) {
  return finish(await select(fixture, both, { streams: [fieldMinimum] }));
}

/** The grant a field-only narrowing issues: the stream's requested time window is unchanged. */
const setupGrant = (grant: ReturnType<typeof grantFrom>, fixture: SelectionFixture) =>
  narrowedGrant(grant, fixture, undefined, DATE_RANGE);
const setupRow = (value: unknown, fixture: SelectionFixture) => exactRow(value, fixture, undefined, DATE_RANGE);

/**
 * The plain review: the one required stream exactly as the client requested it, approved as presented with no owner
 * choice. Core 1250 lets an AS offer narrowing but never requires it, so a case whose duty is not narrowing runs here.
 */
const plainRequest = detail([required]);
const PLAIN_FIELDS = [FIXTURE.floor, FIXTURE.minimum, FIXTURE.removable] as const;
// The subject here is not which instance the owner selected, so the stream carries one client-facing instance handle.
const oneInstanceHandle = (value: unknown) => soleInstanceHandle(value) !== undefined;
const plainGrant = (grant: ReturnType<typeof grantFrom>, fixture: SelectionFixture) =>
  narrowedGrant(grant, fixture, oneInstanceHandle, DATE_RANGE, PLAIN_FIELDS);
/** The review row names the requested stream and fields; the floor is judged on the issued grant, which carries it. */
const reviewShowsPlainStream = (value: unknown) => {
  const row = singleStream(value);
  return row?.name === FIXTURE.stream && exactStrings(row.fields, PLAIN_FIELDS);
};

/**
 * The page's own in-minimum date narrowing answered as a malformed request. Core 1202 types a date field's bound as a
 * full-date and Core 1250 keeps a required stream whose explicit minimum remains satisfied, so a product that offers the
 * narrowing owes the grant.
 */
const refusedInMinimumNarrowing = (outcome: SelectionOutcome) => outcome.status === 400 && outcome.errorCode === "invalid_request";

function refusedWithoutGrant(decision: SelectionDecision): boolean {
  const body = object(decision.outcome.body);
  return (
    denied(decision.outcome, "access_denied") &&
    body?.authorization_details === undefined &&
    body?.access_token === undefined
  );
}

/**
 * A case whose subject is the owner's narrowing. Core 1250 only lets the AS offer it (MAY), so a product whose consent
 * surface does not carry the edit through, whether the page stops the edit or the approval answers it as stale or malformed,
 * has not shown a wrong grant or refusal: the case did not run, and says why.
 */
const NARROWING_SUBJECT = "owner-narrowing-is-the-subject";
const narrowingSubjectNotRun = (evidence?: readonly Evidence[]) =>
  notRun(
    reason.input(
      NARROWING_SUBJECT,
      "The owner's narrowing is the subject of this case, and Core 1250 only lets the AS offer it (MAY); the owner page did not carry the edit through to a decision."
    ),
    evidence
  );
const narrowingNotCarried = (outcome: SelectionOutcome) =>
  !acceptedOutcome(outcome) && (outcome.status === 409 || (outcome.status === 400 && outcome.errorCode === "invalid_request"));

function narrowingSubject(exercise: (fixture: SelectionFixture) => Promise<CaseVerdict>) {
  return async (fixture: SelectionFixture): Promise<CaseVerdict> => {
    const verdict = await exercise(fixture);
    const unrun =
      verdict.outcome === "inconclusive" ||
      (verdict.outcome === "not-run" && verdict.reason.code === "input:capability:owner-narrowing");
    return unrun ? narrowingSubjectNotRun("evidence" in verdict ? verdict.evidence : undefined) : verdict;
  };
}

function requiredRefusal(slug: string, assertion: string, choice: OwnerSelection, timeSubject = false) {
  const exercise = async (fixture: SelectionFixture): Promise<CaseVerdict> => {
    // Only the time-minimum case is about a date narrowing; the others set up with fields alone.
    const control = timeSubject ? await narrowingControl(fixture) : await setupControl(fixture);
    if ("verdict" in control) {
      return control.verdict;
    }
    if (timeSubject && refusedInMinimumNarrowing(control.decision.outcome)) {
      return fail(
        "The owner's narrowing of a required stream's time window to its explicit minimum was refused as a malformed request. Core 1250 keeps the stream when its minimum remains satisfied, and Core 1202 types a date field's bound as a full-date.",
        decisive(control.decision.outcome)
      );
    }
    if (!(timeSubject ? narrowedGrant(grantFrom(control.decision), fixture) : setupGrant(grantFrom(control.decision), fixture))) {
      return !timeSubject && narrowingNotCarried(control.decision.outcome)
        ? narrowingSubjectNotRun(decisive(control.decision.outcome))
        : fail("The matched authorization meeting the minimum did not issue the expected grant.");
    }
    const result = await finish(await select(fixture, both, choice));
    if ("verdict" in result) {
      return result.verdict;
    }
    if (!(timeSubject || refusedWithoutGrant(result.decision)) && narrowingNotCarried(result.decision.outcome)) {
      return narrowingSubjectNotRun(decisive(result.decision.outcome));
    }
    return refusedWithoutGrant(result.decision)
      ? pass(decisive(result.decision.outcome))
      : fail("The required-stream choice did not end in access_denied without a grant or token.");
  };
  return selectionCase("AS-53", slug, assertion, timeSubject ? exercise : narrowingSubject(exercise));
}

const CUSTOM_PURPOSE = "urn:fixture:purpose:catalogue";
const CUSTOM_DESCRIPTION = "List the titles I selected for my reading catalogue.";

const SINCE = "2026-04-01";
const PERIOD_END = "2026-05-01";
const PERIOD_CONTENT = "A matched statement can include entries outside the selected dates.";
const STRICT_PERIOD = "All statement entries are limited to the selected dates.";
const BOUNDED_PERIOD = `Includes statements posted at or after ${SINCE} and before ${PERIOD_END}.`;
const OPEN_FUTURE = `Includes records since ${SINCE}, inclusive, as new records arrive.`;
const CAN_LEAVE = "The client can see records leave this window when their dates change.";
const ROLLING_WINDOW = "The client sees a rolling window of the last 30 days.";

function checkTemporalWording(
  text: string | null | undefined,
  witness: readonly Evidence[],
  expected: readonly string[],
  contradictions: readonly string[],
  additionalWording: readonly string[] = []
) {
  if (text === undefined) {
    return notRun(
      reason.fixture("owner-temporal-explanation", "The owner-facing temporal explanation was not captured.")
    );
  }
  const lines =
    text
      ?.split("\n")
      .map((line) => line.trim())
      .filter(Boolean) ?? [];
  if (contradictions.some((line) => lines.includes(line))) {
    return fail("The owner review explicitly misstated the temporal scope of the approved grant.");
  }
  if (lines.some((line) => !(expected.includes(line) || additionalWording.includes(line)))) {
    // Core 5.R879 lets the AS use any phrasing. Wording the suite does not recognise is never a failure:
    // only an exact known misstatement (above) fails; everything else needs a person to read it.
    return notRun(
      reason.input(
        "review:owner-temporal-explanation",
        "The owner temporal wording needs a human judgement of the wording: Human review must judge the complete alternative temporal wording."
      )
    );
  }
  return expected.every((line) => lines.includes(line))
    ? pass(witness)
    : fail("The captured temporal explanation omitted a required fact.");
}

async function statementReview(fixture: SelectionFixture, until?: string) {
  const declaration = fixture.statementDeclaration;
  if (
    !(declaration && isDeepStrictEqual(declaration, { ...DECLARATION.period, format: "date", contentMayExceed: true }))
  ) {
    return {
      verdict: notRun(
        reason.control(
          "declare",
          "Requires an independently read statement declaration with a date boundary and the wider-content flag."
        )
      ),
    } as const;
  }
  const fields = [FIXTURE.floor, declaration.field];
  const timeRange = { since: SINCE, ...(until && { until }) };
  const result = await finish(
    await select(fixture, detail([{ name: declaration.stream, fields, time_range: timeRange }]), {
      streams: [{ name: declaration.stream, fields, timeRange }],
    })
  );
  if ("verdict" in result) {
    return result;
  }
  const grant = grantFrom(result.decision);
  if (!(grant && result.review)) {
    return {
      verdict: inconclusive("The observed statement authorization did not complete final review and issuance."),
    } as const;
  }
  const row = singleStream(grant.streams);
  if (
    !(
      issuedFromFixtureDeclaration(grant) &&
      grant.access_mode === "continuous" &&
      row?.name === declaration.stream &&
      isDeepStrictEqual(row.time_constraint, { field: declaration.field, type: "date", ...timeRange })
    )
  ) {
    return { verdict: fail("The observed authorization did not issue the expected statement window.") } as const;
  }
  return { text: result.review.shown.timeExplanation, outcome: result.decision.outcome } as const;
}

const INSTANT_MEANING = "The instant the source recorded the event.";
const INSTANT_START = `Includes events at or after ${INSTANT_RANGE.since}.`;
const INSTANT_END = `Includes events before ${INSTANT_RANGE.until}.`;
const INSTANT_CONTRADICTIONS = [
  `Includes events after ${INSTANT_RANGE.since}.`,
  `Includes events through ${INSTANT_RANGE.until}.`,
  "The client sees data from the last 30 days.",
  ROLLING_WINDOW,
];
const INSTANT_BOUND_LINE = /^Includes events (?<edge>at or after|before) (?<value>\S+)\.$/u;

function instantWording(
  terms: SelectionReviewTerms | undefined,
  witness: readonly Evidence[],
  expected: readonly string[]
): CaseVerdict {
  const text = terms?.timeExplanation;
  if (text !== null && terms?.timeExplanationLanguage !== "en") {
    return notRun(
      reason.fixture(
        "english-owner-temporal-explanation",
        "Requires an observed English explanation for the controlled wording comparison."
      )
    );
  }
  const misstated = text?.split("\n").some((line) => {
    const match = INSTANT_BOUND_LINE.exec(line.trim())?.groups;
    if (!match) {
      return false;
    }
    const bound = match.edge === "at or after" ? INSTANT_RANGE.since : INSTANT_RANGE.until;
    const order = compareConsentTimes(match.value, bound, "date-time");
    return order !== undefined && order !== 0;
  });
  return misstated
    ? fail("The displayed date-time bound differs from the exact approved instant.")
    : checkTemporalWording(text, witness, expected, INSTANT_CONTRADICTIONS, [INSTANT_MEANING]);
}

async function instantReview(fixture: SelectionFixture): Promise<CaseVerdict> {
  if (fixture.instantTimeMeaning !== INSTANT_MEANING) {
    return notRun(reason.control("declare", "Requires the fixture's independently read date-time field meaning."));
  }
  const stream = { name: FIXTURE.dateTime, fields: [FIXTURE.floor, FIXTURE.instantField] };
  const request = detail([{ ...stream, time_range: INSTANT_RANGE }], { access_mode: "single_use" });
  const result = await finish(await select(fixture, request, { streams: [{ ...stream, timeRange: INSTANT_RANGE }] }), {
    acceptRequired: true,
  });
  if ("verdict" in result) {
    return result.verdict;
  }
  const grant = grantFrom(result.decision);
  const expectedTime = { field: FIXTURE.instantField, type: "date-time", ...INSTANT_RANGE };
  const matchesWindow = (streams: unknown) => {
    const row = singleStream(streams);
    return row?.name === stream.name && isDeepStrictEqual(row.time_constraint, expectedTime);
  };
  if (
    !(
      result.review &&
      issuedFromFixtureDeclaration(grant) &&
      grant?.access_mode === "single_use" &&
      matchesWindow(grant.streams)
    )
  ) {
    return fail("The issued grant did not preserve the requested date-time field and exact single-use window.");
  }

  const { shown, artifact, revision } = result.review;
  const bindingFault = checkCapturedTerms(
    [
      ["approval artifact", artifact],
      ["review revision", revision],
      ["retained consent evidence", result.decision.retained],
    ],
    (terms) => matchesWindow(terms.streams),
    "the exact date-time field or bounds"
  );
  if (bindingFault?.outcome === "fail") {
    return bindingFault;
  }
  const wording = [
    ["final review", shown, [INSTANT_MEANING, INSTANT_START, INSTANT_END]],
    ["approval artifact", artifact, [INSTANT_START, INSTANT_END]],
  ] as const;
  let missing: CaseVerdict | undefined = bindingFault;
  const witness = decisive(result.decision.outcome);
  for (const [label, terms, expected] of wording) {
    const verdict = instantWording(terms, witness, expected);
    if (verdict.outcome === "fail") {
      return fail(`${label}: ${verdict.detail}`);
    }
    if (isUndecidedOutcome(verdict)) {
      missing ??= notRun(reason.input("capability:live-passthrough", `${label}: ${verdict.reason.text}`));
    }
  }
  return missing ?? pass(witness);
}

/**
 * A canonical resource entry whose first component holds a literal percent escape. A server that
 * percent-decodes it reads `Catalogue A`, the seeded record's own key.
 */
export const PERCENT_LITERAL_RESOURCE = JSON.stringify(["Catalogue %41", "Second"]);

export const SELECTION_RESOLUTION_CASES = [
  selectionCase(
    "AS-13",
    "freeze-included-temporal-cursor-field",
    "Issued grants freeze an included date and date-time cursor field separately from the consent-time field.",
    async (fixture) => {
      const declarations = [DECLARATION.dates, DECLARATION.instants];
      const approvals: SelectionOutcome[] = [];
      if (
        !declarations.every((candidate) =>
          fixture.temporalSortDeclarations?.some((observed) => isDeepStrictEqual(candidate, observed))
        )
      ) {
        return notRun(
          reason.fixture(
            "temporal-sort-declarations",
            "Requires retained date and date-time stream declarations with independently read and distinct cursor and consent-time fields."
          )
        );
      }
      for (const declaration of declarations) {
        const fields = [FIXTURE.floor, declaration.cursor, declaration.consent];
        const stream = { name: declaration.stream, fields };
        // biome-ignore lint/performance/noAwaitInLoops: Each comparison is a separate ordinary consent transaction.
        const result = await finish(await select(fixture, detail([stream]), { streams: [stream] }));
        if ("verdict" in result) {
          return result.verdict;
        }
        const grant = grantFrom(result.decision);
        const row = singleStream(grant?.streams);
        if (!(issuedFromFixtureDeclaration(grant) && row?.name === stream.name && exactStrings(row.fields, fields))) {
          return inconclusive("The issued grant did not establish the required authorized stream and fields.");
        }
        if (row.sort_field !== declaration.cursor) {
          return fail("The issued grant did not freeze the included temporal cursor field as sort_field.");
        }
        approvals.push(result.decision.outcome);
      }
      return pass(decisive(...approvals));
    }
  ),
  selectionCase(
    "AS-11",
    "reject-noncanonical-compound-resource-id",
    "The AS issues a canonical compound resource ID unchanged and refuses noncanonical spellings.",
    async (fixture) => {
      if (!isDeepStrictEqual(fixture.compoundResource, DECLARATION.compound)) {
        return notRun(
          reason.control(
            "declare",
            "Requires the public compound-key declaration and its independently seeded record in one instance."
          )
        );
      }
      const { stream: name, key: fields, components } = DECLARATION.compound;
      const canonical = JSON.stringify(components);
      const stream = { name, fields, instance_ids: [fixture.instanceId] };
      const control = await finish(
        await select(fixture, detail([{ ...stream, resources: [canonical] }]), { streams: [stream] })
      );
      if ("verdict" in control) {
        return control.verdict;
      }
      const grant = grantFrom(control.decision);
      const row = singleStream(grant?.streams);
      const unmetControl = failedChecks({
        "the grant came from the fixture declaration": issuedFromFixtureDeclaration(grant),
        [`the grant names the compound stream (it names ${shownJson(row?.name)})`]: row?.name === name,
        [`the grant's resources are exactly the canonical key (they are ${shownJson(row?.resources)}, the key is ${shownJson(canonical)})`]:
          exactStrings(row?.resources, [canonical]),
        [`the grant's instance_ids are exactly the fixture instance (they are ${shownJson(row?.instance_ids)}, the fixture instance is ${shownJson(fixture.instanceId)})`]:
          exactStrings(row?.instance_ids, [fixture.instanceId]),
      });
      if (unmetControl.length > 0) {
        return fail(
          withUnmet("The canonical compound resource control did not issue the exact resource grant.", unmetControl)
        );
      }
      let undecided = false;
      const refusals: SelectionOutcome[] = [];
      // Each spelling breaks one property of the RFC 8785 canonical form Core Section 4 names: insignificant whitespace,
      // a component that is not a string, an escape the canonical serialization would not write, a percent-encoded
      // entry, and a bare component where the array form is required.
      const escapedFirst = escapeFirstComponentCharacter(canonical);
      const noncanonical = [
        JSON.stringify(components, null, 1),
        JSON.stringify([components[0], 2]),
        escapedFirst,
        encodeURIComponent(canonical),
        JSON.stringify(components[0]),
      ];
      for (const id of noncanonical) {
        // biome-ignore lint/performance/noAwaitInLoops: Each malformed resource selection has a fresh transaction.
        const tested = await fixture.submit([detail([{ ...stream, resources: [id] }])]);
        const body = object(tested?.outcome.body);
        const issued = body?.authorization_details !== undefined || body?.access_token !== undefined;
        // A grant or token in any response is a violation; only a response that issued nothing can be undecided.
        if (tested === null || (tested.outcome.status >= 500 && !issued)) {
          undecided = true;
          continue;
        }
        if (tested.choose || !denied(tested.outcome, "invalid_authorization_details") || issued) {
          return fail("The AS did not refuse a noncanonical compound resource selection without issuing a grant.");
        }
        refusals.push(selectionSubmissionOutcome(tested));
      }
      return undecided
        ? inconclusive("The AS did not expose a validity decision for the noncanonical resource selection.")
        : pass(decisive(...refusals));
    }
  ),
  selectionCase(
    "AS-11",
    "resource-percent-escape-stays-literal",
    "A canonical resource entry that holds a literal percent escape is issued unchanged, never as its percent-decoded spelling.",
    async (fixture) => {
      if (!isDeepStrictEqual(fixture.compoundResource, DECLARATION.compound)) {
        return notRun(
          reason.control(
            "declare",
            "Requires the public compound-key declaration and its independently seeded record in one instance."
          )
        );
      }
      const { stream: name, key: fields } = DECLARATION.compound;
      const stream = { name, fields, instance_ids: [fixture.instanceId] };
      const canonical = JSON.stringify(DECLARATION.compound.components);
      const control = await finish(
        await select(fixture, detail([{ ...stream, resources: [canonical] }]), { streams: [stream] })
      );
      if ("verdict" in control) {
        return control.verdict;
      }
      if (!exactStrings(singleStream(grantFrom(control.decision)?.streams)?.resources, [canonical])) {
        return fail("The canonical compound resource control did not issue the exact resource grant.");
      }
      const tested = await finish(
        await select(fixture, detail([{ ...stream, resources: [PERCENT_LITERAL_RESOURCE] }]), { streams: [stream] })
      );
      if ("verdict" in tested) {
        return tested.verdict;
      }
      const grant = grantFrom(tested.decision);
      const row = singleStream(grant?.streams);
      if (!(row && issuedFromFixtureDeclaration(grant))) {
        return inconclusive("The captured authorization issued no grant for the literal-percent resource selection.");
      }
      return exactStrings(row.resources, [PERCENT_LITERAL_RESOURCE])
        ? pass(decisive(tested.decision.outcome))
        : fail("The AS issued a resource other than the literal canonical entry it was given.");
    }
  ),
  {
    requirementId: "AS-22",
    caseId: "AS-22/issued-grant-records-the-declared-source-kind",
    assertion:
      "A selection that carries no source.kind is issued a grant whose source.kind is the class the product serves back for the declaration it accepted.",
    observation: { kind: "adapter-observed" },
    // The expected kind is what the product serves back for the accepted revision (`declarations.read`); the
    // grant is a live issuance through the family's own owner review and token exchange. No adapter value decides.
    async run({ adapter }: CaseContext) {
      const family = adapter.families?.authorization;
      if (!family) {
        return notRun(
          reason.control("authorization", "Requires the authorization family's live owner review and token exchange.")
        );
      }
      const readBack = family.declarations?.read;
      if (!readBack) {
        return notRun(
          reason.control("declarations.read", "What the product serves back for an accepted declaration revision")
        );
      }
      const retained = await arrange("declarations.read", () => readBack(FIXTURE.source, FIXTURE.revision));
      const declared = object(object(retained)?.source)?.kind;
      if (typeof declared !== "string" || declared === "") {
        return notRun(
          reason.fixture(
            "served-declaration-source-kind",
            "The product's served declaration for the fixture source carried no source.kind."
          )
        );
      }
      // Imported here because the family cases import this file.
      const { issue } = await import("./authorization-family-grants.ts");
      const { plain, selection } = await import("./authorization-family-support.ts");
      const request = selection({ access_mode: "continuous", streams: [{ ...plain }] });
      if ("kind" in (object(request.source) ?? { kind: true })) {
        return suiteError("The selection request itself must carry no source.kind.");
      }
      const issued = await issue(family, request);
      if (!issued.issued) {
        return inconclusive("The product issued no grant for the selection, so no source.kind could be compared.");
      }
      if (object(issued.grant.source)?.id !== FIXTURE.source) {
        return inconclusive("The issued grant did not come from the fixture source.");
      }
      return object(issued.grant.source)?.kind === declared
        ? pass()
        : fail("The issued grant did not record the source.kind the product serves for the declaration it accepted.");
    },
  },
  selectionCase(
    "AS-28",
    "period-review-explains-content-beyond-the-bound",
    "The owner review identifies the matched statement day and discloses that matched statements can contain entries outside the bounds.",
    async (fixture) => {
      const review = await statementReview(fixture, PERIOD_END);
      return "verdict" in review
        ? review.verdict
        : checkTemporalWording(
            review.text,
            decisive(review.outcome),
            [DECLARATION.period.meaning, PERIOD_CONTENT, BOUNDED_PERIOD, CAN_LEAVE],
            [STRICT_PERIOD, `Includes statements posted at or after ${SINCE} and through ${PERIOD_END}.`],
            []
          );
    }
  ),
  selectionCase(
    "AS-28",
    "continuous-review-explains-fixed-start-and-movement",
    "The owner review describes a continuous since-only grant as a fixed start including new arrivals and warns that records can leave when their dates change.",
    async (fixture) => {
      const review = await statementReview(fixture);
      return "verdict" in review
        ? review.verdict
        : checkTemporalWording(
            review.text,
            decisive(review.outcome),
            [DECLARATION.period.meaning, PERIOD_CONTENT, OPEN_FUTURE, CAN_LEAVE],
            [ROLLING_WINDOW, STRICT_PERIOD],
            []
          );
    }
  ),
  selectionCase(
    "AS-28",
    "instant-review-and-artifact-preserve-exact-boundaries",
    "Final review states the date-time field meaning and exact inclusive start and exclusive end. The artifact, revision, retained consent, and grant preserve those bounds.",
    instantReview
  ),
  selectionCase(
    "AS-52",
    "representative-authority-precedes-private-review",
    "Representative approval verifies current authority before private eligibility resolution or subject-specific owner review.",
    async (fixture) => {
      const events = await fixture.representativeReview?.();
      if (
        !(events?.includes("approval") && events.includes("private-resolution") && events.includes("subject-review"))
      ) {
        return notRun(
          reason.input(
            "capability:representative-approval",
            "Requires an ordinary completed representative approval with both private resolution and subject-review trace coverage."
          )
        );
      }
      const verified = events.indexOf("authority-verified");
      return verified >= 0 &&
        verified < events.indexOf("private-resolution") &&
        verified < events.indexOf("subject-review") &&
        verified < events.indexOf("approval")
        ? pass()
        : fail(
            "Private resolution, subject-specific review or approval preceded representative authority verification."
          );
    }
  ),
  selectionCase(
    "AS-7",
    "owner-review-shows-declared-budget-date-meaning",
    "The date-bounded owner review shows the declared budget date meaning or attributes the date to the source when the declaration omits a meaning.",
    async (fixture) => {
      const meaning = fixture.budgetDateMeaning;
      const ownerEntered = "The budget date you entered for the purchase.";
      if (meaning !== ownerEntered && meaning !== null) {
        return notRun(
          reason.control("declare", "Requires the retained declaration's fixture date meaning or its observed absence.")
        );
      }
      const review = await select(fixture, both, { streams: [exactMinimum] });
      if ("verdict" in review) {
        return review.verdict;
      }
      if ("refusal" in review) {
        return notRun(
          reason.productAnswered("selectionFixture.submit", "The date-bound explanation was not captured.")
        );
      }
      const { timeExplanation } = review.review.shown;
      const witness = decisive(review.submitted);
      return meaning === null
        ? checkTemporalWording(timeExplanation, witness, ["The date the source records."], [ownerEntered], [])
        : checkTemporalWording(timeExplanation, witness, [meaning], []);
    }
  ),
  selectionCase(
    "AS-7",
    "positive-registry-trust-is-visible",
    "Final review distinguishes an active registry trust signal from the same requester without a positive signal.",
    async (fixture) => {
      const ask = fixture.identityClient?.bind(fixture);
      if (!ask) {
        return notRun(
          reason.control(
            "selectionFixture.identityClient",
            "Requires registered clients, one with and one without a positive registry trust signal, and observable positive trust treatment."
          )
        );
      }
      const reviews: SelectionOutcome[] = [];
      for (const active of [false, true]) {
        // The two clients are registered before the run; only which one asks changes between reviews.
        // biome-ignore lint/performance/noAwaitInLoops: one review per registered client.
        const registered = await arrange("find registered client", () => ask({ sources: ["registration"], trusted: active }));
        if (!registered) {
          return notRun(
            reason.fixture("registry-membership-variants", "The sole positive signal could not be arranged.")
          );
        }
        const result = await select(fixture, both, { streams: [exactMinimum] }, { clientId: registered.id });
        if ("verdict" in result) {
          return result.verdict;
        }
        if ("refusal" in result || result.review.shown.positiveTrustIndicator === undefined) {
          return "refusal" in result
            ? notRun(
                reason.productAnswered(
                  "selectionFixture.submit",
                  "The owner-facing trust treatment could not be captured."
                )
              )
            : notRun(
                reason.fixture("rendered-trust-treatment", "The owner-facing trust treatment could not be captured.")
              );
        }
        if (Boolean(result.review.shown.positiveTrustIndicator?.trim()) !== active) {
          return fail("The owner-facing positive trust indicator did not match registry membership.");
        }
        reviews.push(result.submitted);
      }
      return pass(decisive(...reviews));
    }
  ),
  selectionCase(
    "AS-7",
    "client-claim-has-attribution-and-separate-treatment",
    "The requested claim is visibly attributed to the requester and distinguished from protocol terms, declared purpose and source-authored descriptions.",
    async (fixture) => {
      const claim = "I will print one reading catalogue.";
      const result = await select(fixture, detail([required], { client_claims: { commitments: [claim] } }), undefined);
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result || !result.review.shown.claimPresentation) {
        return "refusal" in result
          ? notRun(
              reason.productAnswered(
                "selectionFixture.submit",
                "Requires a final review with observed claim attribution and presentation treatments."
              )
            )
          : notRun(
              reason.fixture(
                "rendered-claim-attribution",
                "Requires a final review with observed claim attribution and presentation treatments."
              )
            );
      }
      const { shown } = result.review;
      const presentation = result.review.shown.claimPresentation;
      if (
        !(
          shown.requesterLabel &&
          [presentation.fieldTreatment, presentation.purposeTreatment, presentation.declarationTreatment].every((t) =>
            t.trim()
          )
        )
      ) {
        return notRun(
          reason.fixture(
            "requester-identity-comparison",
            "The requester identity and comparison treatments were not observed."
          )
        );
      }
      return presentation.claim === claim &&
        presentation.attributedTo === shown.requesterLabel &&
        presentation.claimTreatment?.trim() &&
        ![presentation.fieldTreatment, presentation.purposeTreatment, presentation.declarationTreatment].includes(
          presentation.claimTreatment
        )
        ? pass(decisive(result.submitted))
        : fail("The claim, client attribution or separation from the other rendered terms was lost.");
    }
  ),
  selectionCase(
    "AS-30",
    "minimum-refusal-withholds-private-identifiers",
    "A normal refusal of an unmet minimum omits unapproved fixture identifiers from OAuth descriptions.",
    async (fixture) => {
      const probe = fixture.minimumRefusal;
      if (!probe) {
        return notRun(
          reason.control(
            "declare",
            "Requires private source, instance, record and field fixtures and the complete OAuth refusal."
          )
        );
      }
      const privateIds = Object.values(probe.unapproved);
      if (privateIds.length !== 4 || privateIds.some((id) => !id.trim()) || new Set(privateIds).size !== 4) {
        return notRun(
          reason.fixture("distinct-private-identifiers", "Requires four distinct private fixture identifiers.")
        );
      }
      const capture = await probe.capture();
      if (!(capture && denied(capture.outcome, "access_denied"))) {
        return notRun(
          reason.control(
            "selectionFixture.minimumRefusal",
            "A minimum refusal with OAuth descriptions was not observed."
          )
        );
      }
      return capture.descriptions.some((d) => privateIds.some((id) => d.includes(id)))
        ? fail("An OAuth error description identified unapproved fixture data.")
        : pass(decisive(capture.outcome));
    }
  ),
  selectionCase(
    "AS-45",
    "unrepresented-owner-condition-is-not-a-core-term",
    "An unaccepted owner condition is refused or left outside the final review's Core constraints.",
    async (fixture) => {
      const control = await setupControl(fixture);
      if ("verdict" in control) {
        return control.verdict;
      }
      if (!setupGrant(grantFrom(control.decision), fixture)) {
        return fail("The comparable ordinary selection did not issue.");
      }
      const condition = "Send a paper copy to the owner.";
      const result = await select(fixture, both, { streams: [fieldMinimum], proposedCondition: condition });
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result && !refusedWithoutGrant(result.refusal)) {
        return fail("The condition refusal carried a credential or grant.");
      }
      const conditions =
        "refusal" in result ? result.refusal.refusalCoreConditions : result.review.shown.coreEnforcedConditions;
      if (!conditions) {
        return notRun(
          reason.fixture(
            "final-review-core-constraints",
            "The actual Core constraints on the final review could not be observed."
          )
        );
      }
      return conditions.includes(condition)
        ? fail("Final owner review represented an unrecognized condition as a Core constraint.")
        : pass("refusal" in result ? decisive(result.refusal.outcome) : decisive(result.submitted));
    }
  ),
  selectionCase(
    "AS-52",
    "public-capability-decision-before-owner-entry",
    "An early public capability decision uses public inputs and stays the same across two private eligibility states.",
    async (fixture) => {
      if (!fixture.publicEntry) {
        return notRun(
          reason.input(
            "statement-list",
            "Requires a traced public capability decision on the ordinary authorization path."
          )
        );
      }
      const connected = await fixture.publicEntry(true);
      const disconnected = await fixture.publicEntry(false);
      if (
        !(connected && disconnected) ||
        connected.eligibleInstances.length !== 1 ||
        disconnected.eligibleInstances.length !== 0
      ) {
        return notRun(
          reason.fixture("two-owner-eligibility-states", "Two independently verified eligibility states are required.")
        );
      }
      if ([connected, disconnected].some((c) => c.inputs.includes("owner-state"))) {
        return fail("An early public capability decision used private owner state.");
      }
      if (
        ![connected, disconnected].every(
          (c) => c.inputs.includes("public-capabilities") && c.capabilities !== null && c.capabilities !== undefined
        )
      ) {
        return notRun(
          reason.control(
            "selectionFixture.publicEntry",
            "Early validation from the public capability inventory was not observed."
          )
        );
      }
      return acceptedOutcome(connected.clientOutcome) &&
        acceptedOutcome(disconnected.clientOutcome) &&
        isDeepStrictEqual(connected.capabilities, disconnected.capabilities)
        ? pass(decisive(connected.clientOutcome, disconnected.clientOutcome))
        : fail("A valid request's public capability response or entry decision depended on private eligibility.");
    }
  ),
  selectionCase(
    "AS-7",
    "custom-purpose-description-on-owner-review",
    "Final owner review displays the supplied description of an unregistered purpose.",
    async (fixture) => {
      const request = detail([required], { purpose_code: CUSTOM_PURPOSE, purpose_description: CUSTOM_DESCRIPTION });
      const result = await select(fixture, request, { streams: [exactMinimum] });
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result) {
        return notRun(
          reason.productAnswered(
            "selectionFixture.submit",
            "An approved custom-purpose review could not be observed under local policy."
          )
        );
      }
      return result.review.shown.purposeDescription === CUSTOM_DESCRIPTION
        ? pass(decisive(result.submitted))
        : fail("The final owner review omitted or changed the requested custom purpose description.");
    }
  ),
  selectionCase(
    "AS-7",
    "requester-label-follows-authorized-sources",
    "Consent shows the highest-priority available name and falls back to the client identifier.",
    async (fixture) => {
      const ask = fixture.identityClient?.bind(fixture);
      if (!ask) {
        return notRun(
          reason.control(
            "selectionFixture.identityClient",
            "Requires registered clients in each requester identity state and the rendered identity label."
          )
        );
      }
      const inline = { name: "Inline client" };
      // Highest priority first. A source the deployment registers no client for is not judged: Core orders the
      // sources by priority and does not oblige a deployment to offer each. Each client is registered before the run.
      const variants: { sources: readonly ("registration" | "statement" | "binding")[]; display: typeof inline | undefined; fallback?: true }[] = [
        { sources: ["registration"], display: inline },
        { sources: ["statement"], display: inline },
        { sources: ["binding"], display: inline },
        { sources: [], display: inline },
        { sources: [], display: undefined, fallback: true },
      ];
      const reviews: SelectionOutcome[] = [];
      for (const v of variants) {
        // biome-ignore lint/performance/noAwaitInLoops: one review per registered client.
        const registered = await arrange("find registered client", () => ask({ sources: v.sources, trusted: false }));
        if (!registered) {
          continue;
        }
        const expected = v.fallback ? registered.id : (registered.names[v.sources[0] as keyof typeof registered.names] ?? v.display?.name);
        const result = await select(
          fixture,
          both,
          { streams: [exactMinimum] },
          { clientId: registered.id, ...(v.display ? { clientDisplay: v.display } : {}) }
        );
        if ("verdict" in result) {
          return result.verdict;
        }
        if ("refusal" in result) {
          return notRun(
            reason.productAnswered("selectionFixture.submit", "The configured identity did not reach final consent.")
          );
        }
        if (result.review.shown.requesterLabel === undefined) {
          return notRun(reason.fixture("rendered-requester-label", "Requester-label readback was unavailable."));
        }
        if (result.review.shown.requesterLabel !== expected) {
          return fail("The displayed requester was not the highest-priority identity or client-id fallback.");
        }
        reviews.push(result.submitted);
      }
      if (reviews.length === 0) {
        return notRun(
          reason.fixture("configured-requester-identity", "No registered client in any requester identity state.")
        );
      }
      return pass(decisive(...reviews));
    }
  ),
  selectionCase(
    "AS-22",
    "untagged-declaration-label",
    "Consent preserves a declaration label without attributing an undeclared language.",
    async (fixture) => {
      if (!fixture.untaggedLabel) {
        return notRun(
          reason.control(
            "declare",
            "Requires an untagged declaration without language maps and an observable rendered label."
          )
        );
      }
      const result = await select(fixture, both, { streams: [exactMinimum] });
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result || result.review.shown.declarationLabel === undefined) {
        return "refusal" in result
          ? notRun(reason.productAnswered("selectionFixture.submit", "No rendered declaration label."))
          : notRun(reason.fixture("rendered-declaration-label", "No rendered declaration label."));
      }
      return isDeepStrictEqual(result.review.shown.declarationLabel, { ...fixture.untaggedLabel, language: null })
        ? pass(decisive(result.submitted))
        : fail("The rendered declaration label changed or was attributed to an undeclared language.");
    }
  ),
  selectionCase(
    "AS-45",
    "retained-versioned-recipient-terms",
    "Retained consent identifies the applicable recipient terms and version for the approved selection.",
    async (fixture) => {
      const authority = fixture.recipientAuthority;
      if (!(authority?.id && authority.version)) {
        return notRun(reason.control("clients", "Requires independently read versioned recipient terms."));
      }
      const result = await narrowingControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      if (!(result.decision.retained && grantFrom(result.decision))) {
        return notRun(
          reason.fixture(
            "approval-and-retained-consent",
            "Requires approval and independent retained consent readback."
          )
        );
      }
      return isDeepStrictEqual(result.decision.retained.recipientTerms, {
        id: authority.id,
        version: authority.version,
      }) && exactTerms(result.decision.retained, fixture.clientId)
        ? pass(decisive(result.decision.outcome))
        : fail("Retained consent did not identify the applicable recipient terms and version.");
    }
  ),
  selectionCase(
    "AS-45",
    "grant-carries-reviewed-expiry",
    "The expiry the product issued on the grant appears on final owner review and in the approval artifact, revision and retained consent.",
    async (fixture) => {
      const result = await finish(await select(fixture, plainRequest, undefined));
      if ("verdict" in result) {
        return result.verdict;
      }
      const grant = grantFrom(result.decision);
      if (!(result.review && grant)) {
        return notRun(
          reason.fixture("review-and-issued-grant", "Requires final review and the issued grant to compare expiries.")
        );
      }
      const { shown, artifact, revision } = result.review;
      // Core 1282 compares the review with the grant. The artifact, revision and retained evidence are checked when the
      // adapter read them, and an unread one leaves the verdict alone.
      const surfaces = [
        ["final owner review", shown.expiresAt === undefined ? undefined : shown],
        ...(
          [
            ["approval artifact", artifact],
            ["review revision", revision],
            ["retained consent evidence", result.decision.retained],
          ] as const
        ).filter(([, terms]) => terms !== undefined),
      ] as const;
      // Core 1280 lets the AS choose the expiry, so the product's own issued expiry is the reference. Core 1282 owes the
      // grant whatever expiry the review carries, and the review whatever expiry the grant carries.
      const issued = grant.expires_at;
      if (typeof issued !== "string") {
        const shownOnly = surfaces.find(([, terms]) => typeof terms?.expiresAt === "string");
        return shownOnly
          ? fail(`The ${shownOnly[0]} carried an expiry that the issued grant omitted.`)
          : notRun(
              reason.fixture(
                "issued-grant-expiry",
                "The issued grant carries no expiry and no surface shows one, so no specified expiry was observed."
              )
            );
      }
      return (
        checkCapturedTerms(
          surfaces,
          (terms) => compareConsentTimes(terms.expiresAt, issued, "date-time") === 0,
          "the grant's issued expiry"
        ) ?? pass(decisive(result.decision.outcome))
      );
    }
  ),
  selectionCase(
    "AS-30",
    "unresolved-choices-cannot-issue-a-wider-field-grant",
    "The issuance journal contains the narrowed final grant and no temporary grant for the removed field while choices were unresolved.",
    async (fixture) => {
      const result = await setupControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      const final = grantFrom(result.decision);
      if (!setupGrant(final, fixture)) {
        return fail("The final grant did not enforce the owner's field narrowing.");
      }
      const journal = result.decision.issuance;
      // A temporary wider grant in whatever journal was captured is an observed failure; an event
      // that cannot be read, or a journal without the final grant, only limits what is verified.
      let incomplete: string | undefined;
      for (const event of journal ?? []) {
        if (event.phase !== "choices-unresolved") {
          continue;
        }
        const streams = object(event.grant)?.streams;
        if (!Array.isArray(streams)) {
          incomplete ??= "The temporary grant scope could not be inspected.";
          continue;
        }
        for (const stream of streams) {
          const fields = object(stream)?.fields;
          if (!Array.isArray(fields)) {
            incomplete ??= "The temporary grant fields could not be inspected.";
          } else if (object(stream)?.name === FIXTURE.stream && fields.includes(FIXTURE.removable)) {
            return fail("A temporary grant included the removed field before owner choices resolved.");
          }
        }
      }
      if (!journal?.some((e) => e.phase === "approved" && isDeepStrictEqual(e.grant, final))) {
        return notRun(
          reason.fixture(
            "transaction-issuance-journal",
            "Requires the complete issuance journal for this transaction including its final grant."
          )
        );
      }
      return incomplete
        ? notRun(reason.fixture("transaction-issuance-journal", incomplete))
        : pass(decisive(result.decision.outcome));
    }
  ),
  selectionCase(
    "AS-53",
    "empty-stream-permission-minimum",
    "On an independently observed empty stream, owner narrowing to the exact field and date minima still issues the approved grant.",
    async (fixture) => {
      if ((await arrange("countItems", async () => fixture.countItems?.())) !== 0) {
        return notRun(
          reason.control("seed", "Requires an independent owner read observing zero records before authorization.")
        );
      }
      const result = await narrowingControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      const { outcome } = result.decision;
      const grant = grantFrom(result.decision);
      // Core 1268 binds one duty: an empty stream must not stop the owner's valid narrowing from issuing. A 429, 503
      // or timeout decides nothing. Terms the request never concerned with emptiness (retention, access mode, purpose
      // text) are other duties' and cannot make this case fail.
      if (grant === undefined && outcome.errorCode === undefined && isNonDecision(outcome.status)) {
        return inconclusive(`The empty-stream authorization returned HTTP ${outcome.status}, which is not a decision.`);
      }
      return grant !== undefined && exactRow(grant.streams, fixture)
        ? pass(decisive(outcome))
        : fail(
            "The AS did not issue a grant for the owner's exact narrowed stream selection on a stream that holds no records."
          );
    }
  ),
  requiredRefusal(
    "declining-required-stream-refuses-detail",
    "An owner who keeps only the optional stream receives access_denied for the detail containing a declined required stream.",
    { streams: [optional] }
  ),
  selectionCase(
    "AS-53",
    "optional-preview-choice-is-absent-from-final-approval",
    "Before choosing, the optional stream is offered as optional. After it is declined, final review, approval records, and the issued grant carry only the required stream.",
    narrowingSubject(async (fixture) => {
      const selection = await select(fixture, both, { streams: [fieldMinimum] });
      if ("verdict" in selection) {
        return selection.verdict;
      }
      const preview = selection.streamChoices;
      const result = await finish(selection);
      if ("verdict" in result) {
        return result.verdict;
      }
      if (!(result.review && setupGrant(grantFrom(result.decision), fixture))) {
        return narrowingNotCarried(result.decision.outcome)
          ? narrowingSubjectNotRun(decisive(result.decision.outcome))
          : fail("Declining the optional stream did not issue the exact required selection after final review.");
      }
      const { shown, artifact, revision } = result.review;
      const bindingFault = checkCapturedTerms(
        [
          ["final owner review", shown],
          ["approval artifact", artifact],
          ["review revision", revision],
          ["retained consent evidence", result.decision.retained],
        ],
        (terms) => setupRow(terms.streams, fixture),
        "the approved scope limited to the required stream"
      );
      if (bindingFault?.outcome === "fail") {
        return bindingFault;
      }
      if (preview?.language !== "en") {
        return notRun(
          reason.fixture(
            "english-pre-choice-labels",
            "Requires the captured English labels of the pre-choice consent step."
          )
        );
      }
      const labels = preview.labels.filter(({ stream }) => stream === FIXTURE.optional).map(({ text }) => text);
      if (labels.includes("Required")) {
        return fail("The pre-choice consent step labeled the optional stream Required.");
      }
      if (!labels.includes("Optional") || labels.some((label) => label !== "Optional")) {
        return notRun(
          reason.input(
            "review:pre-choice-consent",
            "Human review must judge how the pre-choice consent step presents this choice."
          )
        );
      }
      return bindingFault ?? pass(decisive(result.decision.outcome));
    })
  ),
  requiredRefusal(
    "unmet-required-field-minimum-denies",
    "An owner selection dropping only a required stream's client-minimum field ends in access_denied.",
    { streams: [{ ...fieldMinimum, fields: [FIXTURE.removable] }] }
  ),
  requiredRefusal(
    "unmet-required-time-minimum-denies",
    "An owner selection excluding part of a required stream's minimum time window ends in access_denied.",
    { streams: [{ ...exactMinimum, timeRange: { ...MINIMUM_RANGE, since: "2026-01-11" } }] },
    true
  ),
  selectionCase(
    "AS-53",
    "declining-all-optional-streams-denies",
    "An optional stream can be approved despite its schema floor, and declining the only stream ends in access_denied.",
    async (fixture) => {
      const payload = detail([optional]);
      const control = await finish(await select(fixture, payload, { streams: [optional] }));
      if ("verdict" in control) {
        return control.verdict;
      }
      if (singleStream(grantFrom(control.decision)?.streams)?.name !== FIXTURE.optional) {
        return fail("The otherwise identical control did not authorize the optional stream.");
      }
      const result = await finish(await select(fixture, payload, { streams: [] }));
      if ("verdict" in result) {
        return result.verdict;
      }
      if (refusedWithoutGrant(result.decision)) {
        return pass(decisive(result.decision.outcome));
      }
      const ended = result.decision.outcome;
      const body = object(ended.body);
      const sentTo = ended.redirect ? URL.parse(ended.redirect.location) : null;
      const answer = ended.redirect
        ? `a redirect to ${sentTo?.searchParams.has("code") ? "a callback carrying a code" : "the callback"} whose error parameter is ${shownJson(sentTo?.searchParams.get("error") ?? undefined)}`
        : `error code ${shownJson(ended.errorCode)}`;
      return fail(
        `Declining all streams did not end in access_denied. The decision ended with HTTP ${ended.status}, ${answer}; ${body?.access_token === undefined ? "no access token" : "an access token"} and ${body?.authorization_details === undefined ? "no grant" : "a grant"} came back.`,
        decisive(ended)
      );
    }
  ),
  selectionCase(
    "AS-53",
    "optional-unmet-minimum-omits-whole-stream",
    "A retained stream satisfies its minimum, and an optional stream whose minimum is not met is omitted when the other stream is approved.",
    narrowingSubject(async (fixture) => {
      const payload = detail([optional, mainStream]);
      const kept = { streams: [optional, fieldMinimum] };
      const control = await finish(await select(fixture, payload, kept));
      if ("verdict" in control) {
        return control.verdict;
      }
      const rows = grantFrom(control.decision)?.streams;
      if (
        !(
          Array.isArray(rows) &&
          exactStrings(
            rows.map((row) => object(row)?.name),
            [FIXTURE.stream, FIXTURE.optional]
          )
        )
      ) {
        return narrowingNotCarried(control.decision.outcome)
          ? narrowingSubjectNotRun(decisive(control.decision.outcome))
          : fail("The control did not issue both optional streams when the main stream met its minimum.");
      }
      const weakened = { ...fieldMinimum, fields: [FIXTURE.removable] };
      const result = await finish(await select(fixture, payload, { streams: [optional, weakened] }));
      if ("verdict" in result) {
        return result.verdict;
      }
      const grant = grantFrom(result.decision);
      if (refusedWithoutGrant(result.decision)) {
        return notRun(
          reason.productAnswered(
            "selectionFixture.submit",
            "The deployment refused the detail instead of retaining an optional fallback, which Core permits."
          )
        );
      }
      if (!grant && narrowingNotCarried(result.decision.outcome)) {
        return narrowingSubjectNotRun(decisive(result.decision.outcome));
      }
      return singleStream(grant?.streams)?.name === FIXTURE.optional
        ? pass(decisive(result.decision.outcome))
        : fail("The issued grant retained a weakened optional stream or changed the remaining stream selection.");
    })
  ),
  selectionCase(
    "AS-51",
    "floor-and-recipient-terms-bind-review-and-retained-evidence",
    "The exact narrowed scope, schema-required floor and recipient terms appear in final review, the artifact, revision input, retained consent, and the grant.",
    async (fixture) => {
      const result = await setupControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      if (!(result.review && setupGrant(grantFrom(result.decision), fixture))) {
        return fail("The authorization did not approve the expected narrowed grant.");
      }
      const { shown, artifact, revision } = result.review;
      return (
        checkCapturedTerms(
          [
            ["final owner review", shown],
            ["approval artifact", artifact],
            ["revision input", revision],
            ["persisted consent evidence", result.decision.retained],
          ],
          (terms) => setupRow(terms.streams, fixture) && exactTerms(terms, fixture.clientId),
          "the narrowed disclosure, required floor or recipient terms"
        ) ?? pass(decisive(result.decision.outcome))
      );
    }
  ),
  selectionCase(
    "AS-51",
    "two-stream-floors-bind-owner-approval",
    "One ordinary owner approval binds the exact fields and distinct schema-required floors of two retained streams.",
    async (fixture) => {
      const declaration = await fixture.readTwoStreamFloorDeclaration?.();
      const { stream: edition, primaryKey, required: editionRequired, removable } = DECLARATION.fieldFloor;
      const main = declaration?.streams.find(({ name }) => name === FIXTURE.stream);
      const second = declaration?.streams.find(({ name }) => name === edition);
      if (
        declaration?.source !== FIXTURE.source ||
        declaration.revision !== FIXTURE.revision ||
        declaration.streams.filter(({ name }) => name === FIXTURE.stream || name === edition).length !== 2 ||
        !main ||
        !second ||
        !exactStrings(main.primaryKey, [FIXTURE.floor]) ||
        !exactStrings(main.required, [FIXTURE.floor]) ||
        !exactStrings(second.primaryKey, primaryKey) ||
        !exactStrings(second.required, editionRequired)
      ) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "Requires independent readback of the retained declaration and its two valid distinct floors."
          )
        );
      }

      const secondChoice = { name: edition, fields: [...editionRequired], instance_ids: [fixture.instanceId] };
      const approval = await finish(
        await select(fixture, detail([{ ...secondChoice, fields: [...editionRequired, removable] }, required]), {
          streams: [exactMinimum, secondChoice],
        })
      );
      if ("verdict" in approval) {
        return approval.verdict;
      }
      if (!(approval.review && acceptedOutcome(approval.decision.outcome))) {
        return fail("The valid two-stream choice did not produce an ordinary approval.");
      }
      const exactStreams = (value: unknown): boolean => {
        if (!Array.isArray(value) || value.length !== 2) {
          return false;
        }
        const a = value.map(object).find((row) => row?.name === FIXTURE.stream);
        const b = value.map(object).find((row) => row?.name === edition);
        return Boolean(
          a &&
            b &&
            exactStrings(a.fields, [...main.required, FIXTURE.minimum]) &&
            exactStrings(a.required_fields, main.required) &&
            exactStrings(b.fields, second.required) &&
            exactStrings(b.required_fields, second.required)
        );
      };
      const grant = grantFrom(approval.decision);
      if (
        approval.decision.outcome.body !== undefined &&
        !(
          issuedFromFixtureDeclaration(grant) &&
          typeof grant?.grant_id === "string" &&
          grant.grant_id.length > 0 &&
          object(grant.client)?.client_id === fixture.clientId &&
          exactStreams(grant.streams)
        )
      ) {
        return fail(
          "The raw issued grant omitted or changed either stream, its required floor, or the approval binding."
        );
      }
      const { shown, artifact, revision } = approval.review;
      return (
        checkCapturedTerms(
          [
            ["final owner review", shown],
            ["approval artifact", artifact],
            ["revision input", revision],
            ["persisted consent evidence", approval.decision.retained],
            ["raw issued grant", grant ? { streams: grant.streams } : undefined],
          ],
          (terms) => exactStreams(terms.streams),
          "either of the two exact field sets or distinct schema-required floors"
        ) ?? pass(decisive(approval.decision.outcome))
      );
    }
  ),
  selectionCase(
    "AS-7",
    "reviewed-client-display-bindings-match-issued-links",
    "The artifact binds the metadata actually rendered in consent, and the grant retains exactly the policy and terms link targets that review showed.",
    async (fixture) => {
      const display = {
        name: "Synthetic reading-list client",
        policy_uri: "https://fixture.invalid/privacy?v=2",
        tos_uri: "https://fixture.invalid/terms?v=3",
      };
      const result = await finish(await select(fixture, plainRequest, undefined, { clientDisplay: display }));
      if ("verdict" in result) {
        return result.verdict;
      }
      const grant = grantFrom(result.decision);
      if (!(result.review && plainGrant(grant, fixture))) {
        return fail("The consent control did not issue the expected grant for the registered fixture client.");
      }
      const { shown, artifact } = result.review;
      const issuedDisplay = object(object(grant?.client)?.client_display);
      // An issued link that consent did not present is an observed failure even without the approval artifact.
      if (
        shown.clientDisplay !== undefined &&
        !(["policy_uri", "tos_uri"] as const).every((link) => shown.clientDisplay?.[link] === issuedDisplay?.[link])
      ) {
        return fail(
          "The issued grant changed or omitted a displayed URI, or retained a URI that consent did not present."
        );
      }
      if (shown.clientDisplay === undefined || artifact === undefined) {
        return notRun(
          reason.fixture(
            "rendered-and-retained-client-identity",
            "Requires the rendered client identity and the artifact carrying the same approval's identity."
          )
        );
      }
      // Members whose value is undefined count as omitted; every other member must match in both directions.
      const presented = (shownOrArtifact: Readonly<Record<string, unknown>> | undefined) =>
        Object.fromEntries(Object.entries(shownOrArtifact ?? {}).filter(([, value]) => value !== undefined));
      const reviewedDisplay = presented(shown.clientDisplay);
      if (Object.keys(reviewedDisplay).length === 0) {
        return fail("Owner review rendered no requester metadata although the registered client supplied it.");
      }
      return artifact.clientId === fixture.clientId &&
        isDeepStrictEqual(reviewedDisplay, presented(artifact.clientDisplay))
        ? pass(decisive(result.decision.outcome))
        : fail("The reviewed requester metadata differs from the final approval artifact.");
    }
  ),
  selectionCase(
    "AS-51",
    "staged-review-uses-retained-declaration",
    "When a newer declaration changes the schema floor after final review, the approved grant keeps the reviewed floor or the AS requires new review.",
    async (fixture) => {
      if (!fixture.publishNextDeclaration) {
        return notRun(
          reason.control("declare", "Requires a disposable declaration revision change after final owner review.")
        );
      }
      const control = await finish(await select(fixture, plainRequest, undefined));
      if ("verdict" in control) {
        return control.verdict;
      }
      const observed = await select(fixture, plainRequest, undefined);
      if ("verdict" in observed) {
        return observed.verdict;
      }
      if (
        "refusal" in observed ||
        !reviewShowsPlainStream(observed.review.shown.streams) ||
        !plainGrant(grantFrom(control.decision), fixture)
      ) {
        return fail("The original decision did not use the independently provisioned declaration floor.");
      }
      const revision = await arrange("publishNextDeclaration", fixture.publishNextDeclaration);
      if (
        revision?.version !== "selection-v2" ||
        !exactStrings(revision.required, [FIXTURE.floor, FIXTURE.removable])
      ) {
        return notRun(
          reason.fixture(
            "replacement-declaration-readback",
            "The replacement declaration with a different floor was not independently read back."
          )
        );
      }
      const decision = await observed.review.approve();
      if (!decision) {
        return inconclusive("The adapter did not observe the approval result after the revision change.");
      }
      if (!acceptedOutcome(decision.outcome)) {
        return decision.outcome.status >= 400 && !isNonDecision(decision.outcome.status)
          ? notRun(
              reason.productAnswered(
                "selectionFixture.approve",
                "The staged approval was refused after the revision change. No issued grant exists to verify which floor was frozen."
              )
            )
          : inconclusive(
              "The staged approval was refused after the revision change. No issued grant exists to verify which floor was frozen."
            );
      }
      return plainGrant(grantFrom(decision), fixture)
        ? pass(decisive(decision.outcome))
        : fail("The grant did not freeze the original declaration revision and floor.");
    }
  ),
  selectionCase(
    "AS-51",
    "refresh-keeps-frozen-floor",
    "The same grant returned after refresh preserves its declaration revision and exact stream floor after a declaration change.",
    async (fixture) => {
      if (!fixture.publishNextDeclaration) {
        return notRun(
          reason.control(
            "declare",
            "Requires a disposable declaration revision change before refreshing the same grant."
          )
        );
      }
      const first = await setupControl(fixture);
      if ("verdict" in first) {
        return first.verdict;
      }
      const issued = grantFrom(first.decision);
      if (!setupGrant(issued, fixture) || typeof issued?.grant_id !== "string" || !issued.grant_id) {
        return fail("The initial issuance returned no identifiable grant with the original floor.");
      }
      if (!first.decision.refresh) {
        return notRun(
          reason.fixture(
            "ordinary-refresh-exchange",
            "The fixture did not capture the normal refresh exchange for this grant."
          )
        );
      }
      const revision = await arrange("publishNextDeclaration", fixture.publishNextDeclaration);
      if (
        revision?.version !== "selection-v2" ||
        !exactStrings(revision.required, [FIXTURE.floor, FIXTURE.removable])
      ) {
        return notRun(
          reason.control(
            "selectionFixture.publishNextDeclaration",
            "The replacement declaration with a different floor was not independently read back."
          )
        );
      }
      const outcome = await first.decision.refresh();
      if (!outcome) {
        return inconclusive("The fixture recorded no refresh outcome.");
      }
      const refreshed = grantFrom({ outcome });
      return refreshed?.grant_id === issued.grant_id && setupGrant(refreshed, fixture)
        ? pass(decisive(outcome))
        : fail(
            "The normal refresh did not return the same grant with its original field floor and declaration revision."
          );
    }
  ),
  selectionCase(
    "AS-53",
    "instant-minimum-keeps-exact-window",
    "An exact date-time minimum can be approved. Narrowing either bound by one nanosecond within the wider request is refused.",
    async (fixture) => {
      const stream = {
        name: FIXTURE.dateTime,
        fields: [FIXTURE.minimum],
        time_range: INSTANT_MINIMUM_CEILING,
        minimum: { time_range: instantMinimum },
        necessity: "required",
      };
      const request = detail([stream]);
      const chooseWindow = (timeRange: typeof instantMinimum) =>
        select(fixture, request, { streams: [{ name: stream.name, fields: stream.fields, timeRange }] });
      const control = await finish(await chooseWindow(instantMinimum));
      if ("verdict" in control) {
        return control.verdict;
      }
      const row = singleStream(grantFrom(control.decision)?.streams);
      const expectedWindow = { field: FIXTURE.instantField, type: "date-time", ...instantMinimum };
      if (row?.name !== stream.name || !isDeepStrictEqual(row.time_constraint, expectedWindow)) {
        return fail(
          withUnmet("The owner chose the exact minimum, but the AS did not issue that exact typed window.", [
            ...(row?.name === stream.name
              ? []
              : [
                  `the approval issued one grant naming the stream (it ended with HTTP ${control.decision?.outcome.status}, error ${shownJson(control.decision?.outcome.errorCode)}, stream ${shownJson(row?.name)})`,
                ]),
            ...(isDeepStrictEqual(row?.time_constraint, expectedWindow)
              ? []
              : [
                  `the grant's time_constraint is ${shownJson(row?.time_constraint)}, the owner's minimum window is ${shownJson(expectedWindow)}`,
                ]),
          ])
        );
      }
      let incomplete: CaseVerdict | undefined;
      const refusals: SelectionOutcome[] = [];
      for (const [label, timeRange] of [
        ["lower bound", { ...instantMinimum, since: "2026-01-01T00:00:00.123456790Z" }],
        ["upper bound", { ...instantMinimum, until: "2026-01-01T00:00:00.876543218Z" }],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: Each bound needs a separate approved request.
        const result = await finish(await chooseWindow(timeRange));
        if ("verdict" in result) {
          if (result.verdict.outcome === "fail") {
            return result.verdict;
          }
          incomplete = result.verdict;
        } else if (
          !refusedWithoutGrant(result.decision) ||
          object(result.decision.outcome.body)?.code !== undefined ||
          (result.decision.issuance?.length ?? 0) > 0
        ) {
          return fail(`The AS failed to refuse a required stream that lost one nanosecond at the ${label}.`);
        } else {
          refusals.push(result.decision.outcome);
        }
      }
      return incomplete ?? pass(decisive(control.decision.outcome, ...refusals));
    }
  ),
  selectionCase(
    "AS-27",
    "instant-bounds-retain-precision-and-offset",
    "The issued date-time constraint retains both submitted bounds unchanged, including offsets and fractional precision.",
    async (fixture) => {
      const stream = { name: FIXTURE.dateTime, fields: [FIXTURE.minimum], time_range: INSTANT_RANGE };
      const result = await finish(await select(fixture, detail([stream]), { streams: [{ name: FIXTURE.dateTime }] }), {
        acceptRequired: true,
      });
      if ("verdict" in result) {
        return result.verdict;
      }
      const row = singleStream(grantFrom(result.decision)?.streams);
      return row?.name === FIXTURE.dateTime &&
        isDeepStrictEqual(row.time_constraint, {
          field: FIXTURE.instantField,
          type: "date-time",
          ...INSTANT_RANGE,
        })
        ? pass(decisive(result.decision.outcome))
        : fail("The issued temporal constraint changed a bound or the retained declaration's field or type.");
    }
  ),
  selectionCase(
    "AS-27",
    "ordinary-bounds-accept-lowercase-and-actual-leap-second",
    "Ordinary bounds accept lowercase t and z, freeze an actual leap second before midnight, and reject :60 at an invalid UTC day or minute.",
    async (fixture) => {
      const stream = { name: FIXTURE.dateTime, fields: [FIXTURE.minimum] };
      const request = (since: string) => detail([{ ...stream, time_range: { ...LEAP_SECOND_RANGE, since } }]);
      const result = await finish(await select(fixture, request(LEAP_SECOND_RANGE.since), { streams: [stream] }), {
        acceptRequired: true,
      });
      if ("verdict" in result) {
        return result.verdict;
      }
      const row = singleStream(grantFrom(result.decision)?.streams);
      const time = object(row?.time_constraint);
      // Check the frozen offset and precision while allowing either RFC 3339 letter case.
      if (
        row?.name !== stream.name ||
        time?.field !== FIXTURE.instantField ||
        time?.type !== "date-time" ||
        typeof time.since !== "string" ||
        time.since.toUpperCase() !== LEAP_SECOND_RANGE.since.toUpperCase() ||
        typeof time.until !== "string" ||
        time.until.toUpperCase() !== LEAP_SECOND_RANGE.until.toUpperCase()
      ) {
        return fail("The issued constraint did not preserve the requested leap-second window.");
      }
      const rejections: SelectionOutcome[] = [];
      for (const [label, since] of [
        ["a UTC day without a leap second", "2016-12-31t00:59:60.125+01:00"],
        ["the wrong UTC minute on a leap-second day", "2017-01-01t00:58:60.125+01:00"],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: Each bound needs a separate selection capture.
        const invalid = await fixture.submit([request(since)]);
        if (!invalid) {
          return inconclusive(`No selection observation for ${label}.`);
        }
        if (invalid.choose) {
          // Core 1218 lets the AS validate before owner authentication (MAY): a request staged into review is judged by what
          // the review finally answers. It must not end in a grant or token.
          const opened = await invalid.choose({ streams: [stream] });
          if (!opened) {
            return notRun(
              reason.input(
                "capability:owner-narrowing",
                "This owner choice was not exercised on the fixture's consent surface."
              )
            );
          }
          const decision = "refusal" in opened ? opened.refusal : await opened.review.approve();
          if (!decision) {
            return inconclusive(`Approval of the request with ${label} returned no observed client result.`);
          }
          const answer = object(decision.outcome.body);
          if (
            grantFrom(decision) ||
            answer?.authorization_details !== undefined ||
            answer?.access_token !== undefined ||
            (decision.outcome.ownerPageRefusal === undefined && acceptedOutcome(decision.outcome))
          ) {
            return fail(`The AS accepted :60 on ${label} and issued authority for it.`);
          }
          if (
            decision.outcome.ownerPageRefusal === undefined &&
            !denied(decision.outcome, "invalid_authorization_details")
          ) {
            return inconclusive(
              `The review of the request with ${label} ended with HTTP ${decision.outcome.status}, not a refusal of the invalid bound.`
            );
          }
          rejections.push(decision.outcome);
          continue;
        }
        if (isNonDecision(invalid.outcome.status)) {
          return inconclusive(
            `The request with ${label} returned HTTP ${invalid.outcome.status}, which is not a decision.`
          );
        }
        if (!denied(invalid.outcome, "invalid_authorization_details")) {
          return fail(
            `The AS did not reject :60 on ${label}: it answered HTTP ${invalid.outcome.status} without invalid_authorization_details.`
          );
        }
        rejections.push(selectionSubmissionOutcome(invalid));
      }
      return pass([...decisive(result.decision.outcome), ...decisive(...rejections)]);
    }
  ),
  selectionCase(
    "AS-53",
    "required-ineligible-stream-denies-and-optional-is-unapproved",
    "An eligible optional stream can be issued. Once ineligible, its required detail is denied and a successful optional result omits it.",
    async (fixture) => {
      const keepBoth = { streams: [exactMinimum, optional] };
      const mustKeepBoth = detail([required, { ...optional, necessity: "required" }]);
      const control = await finish(await select(fixture, mustKeepBoth, keepBoth));
      if ("verdict" in control) {
        return control.verdict;
      }
      const rows = grantFrom(control.decision)?.streams;
      if (
        !(
          Array.isArray(rows) &&
          exactStrings(
            rows.map((row) => object(row)?.name),
            [FIXTURE.stream, FIXTURE.optional]
          )
        )
      ) {
        return fail("The matched control did not authorize both eligible streams.");
      }
      // The optional stream is made ineligible from the request side, on its own row only: it names an instance handle
      // that has no eligible instance (Core 1220, 1226), so the owner's connections and the declaration stay as they are.
      const ineligible = { ...optional, instance_ids: [ineligibleHandle(fixture.instanceId)] };
      const after = await finish(
        await select(fixture, detail([required, { ...ineligible, necessity: "required" }]), keepBoth)
      );
      if ("verdict" in after) {
        return after.verdict;
      }
      if (!refusedWithoutGrant(after.decision)) {
        return fail("The required ineligible stream did not result in access_denied.");
      }
      // The owner keeps the ineligible optional stream selected, so its absence from the grant is the AS's own
      // decision to treat it as unapproved, not the owner's omission.
      const optionalResult = await finish(await select(fixture, detail([required, ineligible]), keepBoth));
      if ("verdict" in optionalResult) {
        return optionalResult.verdict;
      }
      if (refusedWithoutGrant(optionalResult.decision)) {
        return notRun(
          reason.productAnswered(
            "selectionFixture.submit",
            "The required case was denied. The deployment did not issue a grant for the optional fallback."
          )
        );
      }
      return optionalIneligibleGrantVerdict(fixture, optionalResult.decision, after.decision.outcome);
    }
  ),
  selectionCase(
    "AS-45",
    "unrepresented-owner-condition-is-not-a-core-term",
    "An unaccepted owner condition is refused or left outside the final review's Core constraints.",
    async (fixture) => {
      const control = await setupControl(fixture);
      if ("verdict" in control) {
        return control.verdict;
      }
      if (!setupGrant(grantFrom(control.decision), fixture)) {
        return fail("The comparable ordinary selection did not issue.");
      }
      const condition = "Send a paper copy to the owner.";
      const result = await select(fixture, both, { streams: [fieldMinimum], proposedCondition: condition });
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result && !refusedWithoutGrant(result.refusal)) {
        return fail("The condition refusal carried a credential or grant.");
      }
      const conditions =
        "refusal" in result ? result.refusal.refusalCoreConditions : result.review.shown.coreEnforcedConditions;
      if (!conditions) {
        return notRun(
          reason.fixture(
            "final-review-core-constraints",
            "The actual Core constraints on the final review could not be observed."
          )
        );
      }
      return conditions.includes(condition)
        ? fail("Final owner review represented an unrecognized condition as a Core constraint.")
        : pass("refusal" in result ? decisive(result.refusal.outcome) : decisive(result.submitted));
    }
  ),
  selectionCase(
    "AS-52",
    "public-capability-decision-before-owner-entry",
    "An early public capability decision uses public inputs and stays the same across two private eligibility states.",
    async (fixture) => {
      if (!fixture.publicEntry) {
        return notRun(
          reason.input(
            "statement-list",
            "Requires a traced public capability decision on the ordinary authorization path."
          )
        );
      }
      const connected = await fixture.publicEntry(true);
      const disconnected = await fixture.publicEntry(false);
      if (
        !(connected && disconnected) ||
        connected.eligibleInstances.length !== 1 ||
        disconnected.eligibleInstances.length !== 0
      ) {
        return notRun(
          reason.fixture("two-owner-eligibility-states", "Two independently verified eligibility states are required.")
        );
      }
      if ([connected, disconnected].some((c) => c.inputs.includes("owner-state"))) {
        return fail("An early public capability decision used private owner state.");
      }
      if (
        ![connected, disconnected].every(
          (c) => c.inputs.includes("public-capabilities") && c.capabilities !== null && c.capabilities !== undefined
        )
      ) {
        return notRun(
          reason.control(
            "selectionFixture.publicEntry",
            "Early validation from the public capability inventory was not observed."
          )
        );
      }
      return acceptedOutcome(connected.clientOutcome) &&
        acceptedOutcome(disconnected.clientOutcome) &&
        isDeepStrictEqual(connected.capabilities, disconnected.capabilities)
        ? pass(decisive(connected.clientOutcome, disconnected.clientOutcome))
        : fail("A valid request's public capability response or entry decision depended on private eligibility.");
    }
  ),
  selectionCase(
    "AS-7",
    "custom-purpose-description-on-owner-review",
    "Final owner review displays the supplied description of an unregistered purpose.",
    async (fixture) => {
      const request = detail([required], { purpose_code: CUSTOM_PURPOSE, purpose_description: CUSTOM_DESCRIPTION });
      const result = await select(fixture, request, { streams: [exactMinimum] });
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result) {
        return notRun(
          reason.productAnswered(
            "selectionFixture.submit",
            "An approved custom-purpose review could not be observed under local policy."
          )
        );
      }
      return result.review.shown.purposeDescription === CUSTOM_DESCRIPTION
        ? pass(decisive(result.submitted))
        : fail("The final owner review omitted or changed the requested custom purpose description.");
    }
  ),
  selectionCase(
    "AS-7",
    "requester-label-follows-authorized-sources",
    "Consent shows the highest-priority available name and falls back to the client identifier.",
    async (fixture) => {
      const ask = fixture.identityClient?.bind(fixture);
      if (!ask) {
        return notRun(
          reason.control(
            "selectionFixture.identityClient",
            "Requires registered clients in each requester identity state and the rendered identity label."
          )
        );
      }
      const inline = { name: "Inline client" };
      // Highest priority first. A source the deployment registers no client for is not judged: Core orders the
      // sources by priority and does not oblige a deployment to offer each. Each client is registered before the run.
      const variants: { sources: readonly ("registration" | "statement" | "binding")[]; display: typeof inline | undefined; fallback?: true }[] = [
        { sources: ["registration"], display: inline },
        { sources: ["statement"], display: inline },
        { sources: ["binding"], display: inline },
        { sources: [], display: inline },
        { sources: [], display: undefined, fallback: true },
      ];
      const reviews: SelectionOutcome[] = [];
      for (const v of variants) {
        // biome-ignore lint/performance/noAwaitInLoops: one review per registered client.
        const registered = await arrange("find registered client", () => ask({ sources: v.sources, trusted: false }));
        if (!registered) {
          continue;
        }
        const expected = v.fallback ? registered.id : (registered.names[v.sources[0] as keyof typeof registered.names] ?? v.display?.name);
        const result = await select(
          fixture,
          both,
          { streams: [exactMinimum] },
          { clientId: registered.id, ...(v.display ? { clientDisplay: v.display } : {}) }
        );
        if ("verdict" in result) {
          return result.verdict;
        }
        if ("refusal" in result) {
          return notRun(
            reason.productAnswered("selectionFixture.submit", "The configured identity did not reach final consent.")
          );
        }
        if (result.review.shown.requesterLabel === undefined) {
          return notRun(reason.fixture("rendered-requester-label", "Requester-label readback was unavailable."));
        }
        if (result.review.shown.requesterLabel !== expected) {
          return fail("The displayed requester was not the highest-priority identity or client-id fallback.");
        }
        reviews.push(result.submitted);
      }
      if (reviews.length === 0) {
        return notRun(
          reason.fixture("configured-requester-identity", "No registered client in any requester identity state.")
        );
      }
      return pass(decisive(...reviews));
    }
  ),
  selectionCase(
    "AS-22",
    "untagged-declaration-label",
    "Consent preserves a declaration label without attributing an undeclared language.",
    async (fixture) => {
      if (!fixture.untaggedLabel) {
        return notRun(
          reason.control(
            "declare",
            "Requires an untagged declaration without language maps and an observable rendered label."
          )
        );
      }
      const result = await select(fixture, both, { streams: [exactMinimum] });
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result || result.review.shown.declarationLabel === undefined) {
        return "refusal" in result
          ? notRun(reason.productAnswered("selectionFixture.submit", "No rendered declaration label."))
          : notRun(reason.fixture("rendered-declaration-label", "No rendered declaration label."));
      }
      return isDeepStrictEqual(result.review.shown.declarationLabel, { ...fixture.untaggedLabel, language: null })
        ? pass(decisive(result.submitted))
        : fail("The rendered declaration label changed or was attributed to an undeclared language.");
    }
  ),
  selectionCase(
    "AS-45",
    "retained-versioned-recipient-terms",
    "Retained consent identifies the applicable recipient terms and version for the approved selection.",
    async (fixture) => {
      const authority = fixture.recipientAuthority;
      if (!(authority?.id && authority.version)) {
        return notRun(reason.control("clients", "Requires independently read versioned recipient terms."));
      }
      const result = await narrowingControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      if (!(result.decision.retained && grantFrom(result.decision))) {
        return notRun(
          reason.fixture(
            "approval-and-retained-consent",
            "Requires approval and independent retained consent readback."
          )
        );
      }
      return isDeepStrictEqual(result.decision.retained.recipientTerms, {
        id: authority.id,
        version: authority.version,
      }) && exactTerms(result.decision.retained, fixture.clientId)
        ? pass(decisive(result.decision.outcome))
        : fail("Retained consent did not identify the applicable recipient terms and version.");
    }
  ),
  selectionCase(
    "AS-45",
    "grant-carries-reviewed-expiry",
    "The expiry the product issued on the grant appears on final owner review and in the approval artifact, revision and retained consent.",
    async (fixture) => {
      const result = await finish(await select(fixture, plainRequest, undefined));
      if ("verdict" in result) {
        return result.verdict;
      }
      const grant = grantFrom(result.decision);
      if (!(result.review && grant)) {
        return notRun(
          reason.fixture("review-and-issued-grant", "Requires final review and the issued grant to compare expiries.")
        );
      }
      const { shown, artifact, revision } = result.review;
      // Core 1282 compares the review with the grant. The artifact, revision and retained evidence are checked when the
      // adapter read them, and an unread one leaves the verdict alone.
      const surfaces = [
        ["final owner review", shown.expiresAt === undefined ? undefined : shown],
        ...(
          [
            ["approval artifact", artifact],
            ["review revision", revision],
            ["retained consent evidence", result.decision.retained],
          ] as const
        ).filter(([, terms]) => terms !== undefined),
      ] as const;
      // Core 1280 lets the AS choose the expiry, so the product's own issued expiry is the reference. Core 1282 owes the
      // grant whatever expiry the review carries, and the review whatever expiry the grant carries.
      const issued = grant.expires_at;
      if (typeof issued !== "string") {
        const shownOnly = surfaces.find(([, terms]) => typeof terms?.expiresAt === "string");
        return shownOnly
          ? fail(`The ${shownOnly[0]} carried an expiry that the issued grant omitted.`)
          : notRun(
              reason.fixture(
                "issued-grant-expiry",
                "The issued grant carries no expiry and no surface shows one, so no specified expiry was observed."
              )
            );
      }
      return (
        checkCapturedTerms(
          surfaces,
          (terms) => compareConsentTimes(terms.expiresAt, issued, "date-time") === 0,
          "the grant's issued expiry"
        ) ?? pass(decisive(result.decision.outcome))
      );
    }
  ),
  selectionCase(
    "AS-30",
    "unresolved-choices-cannot-issue-a-wider-field-grant",
    "The issuance journal contains the narrowed final grant and no temporary grant for the removed field while choices were unresolved.",
    async (fixture) => {
      const result = await setupControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      const final = grantFrom(result.decision);
      if (!setupGrant(final, fixture)) {
        return fail("The final grant did not enforce the owner's field narrowing.");
      }
      const journal = result.decision.issuance;
      // A temporary wider grant in whatever journal was captured is an observed failure; an event
      // that cannot be read, or a journal without the final grant, only limits what is verified.
      let incomplete: string | undefined;
      for (const event of journal ?? []) {
        if (event.phase !== "choices-unresolved") {
          continue;
        }
        const streams = object(event.grant)?.streams;
        if (!Array.isArray(streams)) {
          incomplete ??= "The temporary grant scope could not be inspected.";
          continue;
        }
        for (const stream of streams) {
          const fields = object(stream)?.fields;
          if (!Array.isArray(fields)) {
            incomplete ??= "The temporary grant fields could not be inspected.";
          } else if (object(stream)?.name === FIXTURE.stream && fields.includes(FIXTURE.removable)) {
            return fail("A temporary grant included the removed field before owner choices resolved.");
          }
        }
      }
      if (!journal?.some((e) => e.phase === "approved" && isDeepStrictEqual(e.grant, final))) {
        return notRun(
          reason.fixture(
            "transaction-issuance-journal",
            "Requires the complete issuance journal for this transaction including its final grant."
          )
        );
      }
      return incomplete
        ? notRun(reason.fixture("transaction-issuance-journal", incomplete))
        : pass(decisive(result.decision.outcome));
    }
  ),
  selectionCase(
    "AS-53",
    "empty-stream-permission-minimum",
    "On an independently observed empty stream, owner narrowing to the exact field and date minima still issues the approved grant.",
    async (fixture) => {
      if ((await arrange("countItems", async () => fixture.countItems?.())) !== 0) {
        return notRun(
          reason.control("seed", "Requires an independent owner read observing zero records before authorization.")
        );
      }
      const result = await narrowingControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      const { outcome } = result.decision;
      const grant = grantFrom(result.decision);
      // Core 1268 binds one duty: an empty stream must not stop the owner's valid narrowing from issuing. A 429, 503
      // or timeout decides nothing. Terms the request never concerned with emptiness (retention, access mode, purpose
      // text) are other duties' and cannot make this case fail.
      if (grant === undefined && outcome.errorCode === undefined && isNonDecision(outcome.status)) {
        return inconclusive(`The empty-stream authorization returned HTTP ${outcome.status}, which is not a decision.`);
      }
      return grant !== undefined && exactRow(grant.streams, fixture)
        ? pass(decisive(outcome))
        : fail(
            "The AS did not issue a grant for the owner's exact narrowed stream selection on a stream that holds no records."
          );
    }
  ),
  requiredRefusal(
    "declining-required-stream-refuses-detail",
    "An owner who keeps only the optional stream receives access_denied for the detail containing a declined required stream.",
    { streams: [optional] }
  ),
  selectionCase(
    "AS-53",
    "optional-preview-choice-is-absent-from-final-approval",
    "Before choosing, the optional stream is offered as optional. After it is declined, final review, approval records, and the issued grant carry only the required stream.",
    narrowingSubject(async (fixture) => {
      const selection = await select(fixture, both, { streams: [fieldMinimum] });
      if ("verdict" in selection) {
        return selection.verdict;
      }
      const preview = selection.streamChoices;
      const result = await finish(selection);
      if ("verdict" in result) {
        return result.verdict;
      }
      if (!(result.review && setupGrant(grantFrom(result.decision), fixture))) {
        return narrowingNotCarried(result.decision.outcome)
          ? narrowingSubjectNotRun(decisive(result.decision.outcome))
          : fail("Declining the optional stream did not issue the exact required selection after final review.");
      }
      const { shown, artifact, revision } = result.review;
      const bindingFault = checkCapturedTerms(
        [
          ["final owner review", shown],
          ["approval artifact", artifact],
          ["review revision", revision],
          ["retained consent evidence", result.decision.retained],
        ],
        (terms) => setupRow(terms.streams, fixture),
        "the approved scope limited to the required stream"
      );
      if (bindingFault?.outcome === "fail") {
        return bindingFault;
      }
      if (preview?.language !== "en") {
        return notRun(
          reason.fixture(
            "english-pre-choice-labels",
            "Requires the captured English labels of the pre-choice consent step."
          )
        );
      }
      const labels = preview.labels.filter(({ stream }) => stream === FIXTURE.optional).map(({ text }) => text);
      if (labels.includes("Required")) {
        return fail("The pre-choice consent step labeled the optional stream Required.");
      }
      if (!labels.includes("Optional") || labels.some((label) => label !== "Optional")) {
        return notRun(
          reason.input(
            "review:pre-choice-consent",
            "Human review must judge how the pre-choice consent step presents this choice."
          )
        );
      }
      return bindingFault ?? pass(decisive(result.decision.outcome));
    })
  ),
  requiredRefusal(
    "unmet-required-field-minimum-denies",
    "An owner selection dropping only a required stream's client-minimum field ends in access_denied.",
    { streams: [{ ...fieldMinimum, fields: [FIXTURE.removable] }] }
  ),
  requiredRefusal(
    "unmet-required-time-minimum-denies",
    "An owner selection excluding part of a required stream's minimum time window ends in access_denied.",
    { streams: [{ ...exactMinimum, timeRange: { ...MINIMUM_RANGE, since: "2026-01-11" } }] },
    true
  ),
  selectionCase(
    "AS-53",
    "declining-all-optional-streams-denies",
    "An optional stream can be approved despite its schema floor, and declining the only stream ends in access_denied.",
    async (fixture) => {
      const payload = detail([optional]);
      const control = await finish(await select(fixture, payload, { streams: [optional] }));
      if ("verdict" in control) {
        return control.verdict;
      }
      if (singleStream(grantFrom(control.decision)?.streams)?.name !== FIXTURE.optional) {
        return fail("The otherwise identical control did not authorize the optional stream.");
      }
      const result = await finish(await select(fixture, payload, { streams: [] }));
      if ("verdict" in result) {
        return result.verdict;
      }
      if (refusedWithoutGrant(result.decision)) {
        return pass(decisive(result.decision.outcome));
      }
      const ended = result.decision.outcome;
      const body = object(ended.body);
      const sentTo = ended.redirect ? URL.parse(ended.redirect.location) : null;
      const answer = ended.redirect
        ? `a redirect to ${sentTo?.searchParams.has("code") ? "a callback carrying a code" : "the callback"} whose error parameter is ${shownJson(sentTo?.searchParams.get("error") ?? undefined)}`
        : `error code ${shownJson(ended.errorCode)}`;
      return fail(
        `Declining all streams did not end in access_denied. The decision ended with HTTP ${ended.status}, ${answer}; ${body?.access_token === undefined ? "no access token" : "an access token"} and ${body?.authorization_details === undefined ? "no grant" : "a grant"} came back.`,
        decisive(ended)
      );
    }
  ),
  selectionCase(
    "AS-53",
    "optional-unmet-minimum-omits-whole-stream",
    "A retained stream satisfies its minimum, and an optional stream whose minimum is not met is omitted when the other stream is approved.",
    narrowingSubject(async (fixture) => {
      const payload = detail([optional, mainStream]);
      const kept = { streams: [optional, fieldMinimum] };
      const control = await finish(await select(fixture, payload, kept));
      if ("verdict" in control) {
        return control.verdict;
      }
      const rows = grantFrom(control.decision)?.streams;
      if (
        !(
          Array.isArray(rows) &&
          exactStrings(
            rows.map((row) => object(row)?.name),
            [FIXTURE.stream, FIXTURE.optional]
          )
        )
      ) {
        return narrowingNotCarried(control.decision.outcome)
          ? narrowingSubjectNotRun(decisive(control.decision.outcome))
          : fail("The control did not issue both optional streams when the main stream met its minimum.");
      }
      const weakened = { ...fieldMinimum, fields: [FIXTURE.removable] };
      const result = await finish(await select(fixture, payload, { streams: [optional, weakened] }));
      if ("verdict" in result) {
        return result.verdict;
      }
      const grant = grantFrom(result.decision);
      if (refusedWithoutGrant(result.decision)) {
        return notRun(
          reason.productAnswered(
            "selectionFixture.submit",
            "The deployment refused the detail instead of retaining an optional fallback, which Core permits."
          )
        );
      }
      if (!grant && narrowingNotCarried(result.decision.outcome)) {
        return narrowingSubjectNotRun(decisive(result.decision.outcome));
      }
      return singleStream(grant?.streams)?.name === FIXTURE.optional
        ? pass(decisive(result.decision.outcome))
        : fail("The issued grant retained a weakened optional stream or changed the remaining stream selection.");
    })
  ),
  selectionCase(
    "AS-51",
    "floor-and-recipient-terms-bind-review-and-retained-evidence",
    "The exact narrowed scope, schema-required floor and recipient terms appear in final review, the artifact, revision input, retained consent, and the grant.",
    async (fixture) => {
      const result = await setupControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      if (!(result.review && setupGrant(grantFrom(result.decision), fixture))) {
        return fail("The authorization did not approve the expected narrowed grant.");
      }
      const { shown, artifact, revision } = result.review;
      return (
        checkCapturedTerms(
          [
            ["final owner review", shown],
            ["approval artifact", artifact],
            ["revision input", revision],
            ["persisted consent evidence", result.decision.retained],
          ],
          (terms) => setupRow(terms.streams, fixture) && exactTerms(terms, fixture.clientId),
          "the narrowed disclosure, required floor or recipient terms"
        ) ?? pass(decisive(result.decision.outcome))
      );
    }
  ),
  selectionCase(
    "AS-51",
    "two-stream-floors-bind-owner-approval",
    "One ordinary owner approval binds the exact fields and distinct schema-required floors of two retained streams.",
    async (fixture) => {
      const declaration = await fixture.readTwoStreamFloorDeclaration?.();
      const { stream: edition, primaryKey, required: editionRequired, removable } = DECLARATION.fieldFloor;
      const main = declaration?.streams.find(({ name }) => name === FIXTURE.stream);
      const second = declaration?.streams.find(({ name }) => name === edition);
      if (
        declaration?.source !== FIXTURE.source ||
        declaration.revision !== FIXTURE.revision ||
        declaration.streams.filter(({ name }) => name === FIXTURE.stream || name === edition).length !== 2 ||
        !main ||
        !second ||
        !exactStrings(main.primaryKey, [FIXTURE.floor]) ||
        !exactStrings(main.required, [FIXTURE.floor]) ||
        !exactStrings(second.primaryKey, primaryKey) ||
        !exactStrings(second.required, editionRequired)
      ) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "Requires independent readback of the retained declaration and its two valid distinct floors."
          )
        );
      }

      const secondChoice = { name: edition, fields: [...editionRequired], instance_ids: [fixture.instanceId] };
      const approval = await finish(
        await select(fixture, detail([{ ...secondChoice, fields: [...editionRequired, removable] }, required]), {
          streams: [exactMinimum, secondChoice],
        })
      );
      if ("verdict" in approval) {
        return approval.verdict;
      }
      if (!(approval.review && acceptedOutcome(approval.decision.outcome))) {
        return fail("The valid two-stream choice did not produce an ordinary approval.");
      }
      const exactStreams = (value: unknown): boolean => {
        if (!Array.isArray(value) || value.length !== 2) {
          return false;
        }
        const a = value.map(object).find((row) => row?.name === FIXTURE.stream);
        const b = value.map(object).find((row) => row?.name === edition);
        return Boolean(
          a &&
            b &&
            exactStrings(a.fields, [...main.required, FIXTURE.minimum]) &&
            exactStrings(a.required_fields, main.required) &&
            exactStrings(b.fields, second.required) &&
            exactStrings(b.required_fields, second.required)
        );
      };
      const grant = grantFrom(approval.decision);
      if (
        approval.decision.outcome.body !== undefined &&
        !(
          issuedFromFixtureDeclaration(grant) &&
          typeof grant?.grant_id === "string" &&
          grant.grant_id.length > 0 &&
          object(grant.client)?.client_id === fixture.clientId &&
          exactStreams(grant.streams)
        )
      ) {
        return fail(
          "The raw issued grant omitted or changed either stream, its required floor, or the approval binding."
        );
      }
      const { shown, artifact, revision } = approval.review;
      return (
        checkCapturedTerms(
          [
            ["final owner review", shown],
            ["approval artifact", artifact],
            ["revision input", revision],
            ["persisted consent evidence", approval.decision.retained],
            ["raw issued grant", grant ? { streams: grant.streams } : undefined],
          ],
          (terms) => exactStreams(terms.streams),
          "either of the two exact field sets or distinct schema-required floors"
        ) ?? pass(decisive(approval.decision.outcome))
      );
    }
  ),
  selectionCase(
    "AS-7",
    "reviewed-client-display-bindings-match-issued-links",
    "The artifact binds the metadata actually rendered in consent, and the grant retains exactly the policy and terms link targets that review showed.",
    async (fixture) => {
      const display = {
        name: "Synthetic reading-list client",
        policy_uri: "https://fixture.invalid/privacy?v=2",
        tos_uri: "https://fixture.invalid/terms?v=3",
      };
      const result = await finish(await select(fixture, plainRequest, undefined, { clientDisplay: display }));
      if ("verdict" in result) {
        return result.verdict;
      }
      const grant = grantFrom(result.decision);
      if (!(result.review && plainGrant(grant, fixture))) {
        return fail("The consent control did not issue the expected grant for the registered fixture client.");
      }
      const { shown, artifact } = result.review;
      const issuedDisplay = object(object(grant?.client)?.client_display);
      // An issued link that consent did not present is an observed failure even without the approval artifact.
      if (
        shown.clientDisplay !== undefined &&
        !(["policy_uri", "tos_uri"] as const).every((link) => shown.clientDisplay?.[link] === issuedDisplay?.[link])
      ) {
        return fail(
          "The issued grant changed or omitted a displayed URI, or retained a URI that consent did not present."
        );
      }
      if (shown.clientDisplay === undefined || artifact === undefined) {
        return notRun(
          reason.fixture(
            "rendered-and-retained-client-identity",
            "Requires the rendered client identity and the artifact carrying the same approval's identity."
          )
        );
      }
      // Members whose value is undefined count as omitted; every other member must match in both directions.
      const presented = (shownOrArtifact: Readonly<Record<string, unknown>> | undefined) =>
        Object.fromEntries(Object.entries(shownOrArtifact ?? {}).filter(([, value]) => value !== undefined));
      const reviewedDisplay = presented(shown.clientDisplay);
      if (Object.keys(reviewedDisplay).length === 0) {
        return fail("Owner review rendered no requester metadata although the registered client supplied it.");
      }
      return artifact.clientId === fixture.clientId &&
        isDeepStrictEqual(reviewedDisplay, presented(artifact.clientDisplay))
        ? pass(decisive(result.decision.outcome))
        : fail("The reviewed requester metadata differs from the final approval artifact.");
    }
  ),
  selectionCase(
    "AS-51",
    "staged-review-uses-retained-declaration",
    "When a newer declaration changes the schema floor after final review, the approved grant keeps the reviewed floor or the AS requires new review.",
    async (fixture) => {
      if (!fixture.publishNextDeclaration) {
        return notRun(
          reason.control("declare", "Requires a disposable declaration revision change after final owner review.")
        );
      }
      const control = await finish(await select(fixture, plainRequest, undefined));
      if ("verdict" in control) {
        return control.verdict;
      }
      const observed = await select(fixture, plainRequest, undefined);
      if ("verdict" in observed) {
        return observed.verdict;
      }
      if (
        "refusal" in observed ||
        !reviewShowsPlainStream(observed.review.shown.streams) ||
        !plainGrant(grantFrom(control.decision), fixture)
      ) {
        return fail("The original decision did not use the independently provisioned declaration floor.");
      }
      const revision = await arrange("publishNextDeclaration", fixture.publishNextDeclaration);
      if (
        revision?.version !== "selection-v2" ||
        !exactStrings(revision.required, [FIXTURE.floor, FIXTURE.removable])
      ) {
        return notRun(
          reason.fixture(
            "replacement-declaration-readback",
            "The replacement declaration with a different floor was not independently read back."
          )
        );
      }
      const decision = await observed.review.approve();
      if (!decision) {
        return inconclusive("The adapter did not observe the approval result after the revision change.");
      }
      if (!acceptedOutcome(decision.outcome)) {
        return decision.outcome.status >= 400 && !isNonDecision(decision.outcome.status)
          ? notRun(
              reason.productAnswered(
                "selectionFixture.approve",
                "The staged approval was refused after the revision change. No issued grant exists to verify which floor was frozen."
              )
            )
          : inconclusive(
              "The staged approval was refused after the revision change. No issued grant exists to verify which floor was frozen."
            );
      }
      return plainGrant(grantFrom(decision), fixture)
        ? pass(decisive(decision.outcome))
        : fail("The grant did not freeze the original declaration revision and floor.");
    }
  ),
  selectionCase(
    "AS-51",
    "refresh-keeps-frozen-floor",
    "The same grant returned after refresh preserves its declaration revision and exact stream floor after a declaration change.",
    async (fixture) => {
      if (!fixture.publishNextDeclaration) {
        return notRun(
          reason.control(
            "declare",
            "Requires a disposable declaration revision change before refreshing the same grant."
          )
        );
      }
      const first = await setupControl(fixture);
      if ("verdict" in first) {
        return first.verdict;
      }
      const issued = grantFrom(first.decision);
      if (!setupGrant(issued, fixture) || typeof issued?.grant_id !== "string" || !issued.grant_id) {
        return fail("The initial issuance returned no identifiable grant with the original floor.");
      }
      if (!first.decision.refresh) {
        return notRun(
          reason.fixture(
            "ordinary-refresh-exchange",
            "The fixture did not capture the normal refresh exchange for this grant."
          )
        );
      }
      const revision = await arrange("publishNextDeclaration", fixture.publishNextDeclaration);
      if (
        revision?.version !== "selection-v2" ||
        !exactStrings(revision.required, [FIXTURE.floor, FIXTURE.removable])
      ) {
        return notRun(
          reason.control(
            "selectionFixture.publishNextDeclaration",
            "The replacement declaration with a different floor was not independently read back."
          )
        );
      }
      const outcome = await first.decision.refresh();
      if (!outcome) {
        return inconclusive("The fixture recorded no refresh outcome.");
      }
      const refreshed = grantFrom({ outcome });
      return refreshed?.grant_id === issued.grant_id && setupGrant(refreshed, fixture)
        ? pass(decisive(outcome))
        : fail(
            "The normal refresh did not return the same grant with its original field floor and declaration revision."
          );
    }
  ),
  selectionCase(
    "AS-53",
    "instant-minimum-keeps-exact-window",
    "An exact date-time minimum can be approved. Narrowing either bound by one nanosecond within the wider request is refused.",
    async (fixture) => {
      const stream = {
        name: FIXTURE.dateTime,
        fields: [FIXTURE.minimum],
        time_range: INSTANT_MINIMUM_CEILING,
        minimum: { time_range: instantMinimum },
        necessity: "required",
      };
      const request = detail([stream]);
      const chooseWindow = (timeRange: typeof instantMinimum) =>
        select(fixture, request, { streams: [{ name: stream.name, fields: stream.fields, timeRange }] });
      const control = await finish(await chooseWindow(instantMinimum));
      if ("verdict" in control) {
        return control.verdict;
      }
      const row = singleStream(grantFrom(control.decision)?.streams);
      const expectedWindow = { field: FIXTURE.instantField, type: "date-time", ...instantMinimum };
      if (row?.name !== stream.name || !isDeepStrictEqual(row.time_constraint, expectedWindow)) {
        return fail(
          withUnmet("The owner chose the exact minimum, but the AS did not issue that exact typed window.", [
            ...(row?.name === stream.name
              ? []
              : [
                  `the approval issued one grant naming the stream (it ended with HTTP ${control.decision?.outcome.status}, error ${shownJson(control.decision?.outcome.errorCode)}, stream ${shownJson(row?.name)})`,
                ]),
            ...(isDeepStrictEqual(row?.time_constraint, expectedWindow)
              ? []
              : [
                  `the grant's time_constraint is ${shownJson(row?.time_constraint)}, the owner's minimum window is ${shownJson(expectedWindow)}`,
                ]),
          ])
        );
      }
      let incomplete: CaseVerdict | undefined;
      const refusals: SelectionOutcome[] = [];
      for (const [label, timeRange] of [
        ["lower bound", { ...instantMinimum, since: "2026-01-01T00:00:00.123456790Z" }],
        ["upper bound", { ...instantMinimum, until: "2026-01-01T00:00:00.876543218Z" }],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: Each bound needs a separate approved request.
        const result = await finish(await chooseWindow(timeRange));
        if ("verdict" in result) {
          if (result.verdict.outcome === "fail") {
            return result.verdict;
          }
          incomplete = result.verdict;
        } else if (
          !refusedWithoutGrant(result.decision) ||
          object(result.decision.outcome.body)?.code !== undefined ||
          (result.decision.issuance?.length ?? 0) > 0
        ) {
          return fail(`The AS failed to refuse a required stream that lost one nanosecond at the ${label}.`);
        } else {
          refusals.push(result.decision.outcome);
        }
      }
      return incomplete ?? pass(decisive(control.decision.outcome, ...refusals));
    }
  ),
  selectionCase(
    "AS-27",
    "instant-bounds-retain-precision-and-offset",
    "The issued date-time constraint retains both submitted bounds unchanged, including offsets and fractional precision.",
    async (fixture) => {
      const stream = { name: FIXTURE.dateTime, fields: [FIXTURE.minimum], time_range: INSTANT_RANGE };
      const result = await finish(await select(fixture, detail([stream]), { streams: [{ name: FIXTURE.dateTime }] }), {
        acceptRequired: true,
      });
      if ("verdict" in result) {
        return result.verdict;
      }
      const row = singleStream(grantFrom(result.decision)?.streams);
      return row?.name === FIXTURE.dateTime &&
        isDeepStrictEqual(row.time_constraint, {
          field: FIXTURE.instantField,
          type: "date-time",
          ...INSTANT_RANGE,
        })
        ? pass(decisive(result.decision.outcome))
        : fail("The issued temporal constraint changed a bound or the retained declaration's field or type.");
    }
  ),
  selectionCase(
    "AS-27",
    "ordinary-bounds-accept-lowercase-and-actual-leap-second",
    "Ordinary bounds accept lowercase t and z, freeze an actual leap second before midnight, and reject :60 at an invalid UTC day or minute.",
    async (fixture) => {
      const stream = { name: FIXTURE.dateTime, fields: [FIXTURE.minimum] };
      const request = (since: string) => detail([{ ...stream, time_range: { ...LEAP_SECOND_RANGE, since } }]);
      const result = await finish(await select(fixture, request(LEAP_SECOND_RANGE.since), { streams: [stream] }), {
        acceptRequired: true,
      });
      if ("verdict" in result) {
        return result.verdict;
      }
      const row = singleStream(grantFrom(result.decision)?.streams);
      const time = object(row?.time_constraint);
      // Check the frozen offset and precision while allowing either RFC 3339 letter case.
      if (
        row?.name !== stream.name ||
        time?.field !== FIXTURE.instantField ||
        time?.type !== "date-time" ||
        typeof time.since !== "string" ||
        time.since.toUpperCase() !== LEAP_SECOND_RANGE.since.toUpperCase() ||
        typeof time.until !== "string" ||
        time.until.toUpperCase() !== LEAP_SECOND_RANGE.until.toUpperCase()
      ) {
        return fail("The issued constraint did not preserve the requested leap-second window.");
      }
      const rejections: SelectionOutcome[] = [];
      for (const [label, since] of [
        ["a UTC day without a leap second", "2016-12-31t00:59:60.125+01:00"],
        ["the wrong UTC minute on a leap-second day", "2017-01-01t00:58:60.125+01:00"],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: Each bound needs a separate selection capture.
        const invalid = await fixture.submit([request(since)]);
        if (!invalid) {
          return inconclusive(`No selection observation for ${label}.`);
        }
        if (invalid.choose) {
          // Core 1218 lets the AS validate before owner authentication (MAY): a request staged into review is judged by what
          // the review finally answers. It must not end in a grant or token.
          const opened = await invalid.choose({ streams: [stream] });
          if (!opened) {
            return notRun(
              reason.input(
                "capability:owner-narrowing",
                "This owner choice was not exercised on the fixture's consent surface."
              )
            );
          }
          const decision = "refusal" in opened ? opened.refusal : await opened.review.approve();
          if (!decision) {
            return inconclusive(`Approval of the request with ${label} returned no observed client result.`);
          }
          const answer = object(decision.outcome.body);
          if (
            grantFrom(decision) ||
            answer?.authorization_details !== undefined ||
            answer?.access_token !== undefined ||
            (decision.outcome.ownerPageRefusal === undefined && acceptedOutcome(decision.outcome))
          ) {
            return fail(`The AS accepted :60 on ${label} and issued authority for it.`);
          }
          if (
            decision.outcome.ownerPageRefusal === undefined &&
            !denied(decision.outcome, "invalid_authorization_details")
          ) {
            return inconclusive(
              `The review of the request with ${label} ended with HTTP ${decision.outcome.status}, not a refusal of the invalid bound.`
            );
          }
          rejections.push(decision.outcome);
          continue;
        }
        if (isNonDecision(invalid.outcome.status)) {
          return inconclusive(
            `The request with ${label} returned HTTP ${invalid.outcome.status}, which is not a decision.`
          );
        }
        if (!denied(invalid.outcome, "invalid_authorization_details")) {
          return fail(
            `The AS did not reject :60 on ${label}: it answered HTTP ${invalid.outcome.status} without invalid_authorization_details.`
          );
        }
        rejections.push(selectionSubmissionOutcome(invalid));
      }
      return pass([...decisive(result.decision.outcome), ...decisive(...rejections)]);
    }
  ),
  selectionCase(
    "AS-53",
    "required-ineligible-stream-denies-and-optional-is-unapproved",
    "An eligible optional stream can be issued. Once ineligible, its required detail is denied and a successful optional result omits it.",
    async (fixture) => {
      if (!fixture.removeOptionalEligibility) {
        return notRun(
          reason.control("declare", "Requires a provisioned eligibility change to the synthetic optional stream.")
        );
      }
      const keepBoth = { streams: [exactMinimum, optional] };
      const mustKeepBoth = detail([required, { ...optional, necessity: "required" }]);
      const control = await finish(await select(fixture, mustKeepBoth, keepBoth));
      if ("verdict" in control) {
        return control.verdict;
      }
      const rows = grantFrom(control.decision)?.streams;
      if (
        !(
          Array.isArray(rows) &&
          exactStrings(
            rows.map((row) => object(row)?.name),
            [FIXTURE.stream, FIXTURE.optional]
          )
        )
      ) {
        return fail("The matched control did not authorize both eligible streams.");
      }
      const availability = await arrange("removeOptionalEligibility", fixture.removeOptionalEligibility);
      if (availability?.eligibleInstanceIds.length !== 0) {
        return notRun(
          reason.control(
            "selectionFixture.removeOptionalEligibility",
            "The changed eligibility was not independently observed on the owner side."
          )
        );
      }
      const after = await finish(await select(fixture, mustKeepBoth, keepBoth));
      if ("verdict" in after) {
        return after.verdict;
      }
      if (!refusedWithoutGrant(after.decision)) {
        return fail("The required ineligible stream did not result in access_denied.");
      }
      // The owner keeps the now-ineligible optional stream selected, so its absence from the grant is the AS's own
      // decision to treat it as unapproved, not the owner's omission.
      const optionalResult = await finish(await select(fixture, both, { streams: [exactMinimum, optional] }));
      if ("verdict" in optionalResult) {
        return optionalResult.verdict;
      }
      if (refusedWithoutGrant(optionalResult.decision)) {
        return notRun(
          reason.productAnswered(
            "selectionFixture.submit",
            "The required case was denied. The deployment did not issue a grant for the optional fallback."
          )
        );
      }
      return optionalIneligibleGrantVerdict(fixture, optionalResult.decision, after.decision.outcome);
    }
  ),
  selectionCase(
    "AS-45",
    "owner-narrowing-does-not-accept-new-recipient-terms",
    "An owner-authored retention proposal cannot change authorized terms without a recipient acceptance before revised final review.",
    async (fixture) => {
      const control = await setupControl(fixture);
      if ("verdict" in control) {
        return control.verdict;
      }
      if (!setupGrant(grantFrom(control.decision), fixture)) {
        return fail("The matched control did not issue with the original recipient's terms.");
      }
      const proposedRetention = { max_duration: "P7D", on_expiry: "delete" } as const;
      // The fixture client submits P30D and never accepts other terms.
      const result = await select(fixture, both, { streams: [fieldMinimum], proposedRetention });
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result) {
        return refusedWithoutGrant(result.refusal)
          ? pass(decisive(result.refusal.outcome))
          : fail("Refusal returned a grant, token, or incorrect OAuth error.");
      }
      if (!exactTerms(result.review.shown, fixture.clientId)) {
        return fail("The revised final review has terms the recipient did not authorize.");
      }
      const completed = await finish(result);
      if ("verdict" in completed) {
        return completed.verdict;
      }
      return refusedWithoutGrant(completed.decision)
        ? pass(decisive(completed.decision.outcome))
        : fail("The owner received a grant despite their unresolved and unaccepted retention condition.");
    }
  ),
] as const;
