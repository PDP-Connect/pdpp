// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { reviewedDeclarationRevision, reviewedDeclarationRevisions } from "./reviewed-declaration-revision.ts";
import { observedDeclarationRevisions } from "../harness/declaration-snapshot-revisions.ts";
import { isDeepStrictEqual } from "node:util";
import type { SelectionOutcome } from "../harness/adapter.ts";
import { unavailableHook } from "../harness/adapter.ts";
import { createHash } from "node:crypto";
import { decidingRun, withExchangeLog } from "../harness/case-exchanges.ts";
import { publishedCode } from "../harness/published-failure.ts";
import { wireTarget } from "../harness/wire-redaction.ts";
import { capturedExchanges, isNonDecision } from "../harness/http.ts";
import { ProductAnswer } from "../harness/product-answer.ts";
import { OwnerPageRefusal, ownerPageNoticeText, type OwnerPageNotice } from "../harness/owner-page-notice.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notApplicable, notRun, pass, suiteError } from "../harness/runner.ts";
import type {
  LockedOwnerControl,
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
import { readDateMeaning, readStatementPeriod } from "./review-temporal-wording.ts";
import { caseReading, maskedText } from "./reading-statement.ts";
import { sampleReviewBounds } from "./consent-review-bounds.ts";
import { compareBeyondControl, mergeHeaderComparisons, needsHeaderControl } from "./authorization-review-privacy.ts";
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
  ORDINARY_INSTANT_RANGE,
  PURPOSE_CODE,
  PURPOSE_DESCRIPTION,
  RETENTION,
  terminalSelectionRefusal,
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

export function retainsAccessModeAfterNarrowing(issued: unknown, requested: unknown): boolean {
  return (requested === "continuous" || requested === "single_use") && issued === requested;
}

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

/**
 * One step of a multi-step record, run so that every exchange it makes is kept as a deciding row. An owner review that
 * answers with a 4xx and shows no review is the product's answer to that step, not an error of the suite: it comes
 * back labelled with the step that produced it, so the verdict can name the step (Core 53, 1220, 1226).
 */
type StepRefusal = { readonly step: string } & (
  | { readonly status: number; readonly code: string | undefined }
  | { readonly notice: OwnerPageNotice }
);
export type Stepped<T> =
  | { readonly value: T }
  | { readonly refused: StepRefusal };

export function stepped<T>(step: string, run: () => Promise<T>): Promise<Stepped<T>> {
  return decidingRun(async (): Promise<Stepped<T>> => {
    try {
      return { value: await run() };
    } catch (error) {
      if (error instanceof OwnerPageRefusal && error.member === "authorization.review") {
        return { refused: { step, notice: error.notice } };
      }
      if (
        error instanceof ProductAnswer &&
        error.member === "authorization.review" &&
        error.status >= 400 &&
        error.status < 500
      ) {
        return { refused: { step, status: error.status, code: error.errorCode } };
      }
      throw error;
    }
  });
}

const refusedText = (refusal: StepRefusal) =>
  "notice" in refusal
    ? `${ownerPageNoticeText(refusal.notice)} at the step "${refusal.step}"`
    : `The owner's review at the step "${refusal.step}" answered HTTP ${refusal.status}${refusal.code ? ` ${refusal.code}` : ""} and showed no review`;

export async function select(
  fixture: SelectionFixture,
  payload: unknown,
  /** Omit to approve the staged review as presented, with no owner narrowing. */
  choice: OwnerSelection | undefined,
  options?: Parameters<SelectionFixture["submit"]>[1],
  undecidedWithoutReview = false,
  /** The case's choice is one the owner's page does not offer: make it on the server's owner route (`chooseRouted`). */
  routed = false
): Promise<
  | (OwnerSelectionResult & {
      readonly streamChoices: StreamChoices | undefined;
      /** The staged submission that opened this owner review. */
      readonly submitted: SelectionOutcome;
    })
  | { readonly verdict: CaseVerdict }
> {
  // This case does not decide what a locked control means, so the target's own `choose` answers: it keeps the fields the page
  // locks as Required and stops only when the owner's choice cannot be made on the page at all.
  const observed = await selectOrLocked(fixture, payload, choice, options, undecidedWithoutReview, false, routed);
  if ("locked" in observed) {
    // A case that does not decide on a locked control cannot carry this owner choice out: the page offers no such control.
    const [first] = observed.locked;
    return {
      verdict: notRun(
        reason.control(
          "owner-page.control",
          `An owner narrowing control for the field ${first?.field} of ${first?.stream} (the page shows it as required)`
        )
      ),
    };
  }
  return observed;
}

/** `select`, except that controls the page locks are returned to the case, which decides what they mean. */
export async function selectOrLocked(
  fixture: SelectionFixture,
  payload: unknown,
  choice: OwnerSelection | undefined,
  options?: Parameters<SelectionFixture["submit"]>[1],
  undecidedWithoutReview = false,
  decidesLock = true,
  routed = false
): Promise<
  | (OwnerSelectionResult & {
      readonly streamChoices: StreamChoices | undefined;
      readonly submitted: SelectionOutcome;
    })
  | { readonly locked: readonly LockedOwnerControl[]; readonly submitted: SelectionOutcome }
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
  if (staged.ownerEntry === "callback" && staged.outcome.redirect) {
    return {
      refusal: { outcome: staged.outcome },
      streamChoices: undefined,
      submitted: selectionSubmissionOutcome(staged),
    } as const;
  }
  if (staged.ownerEntry === "pending") {
    return { verdict: inconclusive("The owner review was refused, but no matched callback was captured.") } as const;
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
      return {
        verdict: undecidedWithoutReview
          ? inconclusive("No owner review or issued grant was observed for the sort-field assessment.")
          : fail("An independently valid selection did not reach owner review."),
      } as const;
    }
    return { verdict: inconclusive("The valid selection produced no decoded owner-review decision.") } as const;
  }
  const { streamChoices } = staged;
  const result = await ((routed ? staged.chooseRouted : undefined) ??
    (decidesLock ? staged.chooseOrLocked : undefined) ??
    staged.choose)(choice);
  if (result && "locked" in result) {
    return { locked: result.locked, submitted: selectionSubmissionOutcome(staged) };
  }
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
            "fail, under review: product page disables Approve for a Core-valid request. The owner page refused approval."
          )
        : inconclusive(
            "The owner page refused approval; neither a grant nor a denial happened."
          ),
    };
  }
  if (decision && [408, 429, 502, 503, 504].includes(decision.outcome.status) && !hasObservedIssuance(decision)) {
    return {
      verdict: inconclusive(
        `The owner's approval was answered HTTP ${decision.outcome.status}, which is not a decision.`,
        decisive(decision.outcome)
      ),
    };
  }
  if (decision?.outcome.status === 409 && decision.outcome.errorCode === "stale_review" && !decision.outcome.ownerTermRefused) {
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

function issuedDeclarationRevision(grant: ReturnType<typeof grantFrom>): string | undefined {
  const value = object(grant?.source_declaration)?.version;
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}
/** Compare against explicit or previously qualified observations; this comparison never learns evidence. */
function issuedFromFixtureDeclaration(grant: ReturnType<typeof grantFrom>, fixture: SelectionFixture, retained?: string): boolean {
  const issued = issuedDeclarationRevision(grant);
  if (object(grant?.source)?.id !== FIXTURE.source || issued === undefined) return false;
  const snapshot = fixture.declarationSnapshot?.() ?? fixture;
  const expected = fixture.declarationRevision ?? observedDeclarationRevisions.get(snapshot) ?? retained;
  if (expected !== undefined && issued !== expected) return false;
  if (retained !== undefined && issued !== retained) return false;
  return true;
}

function rememberFixtureDeclaration(grant: ReturnType<typeof grantFrom>, fixture: SelectionFixture): void {
  const issued = issuedDeclarationRevision(grant);
  const id = grant?.grant_id;
  if (issued === undefined || typeof id !== "string" || !id.trim() || object(grant?.client)?.client_id !== fixture.clientId ||
    !issuedFromFixtureDeclaration(grant, fixture)) return;
  const snapshot = fixture.declarationSnapshot?.() ?? fixture;
  if (!observedDeclarationRevisions.has(snapshot)) observedDeclarationRevisions.set(snapshot, issued);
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
    const [surface] = changed;
    return fail(`The ${surface} omitted or changed ${expectation}.`);
  }
  const unread = captures.find(([, terms]) => terms === undefined);
  return unread
    ? notRun(reason.fixture("independent-selection-readback", `Requires an independent read of the ${unread[0]}.`))
    : undefined;
}

/** The fixture's one connection, by either of its two names: the one the owner's rows serve or the one the kit writes under. */
const isFixtureConnection = (ids: unknown, { instanceId, writtenAs }: SelectionFixture): boolean =>
  exactStrings(ids, [instanceId]) || (writtenAs !== undefined && exactStrings(ids, [writtenAs]));

/**
 * The default compares a row's instance_ids with the stored fixture id: a case that asserts instance exactness stays
 * strict. A case whose duty is not the instance (the grant's handle is only a control) passes `oneInstanceHandle`.
 */
function exactRow(
  value: unknown,
  fixture: SelectionFixture,
  matchesInstanceIds: (ids: unknown) => boolean = (ids) => isFixtureConnection(ids, fixture),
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
    isDeepStrictEqual(withoutMeaning(row.time_constraint), {
      field: FIXTURE.timeField,
      type: "date",
      ...time,
    })
  );
}

/** The consent time field's `meaning` is the label the owner reads beside it, not part of the window the terms state. */
function withoutMeaning(window: unknown): unknown {
  const { meaning: _meaning, ...rest } = object(window) ?? {};
  return object(window) === undefined ? window : rest;
}

function narrowedGrant(
  grant: ReturnType<typeof grantFrom>,
  fixture: SelectionFixture,
  matchesInstanceIds: (value: unknown) => boolean = (ids) => exactStrings(ids, [fixture.instanceId]),
  time: { readonly since: string; readonly until: string } = MINIMUM_RANGE,
  fields?: readonly string[]
): boolean {
  return (
    !!grant &&
    exactRow(grant.streams, fixture, matchesInstanceIds, time, fields) &&
    issuedFromFixtureDeclaration(grant, fixture) &&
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

/**
 * A grant's instance_ids are opaque handles scoped to issuer, subject and client (Core 1398), so the handle a grant holds
 * need not equal the stored fixture id. A grant row is judged by holding one non-empty handle, never by its spelling.
 */
const oneInstanceHandle = (value: unknown) => soleInstanceHandle(value) !== undefined;

function observedOwnerInstance(
  grant: ReturnType<typeof grantFrom>,
  clientId: string,
  bindings: readonly SelectionInstanceBinding[] = [],
  stream: string = FIXTURE.stream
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
          row.stream === stream &&
          row.clientHandle === handle &&
          typeof row.ownerInstanceId === "string" &&
          row.ownerInstanceId.trim().length > 0
      )
      .map(({ ownerInstanceId }) => ownerInstanceId)
  );
  // A competing mapping is inadmissible evidence, not a proven violation.
  return matched.size === 1 ? matched.values().next().value : undefined;
}

/**
 * Check the independently observed binding for this grant. No mapping or
 * conflicting mappings leave the identity unobserved.
 */
export function handleMapsToFixtureInstance(
  grant: ReturnType<typeof grantFrom>,
  fixture: SelectionFixture,
  bindings: readonly SelectionInstanceBinding[] | undefined,
  stream: string
): boolean | undefined {
  const mapped = observedOwnerInstance(grant, fixture.clientId, bindings, stream);
  return mapped === undefined ? undefined : mapped === fixture.instanceId;
}

/**
 * Strict instance matching for a grant whose duty includes the instance: the row names the stored fixture id, or names a
 * client handle that an independent binding for this same grant maps to the fixture instance. A handle no binding covers
 * does not match.
 */
function instanceBoundTo(
  grant: ReturnType<typeof grantFrom>,
  fixture: SelectionFixture,
  bindings: readonly SelectionInstanceBinding[] | undefined
): (ids: unknown) => boolean {
  return (ids) =>
    exactStrings(ids, [fixture.instanceId]) ||
    (soleInstanceHandle(ids) !== undefined && observedOwnerInstance(grant, fixture.clientId, bindings) === fixture.instanceId);
}

/** Judge the optional fallback from the captured client result plus an independent same-grant mapping. */
function optionalIneligibleGrantVerdict(
  fixture: SelectionFixture,
  decision: SelectionDecision,
  refusedRequired?: SelectionOutcome
): CaseVerdict {
  const grant = grantFrom(decision);
  if (!narrowedGrant(grant, fixture, oneInstanceHandle, DATE_RANGE, PLAIN_FIELDS)) {
    return fail("The optional result granted an ineligible stream or changed the approved disclosure.");
  }
  const evidence = decisive(...(refusedRequired ? [refusedRequired] : []), decision.outcome);
  const observed = observedOwnerInstance(grant, fixture.clientId, decision.instanceBindings);
  if (observed === undefined) {
    // Core 1226 requires the stream with no eligible instance to be treated as unapproved: the client-visible result
    // omits it and the required arm is refused. Core does not require the AS to expose a handle-to-instance mapping, so
    // without one the grant's omission of the ineligible stream (checked by narrowedGrant above) decides the case.
    // A mapping, when supplied, still catches a grant that names a different instance.
    return pass(evidence);
  }
  return observed === fixture.instanceId
    ? pass(evidence)
    : fail("The optional fallback grant authorizes a different instance than the fixture owner's selected instance.");
}

async function narrowingControl(fixture: SelectionFixture) {
  return finish(await select(fixture, both, { streams: [exactMinimum] }));
}

/** The control for a case whose duty is not the owner's date narrowing: fields only, the request's own time window. */
async function setupControl(fixture: SelectionFixture) {
  return finish(await select(fixture, both, { streams: [fieldMinimum] }));
}

/**
 * The inclusion arm's owner choice: only the field the fixture declares removable is unticked. The schema-required floor
 * (`id`) stays ticked, since Core 1250 lets the owner narrow only down to a stream's schema-required fields, and every
 * `minimum.fields` member stays too.
 */
const inclusionChoice = { ...fieldMinimum, fields: [FIXTURE.floor, FIXTURE.minimum] };

/** The grant a field-only narrowing issues: the stream's requested time window is unchanged. */
// The grant a client receives names the client's own handle for the instance, never the owner-side instance id, so the
// control checks for one client-facing handle, as the plain-review cases do (Core 1429).
const setupGrant = (grant: ReturnType<typeof grantFrom>, fixture: SelectionFixture) =>
  narrowedGrant(grant, fixture, oneInstanceHandle, DATE_RANGE);
const setupRow = (value: unknown, fixture: SelectionFixture) => exactRow(value, fixture, undefined, DATE_RANGE);

/**
 * The plain review: the one required stream exactly as the client requested it, approved as presented with no owner
 * choice. Core 1250 lets an AS offer narrowing but never requires it, so a case whose duty is not narrowing runs here.
 */
const plainRequest = detail([required]);

/** Establish a replacement using its actual review and a different issuance before challenging the old grant. */
async function observeChangedSelectionRevision(
  fixture: SelectionFixture,
  previous: NonNullable<ReturnType<typeof grantFrom>>,
  replacement: { readonly version?: string; readonly required: readonly string[] },
): Promise<{ readonly verdict: CaseVerdict } | { readonly grantId: string; readonly evidence: readonly Evidence[] }> {
  const originalRevision = issuedDeclarationRevision(previous);
  if (originalRevision === undefined || typeof previous.grant_id !== "string" || !previous.grant_id.trim()) {
    return { verdict: notRun(reason.fixture("original-declaration-revision", "An identifiable original grant with a bound declaration revision.")) };
  }
  const stagedRun = await withExchangeLog(() => decidingRun(() => select(fixture, plainRequest, undefined)));
  const staged = stagedRun.value;
  if ("verdict" in staged) return { verdict: staged.verdict };
  if ("refusal" in staged) {
    return { verdict: notRun(reason.fixture("changed-declaration-review", "A final owner review under the replacement declaration."), decisive(staged.refusal.outcome)) };
  }
  const shown = staged.review.shown;
  const row = singleStream(shown.streams);
  if (shown.clientId === undefined || row?.required_fields === undefined) {
    return { verdict: notRun(reason.fixture("changed-declaration-review", "The replacement review's client and schema-required fields.")) };
  }
  if (shown.clientId !== fixture.clientId || row.name !== FIXTURE.stream || !exactStrings(row.fields, PLAIN_FIELDS) ||
    !exactStrings(row.required_fields, replacement.required)) {
    return { verdict: fail("The replacement owner review did not match the fixture client, selection and changed schema floor.") };
  }
  const laterRun = await withExchangeLog(() => decidingRun(() => finish(staged)));
  const later = laterRun.value;
  if ("verdict" in later) return { verdict: later.verdict };
  const grant = grantFrom(later.decision);
  const revision = issuedDeclarationRevision(grant);
  const stream = singleStream(grant?.streams);
  const evidence = [...stagedRun.exchanges, ...(laterRun.exchanges.length ? laterRun.exchanges : decisive(later.decision.outcome))];
  if (!grant || typeof grant.grant_id !== "string" || !grant.grant_id.trim() || revision === undefined) {
    return { verdict: notRun(reason.fixture("changed-declaration-revision", "A later issuance with a distinct grant identity and bound declaration revision."), evidence) };
  }
  const reviewRevisions = reviewedDeclarationRevisions(stagedRun.exchanges);
  if (grant.grant_id === previous.grant_id || object(grant.client)?.client_id !== shown.clientId ||
    object(grant.source)?.id !== FIXTURE.source || stream?.name !== FIXTURE.stream ||
    !exactStrings(stream.fields, PLAIN_FIELDS) || !exactStrings(stream.required_fields, replacement.required) ||
    !oneInstanceHandle(stream.instance_ids) || stream.resources !== undefined ||
    !isDeepStrictEqual(withoutMeaning(stream.time_constraint), { field: FIXTURE.timeField, type: "date", ...DATE_RANGE }) ||
    grant.access_mode !== "continuous" || grant.purpose_code !== PURPOSE_CODE || !isDeepStrictEqual(grant.retention, RETENTION) ||
    revision === originalRevision || (replacement.version !== undefined && revision !== replacement.version) ||
    reviewRevisions.some((observed) => revision !== observed)) {
    return { verdict: fail("The replacement issuance did not bind a distinct grant and revision to the matching client review and changed schema floor.", evidence) };
  }
  return { grantId: grant.grant_id, evidence };
}


const PLAIN_FIELDS = [FIXTURE.floor, FIXTURE.minimum, FIXTURE.removable] as const;
// The subject here is not which instance the owner selected, so the stream carries one client-facing instance handle.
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

function hasObservedIssuance(decision: SelectionDecision): boolean {
  const body = object(decision.outcome.body);
  return (
    body?.authorization_details !== undefined ||
    body?.access_token !== undefined ||
    (decision.issuance?.length ?? 0) > 0
  );
}

function classifyUnacceptedTerms(decision: SelectionDecision): CaseVerdict {
  const { outcome } = decision;
  if (hasObservedIssuance(decision)) {
    return fail("The authorization issued a grant or token for an unresolved and unaccepted owner condition.");
  }
  if (refusedWithoutGrant(decision) || (!isNonDecision(outcome.status) && outcome.status >= 400 && outcome.status < 500)) {
    return pass(decisive(outcome));
  }
  return inconclusive("No conclusive refusal or issuance for the unaccepted owner condition was observed.", decisive(outcome));
}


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

/** Every field the fixture's required stream names in `minimum.fields`. */
const MINIMUM_FIELDS: readonly string[] = [FIXTURE.minimum];

const REFUSAL_ARM_DOES_NOT_APPLY =
  "owner cannot narrow below the minimum: every minimum field is locked as Required on the owner page";

/** The step could not reach approve and the token exchange as shipped: named, so a reader sees why nothing was measured. */
const notMeasurable = (why: string, evidence?: readonly Evidence[]) =>
  notRun(reason.input("not-measurable-as-shipped", `Not measurable as shipped: ${why}`), evidence);

/** A verdict from the inclusion leg's setup that decided nothing is the named not-run; one that decided stays. */
const inclusionSetupVerdict = (verdict: CaseVerdict): CaseVerdict =>
  verdict.outcome === "inconclusive" ||
  (verdict.outcome === "not-run" && verdict.reason.code === "input:capability:owner-narrowing")
    ? notMeasurable(
        "the owner's approval with only the non-minimum fields unticked did not reach a decision and token exchange on this page",
        "evidence" in verdict ? verdict.evidence : undefined
      )
    : verdict;

/**
 * Core 1260: "For a retained stream, the AS MUST include every `minimum.fields` member in the resolved field selection."
 * The grant the owner's approval issued, with only the non-minimum fields unticked, must carry each of them.
 */
function missingMinimumFields(row: Record<string, unknown> | undefined): readonly string[] {
  const fields = row?.fields;
  return MINIMUM_FIELDS.filter((field) => !(Array.isArray(fields) && fields.includes(field)));
}

function grantStream(grant: ReturnType<typeof grantFrom>, name: string): Record<string, unknown> | undefined {
  return Array.isArray(grant?.streams) ? grant.streams.map((row) => object(row)).find((row) => row?.name === name) : undefined;
}

/**
 * The refusal arm when the owner's page locks the field the owner would have to remove. Every minimum field locked as
 * Required means the owner cannot narrow below the minimum on this page (Core 1250 lets an AS offer narrowing, a MAY, and
 * this one offers none there): the arm does not apply, and it is never a pass, since no refusal was observed.
 */
function lockedRefusalArm(locked: readonly LockedOwnerControl[], evidence: readonly Evidence[]): CaseVerdict {
  const held = (field: string) =>
    locked.filter((row) => row.stream === FIXTURE.stream && row.field === field && row.outcome === "locked, required");
  if (!MINIMUM_FIELDS.every((field) => held(field).length > 0)) {
    return narrowingSubjectNotRun(evidence);
  }
  const pages = [...new Set(locked.map((row) => row.page).filter((page): page is string => page !== null))];
  return combineArms(
    pass(evidence),
    notApplicable(
      `Core line 1250: ${REFUSAL_ARM_DOES_NOT_APPLY} (${pages.length > 0 ? `saved page ${pages.join(", ")}` : "no saved page was kept"}). The inclusion arm found every minimum field in the grant the owner's approval issued.`,
      {
        condition: {
          coreLine: 1250,
          condition: "Narrowing a retained stream below its minimum is something the AS MAY let the owner do",
        },
        recordEvidenceGap:
          "A deciding observation of a refusal after a minimum field is removed; the owner page locks every minimum field, so none can be removed here.",
        evidence: locked.map((row) => ({
          source: row.page === null ? "the owner page (no page was saved)" : `saved owner page ${row.page}`,
          observation: `${row.stream}.${row.field}: ${row.outcome} (checkbox disabled and checked, labelled Required)`,
        })),
      },
      evidence
    )
  );
}

/**
 * One verdict for a case with an observed arm and a refusal arm. A measured pass or fail decides the case; a
 * does-not-apply arm never outranks it. Both arms does-not-apply gives does-not-apply.
 */
export function combineArms(observed: CaseVerdict, refusal: CaseVerdict): CaseVerdict {
  return observed.outcome === "not-applicable" ? refusal : observed;
}

/** Every grant id a grant listing body names, wherever it sits. Undefined when the body is not JSON. */
function listedGrantIds(body: string): Set<string> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return;
  }
  const ids = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value !== null && typeof value === "object") {
      for (const [key, member] of Object.entries(value)) {
        if (key === "grant_id" && typeof member === "string") {
          ids.add(member);
        }
        visit(member);
      }
    }
  };
  visit(parsed);
  return ids;
}

/**
 * Where a listing read the adapter made sits among the recorded exchanges: same GET target, same whole-body digest. Two
 * reads with no grant between them have the same body, so the read before is the first such exchange and the read after
 * the last.
 */
function recordedRead(
  read: { readonly url: string; readonly body: string },
  recorded: readonly Evidence[],
  which: "first" | "last"
): number {
  const target = wireTarget(read.url);
  const digest = createHash("sha256").update(read.body).digest("hex");
  const matches = (row: Evidence) =>
    row.request.method === "GET" && row.wire?.request.target === target && row.wire.response.bodySha256 === digest;
  return which === "first" ? recorded.findIndex(matches) : recorded.findLastIndex(matches);
}

/**
 * The grants one transaction issued, as the suite reads them: the grant ids the owner's grant listing gained between the
 * read made before the client's request and the read made after the outcome. Both reads must be exchanges the suite
 * recorded for the transaction (same target, same whole-body digest), the first before the recorded client request (the
 * first request after it carrying `authorization_details`) and the second after every recorded write. Undefined when that does not
 * hold, so an unread or supplied history is never read as an empty one.
 */
export function recordedIssuance(decision: SelectionDecision, recorded: readonly Evidence[]): readonly string[] | undefined {
  const reads = decision.issuanceReads;
  if (!reads) {
    return;
  }
  const before = recordedRead(reads.before, recorded, "first");
  const after = recordedRead(reads.after, recorded, "last");
  const request = recorded.findIndex(
    (row, index) => index > before && row.wire?.request.body?.includes("authorization_details") === true
  );
  // Minting the owner's own read credential and asking the product what a token is (introspection) change no grant: they are
  // POSTs that only read, not writes to the grant history.
  const onlyReads = (row: Evidence) => /\/(?:owner\/token|introspect)$/u.test(row.wire?.request.target.split("?")[0] ?? "");
  const lastWrite = recorded.findLastIndex((row) => row.request.method !== "GET" && !onlyReads(row));
  const beforeIds = listedGrantIds(reads.before.body);
  const afterIds = listedGrantIds(reads.after.body);
  if (!(before >= 0 && request > before && after > request && after > lastWrite && beforeIds && afterIds)) {
    return;
  }
  return [...afterIds].filter((id) => !beforeIds.has(id));
}

/**
 * A recorded exchange of the refused transaction that issued the client a credential the grant listing cannot show: a
 * redirect whose Location carries an authorization code, a request to the client's callback carrying one, or an OAuth token
 * answer (a request with a `grant_type` form body) holding an access or refresh token. The owner's own credentials (an
 * owner token minted to read the listing) are not the client's and do not count.
 */
function issuedCredential(recorded: readonly Evidence[]): boolean {
  return recorded.some((row) => {
    const wire = row.wire;
    if (!wire) {
      return false;
    }
    const location = wire.response.headers.location;
    const redirect = location ? URL.parse(location, "http://redirect.invalid") : null;
    const delivered = URL.parse(wire.request.target, "http://client.invalid");
    const tokenRequest = new URLSearchParams(wire.request.body ?? "").has("grant_type");
    return (
      redirect?.searchParams.has("code") === true ||
      (delivered?.searchParams.has("code") === true && delivered.searchParams.has("state")) ||
      (tokenRequest && /"(?:access|refresh)_token"\s*:/u.test(wire.response.body))
    );
  });
}

const ISSUANCE_READS =
  "The owner's grant listing for the client, read through an owner route before the client's request and again after the outcome, each read an exchange the suite recorded for the transaction.";

/**
 * The refused arm's issuance, read by the suite from the exchanges it recorded: the inclusion control's reads must show
 * the grant its approval returned (the reads see issuance), the refused arm's reads must show no grant added, and no
 * recorded exchange of the refused arm may carry an authorization code or an access token. A read that is missing or not
 * recorded is Not run; any grant or credential issued is a fail.
 */
export function issuanceBeforeRefusal(
  control: { readonly decision: SelectionDecision; readonly recorded: readonly Evidence[] },
  refused: { readonly decision: SelectionDecision; readonly recorded: readonly Evidence[] },
  evidence: readonly Evidence[]
): CaseVerdict {
  const controlGrant = grantFrom(control.decision)?.grant_id;
  const controlIssued = recordedIssuance(control.decision, control.recorded);
  if (!(typeof controlGrant === "string" && controlIssued?.includes(controlGrant))) {
    return notRun(
      reason.fixture(
        "transaction-issuance-journal",
        `${ISSUANCE_READS} The inclusion control's reads must show the grant its approval returned.`
      ),
      evidence
    );
  }
  const issued = recordedIssuance(refused.decision, refused.recorded);
  if (issued === undefined) {
    return notRun(reason.fixture("transaction-issuance-journal", ISSUANCE_READS), evidence);
  }
  if (issued.length > 0) {
    return fail(
      `The transaction refused for a failed required-stream or minimum check still issued ${issued.length} grant${issued.length > 1 ? "s" : ""} (Core 1226, 1301: the checks complete before issuance).`,
      evidence
    );
  }
  if (issuedCredential(refused.recorded)) {
    return fail(
      "The transaction refused for a failed required-stream or minimum check sent an authorization code or a token (Core 1226, 1301: the checks complete before issuance).",
      evidence
    );
  }
  return pass(evidence);
}

/**
 * `routed`: the owner's choice is one the page does not offer (it cannot decline a required stream, and it bounds a
 * required stream's window at the minimum). The refusal arm makes it on the server's owner route, the one a broker's own
 * consent transport sends owner choices to, so the server's own answer decides the case. The control arm stays on the page.
 */
function requiredRefusal(
  slug: string,
  assertion: string,
  choice: OwnerSelection,
  timeSubject = false,
  routed = false,
  observeIssuance = false
) {
  const exercise = async (fixture: SelectionFixture): Promise<CaseVerdict> => {
    // Only the time-minimum case is about a date narrowing; the others set up with fields alone. The fields-only
    // control is the inclusion arm: its approval and token exchange are the exchanges its verdict rests on.
    const controlRun = await withExchangeLog(async () =>
      timeSubject
        ? await narrowingControl(fixture)
        : await decidingRun(async () => finish(await select(fixture, plainRequest, { streams: [inclusionChoice] })))
    );
    const control = controlRun.value;
    if ("verdict" in control) {
      return timeSubject ? control.verdict : inclusionSetupVerdict(control.verdict);
    }
    if (!timeSubject) {
      const issued = grantFrom(control.decision);
      const row = grantStream(issued, FIXTURE.stream);
      if (!row) {
        return narrowingNotCarried(control.decision.outcome)
          ? notMeasurable("the owner's approval was not carried through to a grant", decisive(control.decision.outcome))
          : fail("The matched authorization meeting the minimum did not issue the expected grant.");
      }
      const omitted = missingMinimumFields(row);
      if (omitted.length > 0) {
        return fail(
          `The grant issued after the owner unticked only the non-minimum fields omits the minimum field${omitted.length > 1 ? "s" : ""} ${omitted.join(", ")} of ${FIXTURE.stream} (Core 1260: the AS MUST include every minimum.fields member in the resolved field selection).`,
          decisive(control.decision.outcome)
        );
      }
    }
    if (timeSubject && refusedInMinimumNarrowing(control.decision.outcome)) {
      return fail(
        "The owner's narrowing of a required stream's time window to its explicit minimum was refused as a malformed request. Core 1250 keeps the stream when its minimum remains satisfied, and Core 1202 types a date field's bound as a full-date.",
        decisive(control.decision.outcome)
      );
    }
    // The inclusion arm is not about which instance the owner selected, so its grant carries one client-facing handle.
    const controlGrant = grantFrom(control.decision);
    const strictInstance = timeSubject ? instanceBoundTo(controlGrant, fixture, control.decision.instanceBindings) : undefined;
    const expectedGrant = timeSubject
      ? narrowedGrant(controlGrant, fixture, strictInstance)
      : narrowedGrant(controlGrant, fixture, oneInstanceHandle, DATE_RANGE);
    if (!expectedGrant && timeSubject && narrowedGrant(controlGrant, fixture, oneInstanceHandle)) {
      // Only the instance differs: the grant holds a client handle that no independent binding ties to the fixture instance.
      return notRun(
        reason.input(
          "selectionFixture.instanceBindings",
          "no independent instance binding: the grant holds a client instance handle and nothing independent maps it to the fixture instance, so instance exactness cannot be judged."
        ),
        decisive(control.decision.outcome)
      );
    }
    if (!expectedGrant) {
      return !timeSubject && narrowingNotCarried(control.decision.outcome)
        ? narrowingSubjectNotRun(decisive(control.decision.outcome))
        : fail("The matched authorization meeting the minimum did not issue the expected grant.", decisive(control.decision.outcome));
    }
    // Core 1226 and 1301 put the checks before issuance. The final refusal alone shows only the end state, so the history
    // case also reads the transaction's issuance history through the owner's grant listing: the control's read must show
    // the grant the control's approval issued (the read sees issuance), and the refused arm's read must show none.
    const armRun = await withExchangeLog(async () => {
      const selected = timeSubject
        ? await select(fixture, both, choice, undefined, false, routed)
        : await selectOrLocked(fixture, both, choice, undefined, false, true, routed);
      return "locked" in selected ? { arm: selected } : { arm: selected, finished: await finish(selected) };
    });
    const { arm } = armRun.value;
    if ("locked" in arm) {
      return observeIssuance
        ? notRun(
            reason.fixture(
              "transaction-issuance-journal",
              "A refused owner choice whose transaction issuance history can be read; the page locked the choice instead."
            ),
            decisive(control.decision.outcome)
          )
        : lockedRefusalArm(arm.locked, decisive(control.decision.outcome));
    }
    const result = armRun.value.finished;
    if (!result) {
      return suiteError("The refused arm was neither locked nor finished.");
    }
    if ("verdict" in result) {
      return result.verdict;
    }
    if (!(timeSubject || refusedWithoutGrant(result.decision)) && narrowingNotCarried(result.decision.outcome)) {
      return narrowingSubjectNotRun(decisive(result.decision.outcome));
    }
    if (!refusedWithoutGrant(result.decision)) {
      return fail("The required-stream choice did not end in access_denied without a grant or token.");
    }
    if (observeIssuance) {
      return issuanceBeforeRefusal(
        { decision: control.decision, recorded: controlRun.exchanges },
        { decision: result.decision, recorded: armRun.exchanges },
        decisive(control.decision.outcome, result.decision.outcome)
      );
    }
    return pass(decisive(result.decision.outcome));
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
): CaseVerdict {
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
    const shape = expected.includes(INSTANT_START) ? "instant" : expected.includes(OPEN_FUTURE) ? "since" : "bounded";
    return caseReading(
      [{
        kind: `owner-temporal-selection-${shape}`,
        text: maskedText(text ?? "", undefined, true),
        asks: `whether the owner's review conveys, in its own words: ${expected.join(" ")}`,
      }],
      { observed: witness }
    );
  }
  return expected.every((line) => lines.includes(line))
    ? pass(witness)
    : fail("The captured temporal explanation omitted a required fact.");
}


/**
 * The exact-sentence check stands. When it can only hand the wording to a person, read it by meaning: Core 5.R879 lets
 * the AS phrase the period explanation its own way.
 */
function statementWording(
  review: { readonly text: string | null | undefined; readonly outcome: SelectionOutcome; readonly field: string },
  exact: CaseVerdict,
  until?: string
): CaseVerdict {
  if (!(isUndecidedOutcome(exact) && review.text)) {
    return exact;
  }
  const reading = readStatementPeriod(review.text, {
    field: review.field,
    meaning: DECLARATION.period.meaning,
    since: SINCE,
    ...(until && { until }),
  });
  if (reading.outcome === "pass") {
    return pass(decisive(review.outcome));
  }
  return reading.outcome === "fail" ? fail(reading.detail) : exact;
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
      issuedFromFixtureDeclaration(grant, fixture) &&
      grant.access_mode === "continuous" &&
      row?.name === declaration.stream &&
      isDeepStrictEqual(row.time_constraint, { field: declaration.field, type: "date", ...timeRange })
    )
  ) {
    return { verdict: fail("The observed authorization did not issue the expected statement window.") } as const;
  }
  return {
    text: result.review.shown.timeExplanation,
    outcome: result.decision.outcome,
    field: declaration.field,
  } as const;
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

const DATE_TIME_TOKEN = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/gu;
const NOTE_AFTER = /^\s*\([^()]*\)/u;

/**
 * Core 5.R879 lets the AS phrase the owner explanation its own way. When the exact sentences are absent, read the wording
 * by what it says about the two instants: each bound is the approved instant (compared as an instant, so another offset
 * or spelling of it counts), the start is "at or after" and included, the end is "before" and not included. A bound
 * that names another instant, an included end, an excluded start or a rolling window fails; wording this reader does
 * not recognise stays with a person.
 */
export function readInstantBounds(text: string, requireMeaning: boolean): CaseVerdict | undefined {
  if (ROLLING_WINDOW === text || /\brolling\b|\b(?:last|past|previous) \d+ (?:days?|weeks?|months?)\b/iu.test(text)) {
    return fail("The owner review described the date-time window as rolling.");
  }
  // Written-instant wording ("From <instant> (included) Up to <instant> (not included)") is read by the
  // generic bounds reader: exact instants and inclusivity are still required, anything else stays undecided.
  const sampled = sampleReviewBounds(text, INSTANT_RANGE, "date-time");
  if (sampled === "wrong-bound") {
    return fail("The displayed date-time bound differs from the exact approved instant.");
  }
  if (sampled === "wrong-inclusivity") {
    return fail("The owner review did not state the inclusive start and exclusive end of the date-time window.");
  }
  if (sampled === "match") {
    return requireMeaning && !text.includes(INSTANT_MEANING) ? undefined : pass();
  }
  const tokens = [...text.matchAll(DATE_TIME_TOKEN)];
  if (tokens.length !== 2 || (requireMeaning && !text.includes(INSTANT_MEANING))) {
    return undefined;
  }
  const [first, second] = tokens as [RegExpMatchArray, RegExpMatchArray];
  for (const [token, bound] of [
    [first, INSTANT_RANGE.since],
    [second, INSTANT_RANGE.until],
  ] as const) {
    const order = compareConsentTimes(token[0], bound, "date-time");
    if (order === undefined) {
      return undefined;
    }
    if (order !== 0) {
      return fail("The displayed date-time bound differs from the exact approved instant.");
    }
  }
  const through = (token: RegExpMatchArray) => {
    const end = (token.index ?? 0) + token[0].length;
    return end + (NOTE_AFTER.exec(text.slice(end))?.[0].length ?? 0);
  };
  const startSegment = text.slice(0, through(first));
  const endSegment = text.slice(through(first), through(second));
  const NOT_INCLUDED = /\bnot included\b|\bexclusive\b|\bexcluding\b/iu;
  const INCLUDED = /\(included\)|\binclusive\b|\bincluded\b|\bthrough\b/iu;
  if (!/\b(?:at or after|on or after)\b/iu.test(startSegment) || !/\bbefore\b/iu.test(endSegment)) {
    return undefined;
  }
  if (NOT_INCLUDED.test(startSegment) || (INCLUDED.test(endSegment) && !NOT_INCLUDED.test(endSegment))) {
    return fail("The owner review did not state the inclusive start and exclusive end of the date-time window.");
  }
  return INCLUDED.test(startSegment) || /\bat or after\b/iu.test(startSegment) ? pass() : undefined;
}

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
  if (misstated) {
    return fail("The displayed date-time bound differs from the exact approved instant.");
  }
  const exact = checkTemporalWording(text, witness, expected, INSTANT_CONTRADICTIONS, [INSTANT_MEANING]);
  if (!(isUndecidedOutcome(exact) && text)) {
    return exact;
  }
  const reading = readInstantBounds(text, expected.includes(INSTANT_MEANING));
  return reading?.outcome === "pass" ? pass(witness) : (reading ?? exact);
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
  if (result.review && grant === undefined && acceptedOutcome(result.decision.outcome)) {
    return notRun(reason.fixture("independent-selection-readback", "Requires an independent read of the issued grant."));
  }
  const expectedTime = { field: FIXTURE.instantField, type: "date-time", ...INSTANT_RANGE };
  const matchesWindow = (streams: unknown) => {
    const row = singleStream(streams);
    return row?.name === stream.name && isDeepStrictEqual(row.time_constraint, expectedTime);
  };
  if (
    !(
      result.review &&
      issuedFromFixtureDeclaration(grant, fixture) &&
      grant?.access_mode === "single_use" &&
      matchesWindow(grant.streams)
    )
  ) {
    return fail("The issued grant did not preserve the requested date-time field and exact single-use window.");
  }

  const { shown, artifact, revision } = result.review;
  // Retained consent evidence is served on no ordinary product route, so this case does not require its read: the
  // retained leg is the statement-scoped part of 7.2-14 (a signed statement closes it), never a copy of the grant.
  // A target that does read it is still held to the exact bounds.
  const { retained } = result.decision;
  const bindingFault = checkCapturedTerms(
    [
      ["approval artifact", artifact],
      ["review revision", revision],
      ...(retained ? [["retained consent evidence", retained] as const] : []),
    ],
    (terms) => matchesWindow(terms.streams),
    "the exact date-time field or bounds"
  );
  if (bindingFault?.outcome === "fail") {
    return bindingFault;
  }
  // The artifact preserves the bounds as terms (checked above); it need not carry an owner explanation of its own.
  const wording = [
    ["final review", shown, [INSTANT_MEANING, INSTANT_START, INSTANT_END]],
    ...(artifact?.timeExplanation === undefined
      ? []
      : [["approval artifact", artifact, [INSTANT_START, INSTANT_END]] as const]),
  ] as const;
  let missing: CaseVerdict | undefined = bindingFault;
  const unread: Parameters<typeof caseReading>[0][number][] = [];
  const witness = decisive(result.decision.outcome);
  for (const [label, terms, expected] of wording) {
    const verdict = instantWording(terms, witness, expected);
    if (verdict.outcome === "fail") {
      return fail(`${label}: ${verdict.detail}`);
    }
    if ("readings" in verdict && verdict.readings) {
      unread.push(...verdict.readings);
    } else if (isUndecidedOutcome(verdict)) {
      missing ??= notRun(reason.input("capability:live-passthrough", `${label}: ${verdict.reason.text}`));
    }
  }
  return missing ?? (unread.length > 0 ? caseReading(unread, { observed: witness }) : pass(witness));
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
        const result = await finish(await select(fixture, detail([stream]), { streams: [stream] }, undefined, true));
        if ("verdict" in result) {
          return result.verdict;
        }
        const grant = grantFrom(result.decision);
        const row = singleStream(grant?.streams);
        if (!(issuedFromFixtureDeclaration(grant, fixture) && row?.name === stream.name && exactStrings(row.fields, fields))) {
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
      const mapping = handleMapsToFixtureInstance(grant, fixture, control.decision.instanceBindings, name);
      const unmetControl = failedChecks({
        "the grant came from the fixture declaration": issuedFromFixtureDeclaration(grant, fixture),
        [`the grant names the compound stream (it names ${shownJson(row?.name)})`]: row?.name === name,
        [`the grant's resources are exactly the canonical key (they are ${shownJson(row?.resources)}, the key is ${shownJson(canonical)})`]:
          exactStrings(row?.resources, [canonical]),
        [`the grant holds one client instance handle (it holds ${shownJson(row?.instance_ids)})`]: oneInstanceHandle(
          row?.instance_ids
        ),
        "the independent binding does not name a different fixture instance": mapping !== false,
      });
      if (unmetControl.length > 0) {
        return fail(
          withUnmet("The canonical compound resource control did not issue the exact resource grant.", unmetControl)
        );
      }
      if (mapping === undefined) {
        return notRun(reason.fixture(
          "independent-grant-instance-binding",
          "The ordinary compound-key control has no unambiguous independent grant-to-instance binding."
        ));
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
        if (tested === null || (!issued && !tested.choose && (isNonDecision(tested.outcome.status) || tested.outcome.status >= 500))) {
          undecided = true;
          continue;
        }
        if (issued) {
          return fail("The AS did not refuse a noncanonical compound resource selection without issuing a grant.");
        }
        if (tested.choose) {
          // The AS opened an owner review instead of refusing at submission. Core 4 does not say where the refusal falls, so
          // the review's own end decides: a deny with no grant is a refusal; any grant or token it issues for the
          // noncanonical spelling is the violation.
          const opened = await decidingRun(() => (tested.choose ? tested.choose() : Promise.resolve(null)));
          const decision = opened === null || opened === undefined ? opened : "refusal" in opened ? opened.refusal : await decidingRun(() => opened.review.approve());
          if (!decision) {
            undecided = true;
            continue;
          }
          if (hasObservedIssuance(decision) || grantFrom(decision)) {
            return fail(
              "The AS issued a grant for a noncanonical compound resource selection that its owner review had been shown.",
              decisive(decision.outcome)
            );
          }
          if (refusedWithoutGrant(decision)) {
            refusals.push(decision.outcome);
          } else {
            undecided = true;
          }
          continue;
        }
        if (!denied(tested.outcome, "invalid_authorization_details")) {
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
      if (!(row && issuedFromFixtureDeclaration(grant, fixture))) {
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
      // Imported here because the family cases import this file.
      const { issue } = await import("./authorization-family-grants.ts");
      const { plain, selection } = await import("./authorization-family-support.ts");
      const request = selection({ access_mode: "continuous", streams: [{ ...plain }] });
      if ("kind" in (object(request.source) ?? { kind: true })) {
        return suiteError("The selection request itself must carry no source.kind.");
      }
      const { value: issued, exchanges } = await withExchangeLog(() => issue(family, request));
      if (!issued.issued) {
        return inconclusive("The product issued no grant for the selection, so no source.kind could be compared.");
      }
      if (object(issued.grant.source)?.id !== FIXTURE.source) {
        return inconclusive("The issued grant did not come from the fixture source.");
      }
      const key = family.declarationSnapshot?.();
      const learned = key ? observedDeclarationRevisions.get(key) : undefined;
      const stated = family.declarationRevision?.();
      const independentlyReviewed = reviewedDeclarationRevision(exchanges, family.reviewedRevisionPath);
      const revision = stated ?? learned ?? independentlyReviewed;
      if (revision === undefined) {
        return notRun(reason.fixture("reviewed-declaration-revision", "An independent current declaration revision for the fixture."));
      }
      if ((independentlyReviewed !== undefined && independentlyReviewed !== revision) ||
        issuedDeclarationRevision(issued.grant) !== revision) {
        return fail("The issued grant did not name the independently bound declaration revision.");
      }
      if (key) observedDeclarationRevisions.set(key, revision);
      const retained = await arrange("declarations.read", () => readBack(FIXTURE.source, revision));
      if (object(retained)?.declaration_version !== revision) {
        return notRun(reason.fixture("served-declaration-revision", "A served declaration bound to the independently observed revision."));
      }
      const declared = object(object(retained)?.source)?.kind;
      if (typeof declared !== "string" || declared === "") {
        return notRun(
          reason.fixture(
            "served-declaration-source-kind",
            "The product's served declaration for the fixture source carried no source.kind."
          )
        );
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
        : statementWording(
            review,
            checkTemporalWording(
              review.text,
              decisive(review.outcome),
              [DECLARATION.period.meaning, PERIOD_CONTENT, BOUNDED_PERIOD, CAN_LEAVE],
              [STRICT_PERIOD, `Includes statements posted at or after ${SINCE} and through ${PERIOD_END}.`],
              []
            ),
            PERIOD_END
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
        : statementWording(
            review,
            checkTemporalWording(
              review.text,
              decisive(review.outcome),
              [DECLARATION.period.meaning, PERIOD_CONTENT, OPEN_FUTURE, CAN_LEAVE],
              [ROLLING_WINDOW, STRICT_PERIOD],
              []
            )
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
      // `null` says the owner was shown none; only an explanation nothing captured is taken from the page.
      const captured = review.review.shown.timeExplanation;
      const timeExplanation = captured === undefined ? review.review.pageTimeExplanation : captured;
      const witness = decisive(review.submitted);
      // Core 5.6-9 asks for the declared meaning and nothing else about the wording. The exact-line check stands; when
      // it can only hand the wording to a person, the explanation is read by sentence for the meaning alone.
      const expected = meaning ?? "The date the source records.";
      const wrong = meaning === null ? [ownerEntered] : [];
      const exact = checkTemporalWording(timeExplanation, witness, [expected], wrong, []);
      if (!(isUndecidedOutcome(exact) && timeExplanation)) {
        return exact;
      }
      const reading = readDateMeaning(timeExplanation, expected, wrong);
      return reading.outcome === "pass" ? pass(witness) : reading.outcome === "fail" ? fail(reading.detail) : exact;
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
        : fail(
             "The claim, client attribution or separation from the other rendered terms was lost."
          );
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
      // The recorded pre-authentication transactions decide; no builder-labelled input does. The same-state control
      // shows which members the server varies per transaction; the eligible and no-instance answers must agree on the rest.
      const { publicEntry } = fixture;
      const connected = await decidingRun(() => publicEntry(true));
      const disconnected = await decidingRun(() => publicEntry(false));
      if (
        !(connected && disconnected) ||
        connected.eligibleInstances.length !== 1 ||
        disconnected.eligibleInstances.length !== 0
      ) {
        return notRun(
          reason.fixture("two-owner-eligibility-states", "Two independently verified eligibility states are required.")
        );
      }
      const [first, second, third] = [connected.preAuthentication, connected.control, disconnected.preAuthentication];
      if (!(first?.length && second?.length === first.length && third?.length === first.length)) {
        return notRun(
          reason.control(
            "selectionFixture.publicEntry",
            "Recorded pre-authentication transactions in both states, and a same-state control, were not observed."
          )
        );
      }
      if (!first.every((transcript) => transcript.status < 500) || (first[0] && first[0].status >= 400)) {
        return notRun(
          reason.fixture(
            "valid-request-accepted-before-owner-entry",
            "The ordinary valid request was not accepted at the entry point, so no early decision was shown."
          )
        );
      }
      const compared = mergeHeaderComparisons(first.map((transcript, index) =>
        compareBeyondControl([transcript, second[index] as typeof transcript], transcript, third[index] as typeof transcript)));
      if (compared === "different") {
        return fail("A valid request's public answer before owner entry depended on private eligibility.");
      }
      return compared === "undecided" ? needsHeaderControl("pre-authentication") : pass();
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
      const authority = await fixture.recipientAuthority?.();
      if (!(authority?.id && authority.version)) {
        return notRun(reason.control("clients", "Requires independently read versioned recipient terms."));
      }
      const result = await narrowingControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      if (!((result.decision.retained ?? result.decision.retainedRecipientTerms) && grantFrom(result.decision))) {
        return notRun(
          reason.fixture(
            "approval-and-retained-consent",
            "Requires approval and independent retained consent readback."
          )
        );
      }
      const terms = result.decision.retainedRecipientTerms ?? result.decision.retained?.recipientTerms;
      return terms?.id === authority.id && terms.version === authority.version
        ? pass(decisive(result.decision.outcome))
        : fail("Retained consent did not identify the applicable recipient terms and version.");
    }
  ),
  selectionCase(
    "AS-45",
    "grant-carries-reviewed-expiry",
    "The expiry the product issued on the grant appears on final owner review and in the approval artifact, revision and retained consent.",
    async (fixture) => {
      // Undefined when the issued grant carries no expiry and no surface shows one.
      const exercise = async (client: SelectionFixture): Promise<CaseVerdict | undefined> => {
        const result = await finish(await select(client, plainRequest, undefined));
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
              ...(result.decision.retained ? [["retained consent evidence", result.decision.retained] as const] : []),
            ] as const
          ).filter(([, terms]) => terms !== undefined),
        ] as const;
        // Core 1280 lets the AS choose the expiry, so the product's own issued expiry is the reference. Core 1282 owes the
        // grant whatever expiry the review carries, and the review whatever expiry the grant carries.
        const issued = grant.expires_at;
        if (typeof issued !== "string") {
          const shownOnly = surfaces.find(([, terms]) => typeof terms?.expiresAt === "string");
          return shownOnly ? fail(`The ${shownOnly[0]} carried an expiry that the issued grant omitted.`) : undefined;
        }
        return (
          checkCapturedTerms(
            surfaces,
            (terms) => compareConsentTimes(terms.expiresAt, issued, "date-time") === 0,
            "the grant's issued expiry"
          ) ?? pass(decisive(result.decision.outcome))
        );
      };
      const first = await exercise(fixture);
      if (first) {
        return first;
      }
      // A deployment that gives no app a grant lifetime as shipped leaves an app's grant no expiry to compare. The same exchange as a
      // client the operator gave a lifetime shows the expiry the product itself assigns; only that decides this record.
      const lifetime = await fixture.withGrantLifetime?.();
      const second = lifetime ? await exercise(lifetime) : undefined;
      return (
        second ??
        notRun(
          reason.fixture(
            "issued-grant-expiry",
            "The issued grant carries no expiry and no surface shows one, so no specified expiry was observed."
          )
        )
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
      // The stream is the fixture's date-time stream, which the deployment declares and holds no records in for this owner.
      // The owner's own read must show it empty before the request; a stream the suite assumed empty decides nothing.
      const counted = await arrange("countRecords", async () => fixture.countRecords?.(FIXTURE.dateTime));
      const count = counted && typeof counted === "object" ? counted.count : counted;
      const countEvidence = counted && typeof counted === "object" ? counted.evidence : [];
      if (count !== 0) {
        return notRun(
          reason.control(
            "seed",
            `Requires an independent owner read observing zero records in ${FIXTURE.dateTime} before authorization.`
          ),
          countEvidence
        );
      }
      // Millisecond-aligned bounds: the duty here is the empty stream, not date-time precision, and an owner surface that
      // keeps whole milliseconds must still be able to name the window.
      const stream = {
        name: FIXTURE.dateTime,
        fields: [FIXTURE.instantField],
        time_range: INSTANT_MINIMUM_CEILING,
        minimum: { fields: [FIXTURE.instantField], time_range: ORDINARY_INSTANT_RANGE },
        necessity: "required",
      };
      const request = detail([stream]);
      const result = await finish(
        await select(fixture, request, {
          streams: [{ name: stream.name, fields: stream.minimum.fields, timeRange: ORDINARY_INSTANT_RANGE }],
        })
      );
      if ("verdict" in result) {
        return { ...result.verdict, evidence: [...countEvidence, ...(result.verdict.evidence ?? [])] };
      }
      const { outcome } = result.decision;
      const grant = grantFrom(result.decision);
      // Core 1268 binds one duty: an empty stream must not stop the owner's valid narrowing from issuing. A 429, 503
      // or timeout decides nothing. Terms the request never concerned with emptiness (retention, access mode, purpose
      // text) are other duties' and cannot make this case fail.
      if (grant === undefined && outcome.errorCode === undefined && isNonDecision(outcome.status)) {
        return inconclusive(`The empty-stream authorization returned HTTP ${outcome.status}, which is not a decision.`, countEvidence);
      }
      const row = singleStream(grant?.streams);
      // The window is judged as instants: how a bound is written (`:00Z` or `:00.000Z`) is another case's duty.
      const window = object(row?.time_constraint);
      const sameInstant = (issued: unknown, asked: string) => compareConsentTimes(issued, asked, "date-time") === 0;
      const emptyStream = row?.name === stream.name &&
        exactStrings(row.fields, [FIXTURE.floor, FIXTURE.instantField]) &&
        window?.field === FIXTURE.instantField &&
        window.type === "date-time" &&
        sameInstant(window.since, ORDINARY_INSTANT_RANGE.since) &&
        sameInstant(window.until, ORDINARY_INSTANT_RANGE.until)
        ? pass([...countEvidence, ...decisive(outcome)])
        : fail(
            "The AS did not issue a grant for the owner's exact narrowed stream selection on a stream that holds no records.",
            countEvidence
          );
      const mode = emptyStream.outcome !== "pass" || !grant
        ? notRun(reason.fixture("narrowed-grant-mode", "An actually issued grant with the approved narrower selection"))
        : retainsAccessModeAfterNarrowing(grant.access_mode, request.access_mode)
          ? pass([...countEvidence, ...decisive(outcome)])
          : fail("The grant changed its access mode after the owner narrowed the selection.", [...countEvidence, ...decisive(outcome)]);
      return { ...emptyStream, byRecord: { "6.16-8": mode } };
    }
  ),
  requiredRefusal(
    "declining-required-stream-refuses-detail",
    "An owner who keeps only the optional stream receives access_denied for the detail containing a declined required stream.",
    { streams: [optional] },
    false,
    true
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
          ...(result.decision.retained ? [["retained consent evidence", result.decision.retained] as const] : []),
        ],
        // This case's duty is which streams the owner's approval carries, not how a surface words the floor or lists the
        // account: each surface must carry the required stream alone, with the fields the owner kept.
        (terms) => {
          const row = singleStream(terms.streams);
          return row?.name === FIXTURE.stream && exactStrings(row.fields, [FIXTURE.floor, FIXTURE.minimum]);
        },
        "the approved scope limited to the required stream"
      );
      if (bindingFault?.outcome === "fail") {
        return bindingFault;
      }
      if (preview?.language !== "en") {
        return notRun(
          reason.fixture(
            "english-pre-choice-labels",
            `Requires the captured English labels of the pre-choice consent step (read: ${JSON.stringify(preview ?? null)}).`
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
    true,
    true
  ),
  requiredRefusal(
    "declining-required-stream-issues-nothing",
    "An owner who keeps only the optional stream is refused, and the owner's grant listing shows no grant issued in that transaction.",
    { streams: [optional] },
    false,
    true,
    true
  ),
  requiredRefusal(
    "unmet-required-field-minimum-issues-nothing",
    "An owner selection dropping a required stream's minimum field is refused, and the owner's grant listing shows no grant issued in that transaction.",
    { streams: [{ ...fieldMinimum, fields: [FIXTURE.removable] }] },
    false,
    true,
    true
  ),
  requiredRefusal(
    "unmet-required-time-minimum-issues-nothing",
    "An owner selection excluding part of a required stream's minimum time window is refused, and the owner's grant listing shows no grant issued in that transaction.",
    { streams: [{ ...exactMinimum, timeRange: { ...MINIMUM_RANGE, since: "2026-01-11" } }] },
    true,
    true,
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
        ? `a redirect to ${sentTo?.searchParams.has("code") ? "a callback carrying a code" : "the callback"} whose error parameter is ${publishedCode(sentTo?.searchParams.get("error"))}`
        : `error code ${publishedCode(ended.errorCode)}`;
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
      const kept = { streams: [optional, inclusionChoice] };
      // The inclusion arm: its approval and token exchange are the exchanges its verdict rests on.
      const control = await decidingRun(async () => finish(await select(fixture, payload, kept)));
      if ("verdict" in control) {
        return inclusionSetupVerdict(control.verdict);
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
          ? notMeasurable("the owner's approval was not carried through to a grant", decisive(control.decision.outcome))
          : fail("The control did not issue both optional streams when the main stream met its minimum.");
      }
      const omitted = missingMinimumFields(grantStream(grantFrom(control.decision), FIXTURE.stream));
      if (omitted.length > 0) {
        return fail(
          `The grant issued after the owner unticked only the non-minimum fields omits the minimum field${omitted.length > 1 ? "s" : ""} ${omitted.join(", ")} of ${FIXTURE.stream} (Core 1260: the AS MUST include every minimum.fields member in the resolved field selection).`,
          decisive(control.decision.outcome)
        );
      }
      // The optional stream carries no minimum: it is retained as approved or omitted whole (Core 1260), never retained weaker.
      const retainedOptional = grantStream(grantFrom(control.decision), FIXTURE.optional);
      if (retainedOptional && !optional.fields.every((field) => (retainedOptional.fields as unknown[] | undefined)?.includes(field))) {
        return fail(
          `The retained optional stream ${FIXTURE.optional} is missing a field the owner approved (${optional.fields.join(", ")}); Core 1260 permits omitting the whole stream, not a weaker retained one.`,
          decisive(control.decision.outcome)
        );
      }
      const weakened = { ...fieldMinimum, fields: [FIXTURE.removable] };
      const arm = await selectOrLocked(fixture, payload, { streams: [optional, weakened] });
      if ("locked" in arm) {
        return lockedRefusalArm(arm.locked, decisive(control.decision.outcome));
      }
      const result = await finish(arm);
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
      const retained = singleStream(grant?.streams);
      return retained?.name === FIXTURE.optional && exactStrings(retained.fields, optional.fields) &&
        oneInstanceHandle(retained.instance_ids) && retained.resources === undefined && retained.time_constraint === undefined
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
      const verdict = checkCapturedTerms(
        [
          ["final owner review", shown],
          ["approval artifact", artifact],
          ["revision input", revision],
          ...(result.decision.retained ? [["persisted consent evidence", result.decision.retained] as const] : []),
        ],
        (terms) => setupRow(terms.streams, fixture) && exactTerms(terms, fixture.clientId),
        "the narrowed disclosure, required floor or recipient terms"
      ) ?? pass(decisive(result.decision.outcome));
      if (verdict.outcome === "pass") rememberFixtureDeclaration(grantFrom(result.decision), fixture);
      return verdict;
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
        (declaration.revision !== undefined && fixture.declarationRevision !== undefined && declaration.revision !== fixture.declarationRevision) ||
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
          issuedFromFixtureDeclaration(grant, fixture, declaration.revision) &&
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
            ...(approval.decision.retained ? [["persisted consent evidence", approval.decision.retained] as const] : []),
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
      // A member with no value (undefined, or null in a product's own artifact) counts as omitted; every other member must
      // match in both directions.
      const presented = (shownOrArtifact: Readonly<Record<string, unknown>> | undefined) =>
        Object.fromEntries(Object.entries(shownOrArtifact ?? {}).filter(([, value]) => value !== undefined && value !== null));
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
      const issued = grantFrom(control.decision);
      const observed = await select(fixture, plainRequest, undefined);
      if ("verdict" in observed) {
        return observed.verdict;
      }
      if (
        "refusal" in observed ||
        !reviewShowsPlainStream(observed.review.shown.streams) ||
        !issued || !plainGrant(issued, fixture)
      ) {
        return fail("The original decision did not use the independently provisioned declaration floor.");
      }
      const revision = await arrange("publishNextDeclaration", fixture.publishNextDeclaration);
      if (
        revision === null || (revision.version !== undefined && (revision.version.trim() === "" || revision.version === issuedDeclarationRevision(issued))) ||
        !exactStrings(revision.required, [FIXTURE.floor, FIXTURE.removable])
      ) {
        return notRun(
          reason.fixture(
            "replacement-declaration-readback",
            "The replacement declaration with a different floor was not independently read back."
          )
        );
      }
      const change = await observeChangedSelectionRevision(fixture, issued, revision);
      if ("verdict" in change) return change.verdict;
      const challenged = await withExchangeLog(() => decidingRun(() => observed.review.approve()));
      const decision = challenged.value;
      if (!decision) {
        return inconclusive("The adapter did not observe the approval result after the revision change.", change.evidence);
      }
      const evidence = [...change.evidence, ...(challenged.exchanges.length ? challenged.exchanges : decisive(decision.outcome))];
      if (!acceptedOutcome(decision.outcome)) {
        return decision.outcome.status >= 400 && !isNonDecision(decision.outcome.status)
          ? notRun(
              reason.productAnswered(
                "selectionFixture.approve",
                "The staged approval was refused after the revision change. No issued grant exists to verify which floor was frozen."
              ),
              evidence
            )
          : inconclusive(
              "The staged approval was refused after the revision change. No issued grant exists to verify which floor was frozen.",
              evidence
            );
      }
      const original = issuedDeclarationRevision(issued);
      const replied = grantFrom(decision);
      const originalFixture = { ...fixture, declarationSnapshot: () => ({}), ...(original !== undefined && { declarationRevision: original }) };
      const challengedGrantId = replied?.grant_id;
      if (typeof challengedGrantId !== "string" || challengedGrantId.trim() === "" ||
        challengedGrantId === issued.grant_id || challengedGrantId === change.grantId) {
        return notRun(reason.fixture("staged-approval-issuance", "A newly issued grant independently attributable to the staged approval."), evidence);
      }
      return original !== undefined && plainGrant(replied, originalFixture)
        ? pass(evidence)
        : fail("The grant did not freeze the original declaration revision and floor.", evidence);
    }
  ),
  selectionCase(
    "AS-51",
    "refresh-keeps-frozen-floor",
    "The same grant returned after refresh preserves its exact stream floor after a declaration change.",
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
      const refresh = first.decision.refresh;
      if (!refresh) {
        return notRun(
          reason.fixture(
            "ordinary-refresh-exchange",
            "The fixture did not capture the normal refresh exchange for this grant."
          )
        );
      }
      const revision = await arrange("publishNextDeclaration", fixture.publishNextDeclaration);
      if (
        revision === null || (revision.version !== undefined && (revision.version.trim() === "" || revision.version === issuedDeclarationRevision(issued))) ||
        !exactStrings(revision.required, [FIXTURE.floor, FIXTURE.removable])
      ) {
        return notRun(
          reason.control(
            "selectionFixture.publishNextDeclaration",
            "The replacement declaration with a different floor was not independently read back."
          )
        );
      }
      const change = await observeChangedSelectionRevision(fixture, issued, revision);
      if ("verdict" in change) return change.verdict;
      const challenged = await withExchangeLog(() => decidingRun(refresh));
      const outcome = challenged.value;
      if (!outcome) {
        return inconclusive("The fixture recorded no refresh outcome.", change.evidence);
      }
      const evidence = [...change.evidence, ...(challenged.exchanges.length ? challenged.exchanges : decisive(outcome))];
      const refreshed = grantFrom({ outcome });
      if (refreshed === undefined || refreshed.grant_id !== issued.grant_id) {
        return inconclusive("The refresh did not return a verifiable result for the original grant.", evidence);
      }
      const stream = singleStream(refreshed.streams);
      return stream?.name === FIXTURE.stream && exactStrings(stream.required_fields, [FIXTURE.floor]) &&
        object(refreshed.client)?.client_id === fixture.clientId && object(refreshed.source)?.id === FIXTURE.source &&
        issuedDeclarationRevision(refreshed) === issuedDeclarationRevision(issued)
        ? pass(evidence)
        : fail("The refreshed grant did not preserve its original binding and required-fields set.", evidence);
    }
  ),
  selectionCase(
    "AS-53",
    "instant-minimum-keeps-exact-window",
    "An exact date-time minimum can be approved. Narrowing either bound by one nanosecond within the wider request is refused.",
    async (fixture) => {
      const stream = {
        name: FIXTURE.dateTime,
        fields: [FIXTURE.instantField],
        time_range: INSTANT_MINIMUM_CEILING,
        minimum: { time_range: instantMinimum },
        necessity: "required",
      };
      const request = detail([stream]);
      const chooseWindow = (timeRange: typeof instantMinimum) =>
        select(fixture, request, { streams: [{ name: stream.name, fields: stream.fields, timeRange }] }, undefined, false, true);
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
    "The issued date-time constraint keeps both approved instants at full precision, regardless of offset spelling.",
    async (fixture) => {
      const stream = { name: FIXTURE.dateTime, fields: [FIXTURE.instantField], time_range: INSTANT_RANGE };
      const result = await finish(await select(fixture, detail([stream]), { streams: [{ name: FIXTURE.dateTime }] }), {
        acceptRequired: true,
      });
      if ("verdict" in result) {
        return result.verdict;
      }
      const row = singleStream(grantFrom(result.decision)?.streams);
      const constraint = object(row?.time_constraint);
      return row?.name === FIXTURE.dateTime &&
        constraint?.field === FIXTURE.instantField &&
        constraint.type === "date-time" &&
        typeof constraint.since === "string" &&
        compareConsentTimes(constraint.since, INSTANT_RANGE.since, "date-time") === 0 &&
        typeof constraint.until === "string" &&
        compareConsentTimes(constraint.until, INSTANT_RANGE.until, "date-time") === 0
        ? pass(decisive(result.decision.outcome))
        : fail("The issued temporal constraint changed a bound or the retained declaration's field or type.");
    }
  ),
  selectionCase(
    "AS-27",
    "ordinary-bounds-accept-lowercase-and-actual-leap-second",
    "Ordinary bounds accept lowercase t and z, freeze an actual leap second before midnight, and reject :60 at an invalid UTC day or minute.",
    async (fixture) => {
      const stream = { name: FIXTURE.dateTime, fields: [FIXTURE.instantField] };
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
            !decision.outcome.refusedOnPage &&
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
    "For an ineligible stream, the required request returns a matched client denial without a code or grant; the separate optional grant omits the stream.",
    async (fixture) => {
      // The owner approves each review as presented, with no narrowing: Core 1250 only lets an AS offer narrowing (MAY),
      // and this record's subject is eligibility, not narrowing. Where an owner page cannot carry a narrowing edit through
      // to an approval (a date window is refused, any other edit answers stale_review), a narrowed control never runs.
      const mustKeepBoth = detail([required, { ...optional, necessity: "required" }]);
      const controlStep = await stepped("control: both streams eligible, approved as presented", async () =>
        finish(await select(fixture, mustKeepBoth, undefined))
      );
      if ("refused" in controlStep) {
        // The control names only eligible instances, so a refusal here is not the ineligibility under test: the kit or
        // the request is at fault, and no arm is judged.
        return inconclusive(`${refusedText(controlStep.refused)} on the matched control, before any ineligible handle was named.`);
      }
      const control = controlStep.value;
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
      // The optional stream is made ineligible from the request side, on its own row only (Core 1220, 1226): the owner's
      // connections and the declaration stay as they are. The real arm names this client's handle for a live instance of
      // another source the owner holds (it exists and is well formed); the ghost arm names the issued handle with its last
      // character changed. Both are run and recorded; the real arm decides when the target supplies one.
      const arm = async (handle: string, label: string, realHandle = false): Promise<CaseVerdict> => {
        const ineligible = { ...optional, instance_ids: [handle] };
        const afterStep = await stepped(`required-ineligible arm (${label})`, async () =>
          finish(await select(fixture, detail([required, { ...ineligible, necessity: "required" }]), undefined))
        );
        // This is a separate client transaction. A missing or wrong required-arm
        // result must never prevent observation of the optional fallback.
        const fallbackStep = await stepped(`optional fallback (${label})`, async () =>
          finish(await select(fixture, detail([required, ineligible]), undefined))
        );
        const requiredResult = "refused" in afterStep ? undefined : afterStep.value;
        const decision = requiredResult && "decision" in requiredResult ? requiredResult.decision : undefined;
        // A matched refusal says what the client received. Missing issuance evidence is not an empty inventory.
        const terminalDenial = decision && terminalSelectionRefusal(decision.outcome, "access_denied") &&
          !hasObservedIssuance(decision);
        const wrongRequired = decision && (
          hasObservedIssuance(decision) ||
          (decision.outcome.redirect && decision.outcome.redirect.provenance !== "owner-route" && !terminalDenial)
        );
        if (wrongRequired && decision) {
          return fail("The required ineligible stream did not end in an access_denied-only callback.", decisive(decision.outcome));
        }

        if ("refused" in fallbackStep) {
          return inconclusive(`${refusedText(fallbackStep.refused)}; no matched optional client answer was captured.`);
        }
        const optionalResult = fallbackStep.value;
        if ("verdict" in optionalResult) {
          return optionalResult.verdict;
        }
        if (realHandle && terminalSelectionRefusal(optionalResult.decision.outcome, "invalid_authorization_details")) {
          return fail(
            "The optional fallback returned invalid_authorization_details for an otherwise valid, owner-dependent selection.",
            decisive(optionalResult.decision.outcome)
          );
        }
        if (!realHandle && terminalSelectionRefusal(optionalResult.decision.outcome, "invalid_authorization_details")) {
          // The ghost handle alone cannot decide this record: a malformed-details answer may refuse the
          // nonexistent handle itself rather than the ineligible optional stream, so it is neither the
          // required omission (pass) nor a wrong refusal of a real ineligible instance (fail).
          return notRun(
            reason.fixture(
              "real-ineligible-instance",
              "A live instance of another source the owner holds (controls.otherSourceInstance): the ghost handle alone cannot decide whether invalid_authorization_details answers the ineligible optional stream or the nonexistent handle."
            ),
            decisive(optionalResult.decision.outcome)
          );
        }
        if (refusedWithoutGrant(optionalResult.decision)) {
          return notRun(
            reason.productAnswered(
              "selectionFixture.submit",
              "The deployment did not issue a grant for the matched optional fallback."
            )
          );
        }
        const optionalVerdict = optionalIneligibleGrantVerdict(
          fixture,
          optionalResult.decision,
          terminalDenial && decision ? decision.outcome : undefined
        );
        if (optionalVerdict.outcome !== "pass") {
          return optionalVerdict;
        }
        if (!terminalDenial) {
          if ("refused" in afterStep) {
            return inconclusive(`${refusedText(afterStep.refused)}; no matched required callback was captured.`);
          }
          return requiredResult && "verdict" in requiredResult
            ? requiredResult.verdict
            : inconclusive(
                "The optional fallback was observed, but the required stream did not yield a matched client refusal callback."
              );
        }
        return optionalVerdict;
      };
      const other = await fixture.otherSourceInstanceId?.();
      const ghost = await arm(ineligibleHandle(fixture.instanceId), "an issued handle with its last character changed");
      if (!other) {
        return ghost;
      }
      const real = await arm(other, "an instance of another source the owner holds", true);
      // Both arms are recorded in the verdict that rests on the real instance. A ghost handle answered differently from a
      // real ineligible instance is an AS-54 equivalence finding.
      if (real.outcome === "fail") {
        const note = `Arms: real instance of another source -> ${real.outcome}; ghost handle (last character changed) -> ${ghost.outcome}.${
          ghost.outcome === real.outcome ? "" : " The two arms were answered differently: an AS-54 equivalence finding."
        }`;
        return { ...real, detail: `${real.detail} ${note}` };
      }
      return real;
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
        return classifyUnacceptedTerms(result.refusal);
      }
      if (!exactTerms(result.review.shown, fixture.clientId)) {
        return fail("The revised final review has terms the recipient did not authorize.");
      }
      const completed = await finish(result);
      if ("verdict" in completed) {
        return completed.verdict;
      }
      return classifyUnacceptedTerms(completed.decision);
    }
  ),
] as const;
