// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SelectionOutcome } from "../harness/adapter.ts";
import { unavailableHook } from "../harness/adapter.ts";
import { isNonDecision } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type {
  OwnerSelection,
  OwnerSelectionResult,
  SelectionDecision,
  SelectionFixture,
} from "../harness/selection-fixture.ts";
import { DECLARATION_ACCEPTANCE_INPUT, SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { CaseScope } from "../report/result.ts";
import { INPUT, isUndecidedOutcome, ownerOf, reason } from "../report/verdict.ts";
import type { PublicRefusalAnswer } from "./public-refusal-answer.ts";
import { classifyPublicRefusalAnswer, isErrorCode, isTemporaryError } from "./public-refusal-answer.ts";

export const DATA_ACCESS = "https://pdpp.dev/data-access";
export const PURPOSE_CODE = "https://pdpp.dev/purpose/personalization";
export const PURPOSE_DESCRIPTION = "Organize the selected synthetic records into a reading list.";
export const RETENTION = { max_duration: "P30D", on_expiry: "delete" } as const;

const DISPLAY_DURATION =
  /^(?:P(?:(?<days>\d{1,9})D(?:T(?<afterDays>\d{1,9})H)?|T(?<hours>\d{1,9})H)|(?<amount>\d{1,9}(?:\.\d{1,9})?)(?:\s+|[-‑–])(?<unit>days?|hours?))$/iu;

/** Duration equivalence for human display only. This never accepts another form on the protocol wire. */
export function displayedRetentionHours(wording: string): number | undefined {
  const groups = DISPLAY_DURATION.exec(wording.trim())?.groups;
  if (!groups) {
    return;
  }
  const { amount, unit, days, afterDays, hours } = groups;
  return amount === undefined
    ? Number(days ?? 0) * 24 + Number(afterDays ?? hours ?? 0)
    : Number(amount) * (unit?.toLowerCase().startsWith("day") ? 24 : 1);
}

export const DATE_RANGE = { since: "2026-01-01", until: "2026-02-01" };
export const MINIMUM_RANGE = { since: "2026-01-10", until: "2026-01-21" };
export const INSTANT_RANGE = {
  since: "2026-01-01T01:00:00.123456789+01:00",
  until: "2026-01-01T00:00:00.123456790Z",
};
// Both bounds of the request and of its minimum are date-times, so the pair is consistent: only the retained consent_time_field's
// format (FIXTURE.timeFieldFormat, a date) makes either wrong. The valid control is the date-bounded mainStream.
const DATE_TIME_RANGE = { since: "2026-01-01T00:00:00Z", until: "2026-02-01T00:00:00Z" };
const DATE_TIME_MINIMUM_RANGE = { since: "2026-01-10T00:00:00Z", until: "2026-01-21T00:00:00Z" };
const INSTANT_MINIMUM = {
  since: "2026-01-01T00:00:00.123456789Z",
  until: "2026-01-01T01:00:00.123456790+01:00",
};

export const mainStream = {
  name: FIXTURE.stream,
  fields: [FIXTURE.minimum, FIXTURE.removable],
  time_range: DATE_RANGE,
  minimum: { fields: [FIXTURE.minimum], time_range: MINIMUM_RANGE },
} as const;

const optionalStream = { name: FIXTURE.optional, fields: [FIXTURE.floor] };
const dateTimeStream = {
  name: FIXTURE.dateTime,
  // The suite's own fixture declares fixture_events with only id and event_at, so the request names a declared field.
  fields: [FIXTURE.instantField],
  time_range: INSTANT_RANGE,
  minimum: { time_range: INSTANT_MINIMUM },
};

export function detail(streams: readonly unknown[], overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    type: DATA_ACCESS,
    source: { id: FIXTURE.source },
    access_mode: "continuous",
    purpose_code: PURPOSE_CODE,
    purpose_description: PURPOSE_DESCRIPTION,
    retention: RETENTION,
    streams,
    ...overrides,
  };
}

export function accepted(outcome: SelectionOutcome): boolean {
  if (outcome.status !== 201 || outcome.errorCode !== undefined) {
    return false;
  }
  let body: unknown = outcome.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return false;
    }
  }
  const response = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return [response.request_uri, response.session_id].some((handle) => typeof handle === "string" && handle.length > 0);
}

/** Acceptance for later OAuth/owner decisions, whose result shape is not an RFC 9126 PAR response. */
export function acceptedOutcome(outcome: SelectionOutcome): boolean {
  return outcome.status >= 200 && outcome.status < 300 && outcome.errorCode === undefined;
}

export function denied(outcome: SelectionOutcome, code: string): boolean {
  return outcome.status === 400 && outcome.errorCode === code;
}

/** A decoded refusal in a later OAuth/owner decision. */
export function deniedOutcome(outcome: SelectionOutcome, code: string): boolean {
  return outcome.status >= 200 && outcome.status < 500 && outcome.errorCode === code;
}

type Attempt = Awaited<ReturnType<SelectionFixture["submit"]>>;

/** Observe the transaction's review or refusal; the presence of a callback to open it does not show either. */
const choosingThrew = new WeakSet<object>();

async function openSelection(attempt: NonNullable<Attempt>, details: readonly unknown[]) {
  try {
    return (await attempt.choose?.(selectionOf(details))) ?? null;
  } catch {
    choosingThrew.add(attempt);
    return null;
  }
}

/** The kit's route into owner review is absent or declined every time: a missing control, not an answer that changes. */
function noOwnerReviewRoute(attempt: NonNullable<Attempt>): boolean {
  return attempt.choose === undefined;
}

interface ShapeVariation {
  /**
   * Only the source declaration makes this request invalid, so Core defers it to owner review when acceptance is per owner.
   * `control` is the valid request that differs from it only by that dependence.
   */
  readonly declarationDependent?: {
    /**
     * Set when the variant uses a capability its control does not, so a public unsupported-capability refusal (Core 1218,
     * 1222) could look like a declaration-dependent one: the valid request that uses it on a stream that supports it.
     */
    readonly capability?: { readonly name: string; readonly witness: readonly unknown[] };
    readonly control: readonly unknown[];
  };
  readonly label: string;
  readonly withChange: readonly unknown[];
}

async function validateControl(fixture: SelectionFixture, valid: readonly unknown[]): Promise<CaseVerdict | undefined> {
  const staged = await fixture.submit(valid);
  if (staged === null) {
    return inconclusive("No target observation for the valid control.");
  }
  const opened = await openSelection(staged, valid);
  if (opened && "review" in opened) {
    return undefined;
  }
  if (isNonDecision(staged.outcome.status)) {
    return inconclusive(
      `The valid selection control returned HTTP ${staged.outcome.status}, which is not a decision.`,
      undefined
    );
  }
  // Every record these cases cite is a refusal duty. A refused valid control shows no refusal that the invalid
  // variant caused, so it decides none of them: the target must let a valid control reach owner review.
  return staged.outcome.status >= 400
    ? notRun(
        reason.productAnswered(
          "selectionFixture.submit",
          `An authenticated review of the valid selection control or its terminal refusal: it answered HTTP ${staged.outcome.status} without showing the review, so a refusal of the invalid variants cannot be attributed to them.`
        )
      )
    : inconclusive(
        `An authenticated review of the valid selection control or its terminal refusal: it answered HTTP ${staged.outcome.status} without showing the review, so a refusal of the invalid variants cannot be attributed to them.`
      );
}

/** What the target did with one invalid variant before anything is known about whose state decides it. */
type Review = Extract<OwnerSelectionResult, { review: unknown }>["review"];

type Observation =
  | { readonly kind: "unobserved" }
  | { readonly kind: "unobserved-entry"; readonly status: number; readonly routeAbsent: boolean }
  | { readonly kind: "non-decision"; readonly status: number }
  | { readonly kind: "reached-review"; readonly review: Review }
  | { readonly kind: "refused-after-entry"; readonly decision: SelectionDecision }
  | { readonly kind: "refused-in-public" }
  | { readonly kind: "answered"; readonly status: number; readonly code: string | undefined };

async function observeVariation(fixture: SelectionFixture, { withChange }: ShapeVariation): Promise<Observation> {
  const attempt = await fixture.submit(withChange);
  if (!attempt) {
    return { kind: "unobserved" };
  }
  const { status, errorCode } = attempt.outcome;
  // A redirect is not an answer: the owner's sign-in or review may sit behind it, so it is followed, not skipped.
  const redirected = status >= 300 && status < 400;
  if (isNonDecision(status) && !redirected) {
    return { kind: "non-decision", status };
  }
  if (denied(attempt.outcome, "invalid_authorization_details")) {
    return { kind: "refused-in-public" };
  }
  // A terminal OAuth error on the request itself, before any owner sign-in, is a public answer: it is not routed into review.
  if (
    status >= 400 &&
    status < 500 &&
    errorCode !== undefined &&
    isErrorCode(errorCode) &&
    !isTemporaryError(errorCode)
  ) {
    return { kind: "answered", status, code: errorCode };
  }
  if (attempt.choose || redirected) {
    const opened = await openSelection(attempt, withChange);
    if (!opened) {
      return { kind: "unobserved-entry", status, routeAbsent: noOwnerReviewRoute(attempt) };
    }
    return "review" in opened
      ? { kind: "reached-review", review: opened.review }
      : { kind: "refused-after-entry", decision: opened.refusal };
  }
  return { kind: "answered", status, code: errorCode };
}

/** The owner selection that approves the streams a variant requested, as far as the request names them. */
function selectionOf(change: readonly unknown[]): OwnerSelection {
  const streams = change.flatMap((entry) => {
    const rows = (entry as { streams?: unknown }).streams;
    return Array.isArray(rows) ? rows : [];
  });
  return {
    streams: streams.flatMap((row) => {
      const { name, fields } = (row ?? {}) as { name?: unknown; fields?: unknown };
      return typeof name === "string"
        ? [
            {
              name,
              ...(Array.isArray(fields) ? { fields: fields.filter((f): f is string => typeof f === "string") } : {}),
            },
          ]
        : [];
    }),
  };
}

/** Members an ordinary owner decline can carry (RFC 6749 4.1.2.1, RFC 9207). Anything else is not shown to equal one. */
const DECLINE_MEMBERS = new Set(["error", "error_description", "error_uri", "state", "iss"]);

/** Words that name the declaration or the variant's declaration-dependent member: a client must never be told them (Core 1222, 1228). */
const DECLARATION_WORDS = [
  FIXTURE.outside,
  "never_declared",
  "consent_time_field",
  FIXTURE.timeField,
  FIXTURE.instantField,
  "declaration",
  "date-time",
  "time_range",
];

/** The members of the refusal's body, when it carries a JSON object (a string body is parsed). */
function refusalMembers(body: unknown): Record<string, unknown> | undefined {
  let parsed = body;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return;
    }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : undefined;
}

/**
 * The verdict of a declaration-dependent variant that was deferred to authenticated owner review, when acceptance is
 * per owner. access_denied is the one conforming terminal answer (Core 1222, 1228). It is a Pass only when every part holds:
 * no refusal reached the client before the owner interaction (the caller checked), the matched valid request reached review
 * (the caller checked), the answer is access_denied, and nothing the client sees names the declaration or differs from a
 * decline's members. A grant issued, another terminal code, or a leaking description is a Fail. A description or member
 * that only an ordinary decline's own wording could settle is Not run: the suite has no ordinary decline to compare it to.
 */
function reviewOutcome(decision: SelectionDecision | null, variation: ShapeVariation): CaseVerdict {
  if (!decision) {
    return inconclusive(`The owner's decision on ${variation.label} was not observed.`);
  }
  if (
    decision.issuance?.some(({ grant }) => {
      const id = grant && typeof grant === "object" ? (grant as { grant_id?: unknown }).grant_id : undefined;
      return typeof id === "string" && id.length > 0;
    })
  ) {
    return fail(
      `${variation.label} was deferred to owner review, which issued a grant for a selection the source declaration cannot support (Core 1228).`
    );
  }
  const members = refusalMembers(decision.outcome.body) ?? {};
  const present = (member: unknown) => typeof member === "string" && member.length > 0;
  if (
    present(members.code) ||
    present(members.access_token) ||
    (Array.isArray(members.authorization_details) && members.authorization_details.length > 0)
  ) {
    return notRun(
      reason.fixture(
        "transaction-specific-grant-evidence",
        `Issuance correlated to the request for ${variation.label}: the adapter did not supply transaction-specific grant evidence.`
      )
    );
  }
  const answer = decisionAnswer(decision);
  if (answer.kind !== "terminal-error") {
    return inconclusive(`A terminal answer for ${variation.label} after owner review: ${answer.kind}.`);
  }
  if (answer.code !== "access_denied") {
    return fail(
      `${variation.label} was deferred to owner review, which then answered the client ${answer.code}; an owner-dependent eligibility failure is reported as access_denied (Core 1222, 1228).`
    );
  }
  const text = JSON.stringify(members).toLowerCase();
  const named = DECLARATION_WORDS.find((word) => text.includes(word.toLowerCase()));
  if (named) {
    return fail(
      `${variation.label} was refused access_denied in owner review, but the client's answer names "${named}" from the source declaration; it must be that of an owner declining (Core 1222, 1228).`
    );
  }
  const unlike = Object.keys(members).filter((name) => !DECLINE_MEMBERS.has(name));
  if (present(members.error_description) || unlike.length > 0) {
    return notRun(
      reason.input(
        "ordinary-decline-answer",
        `An ordinary owner decline's answer to compare with: ${variation.label} was refused access_denied in owner review with ${
          unlike.length > 0 ? `member(s) ${unlike.join(", ")}` : "an error_description"
        }, and Core 1228 requires the error, error_description, parameters and headers of an owner declining. The suite shows no member naming the declaration, but cannot show it equals a decline's.`
      )
    );
  }
  return pass();
}

/**
 * The matched valid request, and the capability witness when the variant uses one, must each reach owner review. Without
 * that, a refusal of the variant could be a refusal of every request, or a public unsupported-capability refusal (Core 1218,
 * 1222), and not the declaration's. Returns the verdict that stops the variant, or undefined when both reached review.
 */
async function matchedControlsReachReview(
  fixture: SelectionFixture,
  variation: ShapeVariation,
  { control: matched, capability }: NonNullable<ShapeVariation["declarationDependent"]>
): Promise<CaseVerdict | undefined> {
  const unmatched = await validateControl(fixture, matched);
  if (unmatched) {
    return unmatched;
  }
  if (capability && (await validateControl(fixture, capability.witness))) {
    return notRun(
      reason.input(
        INPUT.capability("minimum-time-range"),
        `Independent evidence that the target publicly supports ${capability.name}, so a refusal of ${variation.label} can be attributed to the source declaration and not to a public unsupported-capability refusal (Core 1218, 1222): no valid request that uses it was accepted into owner review.`
      )
    );
  }
  return undefined;
}

/** A refusal before owner review is a Fail only beside the variant's own matched valid request reaching review. */
async function clientVisibleRefusal(
  fixture: SelectionFixture,
  variation: ShapeVariation,
  dependent: NonNullable<ShapeVariation["declarationDependent"]>,
  answer: string
): Promise<CaseVerdict> {
  return (
    (await matchedControlsReachReview(fixture, variation, dependent)) ??
    fail(
      `${variation.label} was refused with a client-visible ${answer} before any owner interaction, though its matched valid request reached review. Its acceptance is private owner state, so no answer may depend on it before the owner is authenticated (Core 1216, 1222, 2543).`
    )
  );
}

/** What the target said to a declaration-dependent variant that is neither a client-visible refusal nor an owner review. */
function undecided(
  observation: Exclude<Observation, { readonly kind: "reached-review" | "refused-after-entry" | "refused-in-public" }>,
  label: string
): CaseVerdict {
  if (observation.kind === "unobserved-entry") {
    if (observation.routeAbsent) {
      return notRun(
        reason.control(
          "selectionFixture.choose",
          `A route into authenticated owner review for ${label}: the target accepted the request (HTTP ${observation.status}), and the selection fixture's choose step is absent or returned no review.`
        )
      );
    }
    return inconclusive(
      `Authenticated owner review or a terminal refusal for ${label}: HTTP ${observation.status} did not establish either.`
    );
  }
  let said = "no target observation";
  if (observation.kind !== "unobserved") {
    said = `HTTP ${observation.status}, which is ${
      observation.kind === "answered"
        ? "neither a refusal as invalid_authorization_details nor an owner interaction"
        : "not a decision"
    }`;
  }
  return inconclusive(`A decision on ${label} from the target: ${said}.`);
}

/** A deferral to owner review is judged only once its matched valid requests reached review and the answer is the owner's. */
async function judgeDeferral(
  observation: Extract<Observation, { readonly kind: "reached-review" | "refused-after-entry" }>,
  variation: ShapeVariation,
  fixture: SelectionFixture,
  dependent: NonNullable<ShapeVariation["declarationDependent"]>
): Promise<CaseVerdict> {
  const decision =
    observation.kind === "reached-review" ? await observation.review.approve().catch(() => null) : observation.decision;
  const outcome = reviewOutcome(decision, variation);
  // A Fail or an input the suite lacks stands on the variant alone; a Pass needs the matched controls to have reached review.
  return outcome.outcome === "pass"
    ? ((await matchedControlsReachReview(fixture, variation, dependent)) ?? outcome)
    : outcome;
}

/**
 * One variant's verdict. Correlated terminal issuance of a public variant contradicts the refusal duty whatever the
 * controls did; another terminal refusal is attributable once valid controls reached review. A declaration-dependent variant is refused in public
 * when acceptance is public (access_denied there is a Fail). When acceptance is per owner it is deferred to the owner's review:
 * an access_denied that came only after the owner interaction, with its matched valid request reaching review, is a Pass; a
 * client-visible refusal before that interaction, a grant, another code or a leaking answer is a Fail.
 * Without a statement of whose state acceptance is, it is Not verified.
 */
function variantVerdict(
  observation: Observation,
  variation: ShapeVariation,
  fixture: SelectionFixture,
  controlVerdict: CaseVerdict | undefined
): CaseVerdict | Promise<CaseVerdict> {
  const { declarationDependent } = variation;
  const acceptance = fixture.declarationAcceptance;
  if (declarationDependent) {
    if (!acceptance) {
      return notRun(reason.input("declaration-acceptance", DECLARATION_ACCEPTANCE_INPUT));
    }
    if (acceptance.scope === "owner") {
      if (observation.kind === "reached-review" || observation.kind === "refused-after-entry") {
        return judgeDeferral(observation, variation, fixture, declarationDependent);
      }
      if (observation.kind === "refused-in-public") {
        return clientVisibleRefusal(fixture, variation, declarationDependent, "invalid_authorization_details");
      }
      return observation.kind === "answered" && observation.code !== undefined
        ? clientVisibleRefusal(fixture, variation, declarationDependent, observation.code)
        : undecided(observation, variation.label);
    }
  }
  return publicVerdict(observation, variation.label, controlVerdict);
}

/** What the owner's decision on an invalid request finally answered: a grant, a refusal, or nothing that decides. */
function decisionAnswer(decision: SelectionDecision | null): PublicRefusalAnswer {
  if (!decision) {
    return { kind: "pending", detail: "the owner's approval was not observed" };
  }
  const issued = decision.issuance?.some(({ grant }) => {
    const id = grant && typeof grant === "object" ? (grant as { grant_id?: unknown }).grant_id : undefined;
    return typeof id === "string" && id.length > 0;
  });
  if (issued) {
    return { kind: "issued", artifact: "grant" };
  }
  const { outcome } = decision;
  if (denied(outcome, "invalid_authorization_details")) {
    return { kind: "terminal-error", code: "invalid_authorization_details" };
  }
  const body =
    typeof outcome.body === "object" && outcome.body !== null ? (outcome.body as Record<string, unknown>) : {};
  const code = outcome.errorCode ?? (typeof body.error === "string" ? body.error : undefined);
  if (isNonDecision(outcome.status) || code === undefined || !isErrorCode(code) || isTemporaryError(code)) {
    return {
      kind: "pending",
      detail: "the owner's approval had no classified terminal answer or transaction-specific grant evidence",
    };
  }
  return { kind: "terminal-error", code };
}

/**
 * Judge the final answer to an invalid request in public. A request that reached review is not judged for that: the owner
 * approves it and what the AS then issues or refuses decides (Core 1218 lets an AS check after sign-in).
 */
async function publicVerdict(
  observation: Observation,
  label: string,
  controlVerdict: CaseVerdict | undefined
): Promise<CaseVerdict> {
  let answer: PublicRefusalAnswer;
  switch (observation.kind) {
    case "reached-review":
      answer = await observation.review
        .approve()
        .then(
          decisionAnswer,
          () => ({ kind: "pending", detail: "the owner's approval could not be completed" }) as const
        );
      break;
    case "refused-after-entry":
      answer = decisionAnswer(observation.decision);
      break;
    case "refused-in-public":
      answer = { kind: "terminal-error", code: "invalid_authorization_details" };
      break;
    case "answered":
      answer =
        observation.status >= 400 &&
        observation.status < 500 &&
        observation.code &&
        observation.code !== "invalid_authorization_details" &&
        isErrorCode(observation.code) &&
        !isTemporaryError(observation.code)
          ? { kind: "terminal-error", code: observation.code }
          : { kind: "pending", detail: `HTTP ${observation.status} did not establish a terminal answer` };
      break;
    case "unobserved-entry":
      return undecided(observation, label);
    case "non-decision":
      return controlVerdict ?? undecided(observation, label);
    default:
      // "unobserved": the fixture showed nothing for this variant.
      return controlVerdict ?? inconclusive(`No target observation for ${label}.`);
  }
  const result = classifyPublicRefusalAnswer(answer);
  if (result.kind === "accepted") {
    return fail(`${label}: ${result.detail}.`);
  }
  if (result.kind === "refused") {
    return controlVerdict ?? pass();
  }
  if (result.kind === "wrong-refusal") {
    return controlVerdict ?? fail(`${label}: ${result.detail}; expected invalid_authorization_details.`);
  }
  return controlVerdict ?? inconclusive(`A terminal answer for ${label}: ${result.detail}.`);
}

/**
 * One verdict from the parts that decide it: any Fail stands, then every undecided part together (each part's reason,
 * led by a part whose reason the developer owns), else a pass.
 */
function combine(verdicts: readonly CaseVerdict[]): CaseVerdict {
  const failed = verdicts.find(({ outcome }) => outcome === "fail");
  if (failed) {
    return failed;
  }
  const open = verdicts.filter(isUndecidedOutcome);
  const [first] = open;
  if (!first) {
    return pass();
  }
  if (open.length === 1) {
    return first;
  }
  const joined = [...new Set(open.map(({ reason: { text } }) => text))].join(" ");
  // A stop carries its owner in its reason code. A reason the developer owns leads.
  const lead = open.find(({ reason: { code } }) => ownerOf(code) !== "suite") ?? first;
  // The spread loses the pairing of reason code and outcome; the lead keeps its own code, so the pairing holds.
  return { ...lead, reason: { ...lead.reason, text: joined } } as typeof lead;
}

function requestShape(
  scope: CaseScope,
  name: string,
  assertion: string,
  validDetail: readonly unknown[],
  variants: readonly ShapeVariation[],
  additionalControls: readonly (readonly unknown[])[] = [],
  /** Each record this case decides, with the variants (by position) whose answers decide it. Absent: one verdict. */
  records?: Readonly<Record<string, readonly number[]>>
): ConformanceCase {
  const scopeId = scope.requirementId ?? scope.clauseId;
  return {
    ...scope,
    caseId: `${scopeId}/${name}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.selectionFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "selectionFixture",
            unavailableHook(
              adapter,
              "selectionFixture",
              "Requires a disposable OAuth/RAR selectionFixture with an independently provisioned public declaration."
            )
          )
        );
      }
      let control: CaseVerdict | undefined;
      for (const valid of [validDetail, ...additionalControls]) {
        // biome-ignore lint/performance/noAwaitInLoops: Each control uses a separate transaction on the same fixture.
        control ??= await validateControl(fixture, valid);
      }
      const verdicts: CaseVerdict[] = [];
      for (const variation of variants) {
        // biome-ignore lint/performance/noAwaitInLoops: Each comparison starts a fresh transaction on the same fixture.
        const observation = await observeVariation(fixture, variation);
        verdicts.push(await variantVerdict(observation, variation, fixture, control));
      }
      const overall = combine(verdicts.length > 0 ? verdicts : [control ?? pass()]);
      if (!records) {
        return overall;
      }
      const byRecord = Object.fromEntries(
        Object.entries(records).map(([id, indexes]) => [id, combine(indexes.flatMap((index) => verdicts[index] ?? []))])
      );
      return { ...overall, byRecord };
    },
  };
}

function variant(
  label: string,
  changes: Readonly<Record<string, unknown>>,
  /** For a request only the declaration makes invalid: the valid request that differs from it only by that dependence. */
  matchedControl?: readonly unknown[]
): ShapeVariation {
  return {
    label,
    withChange: [detail([{ ...mainStream, ...changes }])],
    ...(matchedControl && { declarationDependent: { control: matchedControl } }),
  };
}

const control = [detail([mainStream])];
const plain = { name: FIXTURE.stream, fields: [FIXTURE.minimum] };
const withResource = { ...plain, resources: ["fixture-resource"] };

export const SELECTION_REQUEST_SHAPE_CASES = [
  requestShape(
    { requirementId: "AS-1" },
    "unsupported-detail-type",
    "A valid Core detail reaches review, and a request that additionally contains an unsupported detail type is refused.",
    control,
    [
      {
        label: "an unsupported second detail",
        withChange: [...control, { type: "https://pdpp-conformance.invalid/types/unsupported" }],
      },
    ]
  ),
  requestShape(
    { clauseId: "6.6-6" },
    "unknown-detail-member",
    "The AS rejects an otherwise valid Core detail with an unknown member.",
    control,
    [{ label: "an unknown detail member", withChange: [detail([mainStream], { fixture_unknown: true })] }]
  ),
  requestShape(
    { requirementId: "AS-24" },
    "core-request-allows-only-one-data-access-detail",
    "Without a companion credential, one Core data-access detail reaches review and two valid Core details are refused.",
    [detail([plain])],
    [{ label: "two individually valid Core details", withChange: [detail([plain]), detail([optionalStream])] }],
    [[detail([optionalStream])]]
  ),
  requestShape(
    { clauseId: "6.11-4" },
    "wildcard-must-stand-alone",
    "An explicit all-fields wildcard stands alone in a fields list.",
    [detail([{ ...plain, fields: ["*"] }])],
    [
      {
        label: "mixed named and wildcard fields",
        withChange: [detail([{ ...plain, fields: ["*", FIXTURE.minimum] }])],
      },
      { label: "a duplicated wildcard", withChange: [detail([{ ...plain, fields: ["*", "*"] }])] },
    ]
  ),
  requestShape(
    { clauseId: "6.11-5" },
    "resources-require-single-instance",
    "A resource selection is valid with omitted instance selection, but not with more than one explicit instance.",
    [detail([withResource])],
    [
      {
        label: "resources with two explicit instance handles",
        withChange: [detail([{ ...withResource, instance_ids: ["fixture-1", "fixture-2"] }])],
      },
    ]
  ),
  requestShape(
    { requirementId: "AS-5" },
    "stream-field-selection-is-explicit-and-nonempty",
    "An explicit non-empty field selection reaches review, and missing or empty field selections are refused.",
    [detail([plain])],
    [
      { label: "a stream with neither fields nor view", withChange: [detail([{ name: FIXTURE.stream }])] },
      { label: "a stream with an empty fields array", withChange: [detail([{ ...plain, fields: [] }])] },
    ]
  ),
  requestShape(
    { requirementId: "AS-27" },
    "date-time-range-shape",
    "Valid full-date bounds reach review. Empty ranges, invalid dates, reversed bounds and wrong bound types are refused.",
    control,
    [
      variant("a range without bounds", { time_range: {}, minimum: undefined }),
      variant("an impossible calendar date", { time_range: { since: "2026-02-29" }, minimum: undefined }),
      // Only the retained consent_time_field's format (a date) makes a date-time bound the wrong type; the matched valid
      // request is the same one-bound range as a date.
      variant("a date-time bound on a date field", { time_range: { since: INSTANT_RANGE.since }, minimum: undefined }, [
        detail([{ ...mainStream, time_range: { since: DATE_RANGE.since }, minimum: undefined }]),
      ]),
      variant("equal bounds", { time_range: { since: DATE_RANGE.since, until: DATE_RANGE.since }, minimum: undefined }),
      variant("reversed bounds", {
        time_range: { since: DATE_RANGE.until, until: DATE_RANGE.since },
        minimum: undefined,
      }),
    ]
  ),
  requestShape(
    { requirementId: "AS-27" },
    "instant-time-range-shape",
    "Date-time ranges compare precise instants across offsets and reject wrong-type, invalid, or reversed bounds.",
    [detail([dateTimeStream])],
    [
      {
        // Only the retained consent_time_field's format (a date-time) makes a date bound the wrong type.
        declarationDependent: {
          control: [detail([{ ...dateTimeStream, time_range: { since: INSTANT_RANGE.since }, minimum: undefined }])],
        },
        label: "a date bound on a date-time field",
        withChange: [detail([{ ...dateTimeStream, time_range: { since: DATE_RANGE.since }, minimum: undefined }])],
      },
      {
        label: "a malformed date-time bound",
        withChange: [
          detail([{ ...dateTimeStream, time_range: { since: "2026-01-01T25:00:00Z" }, minimum: undefined }]),
        ],
      },
      {
        label: "instant bounds reversed across offsets",
        withChange: [
          detail([
            {
              ...dateTimeStream,
              time_range: { since: INSTANT_RANGE.until, until: INSTANT_RANGE.since },
              minimum: undefined,
            },
          ]),
        ],
      },
    ]
  ),
  requestShape(
    { requirementId: "AS-53" },
    "minimum-validates-field-members-and-ceiling",
    "A valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused.",
    control,
    [
      variant("an empty minimum", { minimum: {} }),
      variant("an unknown minimum member", { minimum: { ...mainStream.minimum, records: 1 } }),
      variant("a non-array minimum.fields", { minimum: { fields: FIXTURE.minimum } }),
      variant("an empty minimum.fields", { minimum: { fields: [] } }),
      variant("a duplicate minimum field", { minimum: { fields: [FIXTURE.minimum, FIXTURE.minimum] } }),
      // Only the declaration says this field is undeclared, and acceptance of the declaration can be private owner state.
      variant("an undeclared minimum field", { minimum: { fields: ["never_declared"] } }, control),
      variant("a declared minimum field outside the request ceiling", { minimum: { fields: [FIXTURE.outside] } }),
    ],
    [],
    // Each record keeps the variants that decide its own sentence (Core 6.15-1 to 6.15-3, 6.14-1, 6.15-16).
    {
      "6.14-1": [6],
      "6.15-1": [1],
      "6.15-2": [0, 1, 4, 6],
      "6.15-3": [2, 3, 5],
      "6.15-16": [0, 1, 2, 3, 4, 5, 6],
    }
  ),
  requestShape(
    { requirementId: "AS-53" },
    "minimum-validates-time-window-and-capability",
    "A valid minimum range reaches review. Partial, invalid, reversed and out-of-ceiling windows are refused.",
    control,
    [
      variant("minimum range without since", { minimum: { time_range: { until: MINIMUM_RANGE.until } } }),
      variant("minimum range without until", { minimum: { time_range: { since: MINIMUM_RANGE.since } } }),
      variant("wrong-type minimum bound", {
        minimum: { time_range: { ...MINIMUM_RANGE, since: INSTANT_RANGE.since } },
      }),
      variant("invalid calendar minimum bound", { minimum: { time_range: { ...MINIMUM_RANGE, since: "2026-01-40" } } }),
      variant("empty minimum window", { minimum: { time_range: { ...MINIMUM_RANGE, since: MINIMUM_RANGE.until } } }),
      variant("reversed minimum window", {
        minimum: { time_range: { since: MINIMUM_RANGE.until, until: MINIMUM_RANGE.since } },
      }),
      variant("minimum below the requested lower bound", {
        minimum: { time_range: { ...MINIMUM_RANGE, since: "2025-12-31" } },
      }),
      variant("minimum above the requested upper bound", {
        minimum: { time_range: { ...MINIMUM_RANGE, until: "2026-02-02" } },
      }),
      // The request's own range and its minimum are well-formed date-times of one format, so the grammar alone cannot refuse
      // them: only the retained consent_time_field, a date field in the declaration, makes their type wrong, and the
      // acceptance of that declaration can be private owner state. Its matched valid request is the date-bounded control.
      variant(
        `date-time bounds on a ${FIXTURE.timeFieldFormat} consent_time_field`,
        { time_range: DATE_TIME_RANGE, minimum: { fields: [FIXTURE.minimum], time_range: DATE_TIME_MINIMUM_RANGE } },
        control
      ),
    ],
    [],
    // The wrong-type bound in variant 2 mixes a date-time since with a date until, which no field type accepts: public grammar.
    {
      "6.15-6": [0, 1],
      "6.15-7": [2, 3, 8],
      "6.15-8": [4, 5],
      "6.15-9": [6, 7],
      "6.15-16": [0, 1, 2, 3, 4, 5, 6, 7, 8],
    }
  ),
  requestShape(
    { requirementId: "AS-53" },
    "minimum-time-window-requires-declared-time-field",
    "The same untimed stream reaches review without a minimum window and is refused with one.",
    [detail([optionalStream])],
    [
      {
        // Only the declaration says this stream has no consent_time_field; its valid request is the same stream with no window.
        // That request does not use a minimum window, so the refusal could be a public one of minimum windows: the valid
        // request that uses one (the date-bounded control) must have reached review too.
        declarationDependent: {
          capability: { name: "a minimum time window", witness: control },
          control: [detail([optionalStream])],
        },
        label: "minimum window on a stream without consent_time_field",
        withChange: [detail([{ ...optionalStream, minimum: { time_range: MINIMUM_RANGE } }])],
      },
    ],
    [],
    // No declared field is the 6.15-9 case; 6.15-7 needs a retained field, so it is judged in the case above.
    { "6.15-9": [0] }
  ),
] as const;
