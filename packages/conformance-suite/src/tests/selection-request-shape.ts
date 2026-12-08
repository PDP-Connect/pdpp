// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SelectionOutcome } from "../harness/adapter.ts";
import { unavailableHook } from "../harness/adapter.ts";
import { isNonDecision } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, pass, unverified } from "../harness/runner.ts";
import type { SelectionFixture } from "../harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { CaseScope } from "../report/result.ts";

export const DATA_ACCESS = "https://pdpp.dev/data-access";
export const PURPOSE_CODE = "https://pdpp.dev/purpose/personalization";
export const PURPOSE_DESCRIPTION = "Organize the selected synthetic records into a reading list.";
export const RETENTION = { max_duration: "P30D", on_expiry: "delete" } as const;

export const DATE_RANGE = { since: "2026-01-01", until: "2026-02-01" };
export const MINIMUM_RANGE = { since: "2026-01-10", until: "2026-01-21" };
export const INSTANT_RANGE = {
  since: "2026-01-01T01:00:00.123456789+01:00",
  until: "2026-01-01T00:00:00.123456790Z",
};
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
  fields: [FIXTURE.minimum],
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

function atOwnerReview(attempt: Attempt): boolean {
  return !!(
    attempt?.choose &&
    (accepted(attempt.outcome) || (attempt.outcome.status === 200 && attempt.outcome.errorCode === undefined))
  );
}

interface ShapeVariation {
  readonly label: string;
  readonly withChange: readonly unknown[];
}

async function validateControl(fixture: SelectionFixture, valid: readonly unknown[]): Promise<CaseVerdict | undefined> {
  const staged = await fixture.submit(valid);
  if (staged === null) {
    return unverified("No target observation for the valid control.");
  }
  if (atOwnerReview(staged)) {
    return undefined;
  }
  if (isNonDecision(staged.outcome.status)) {
    return unverified(`The valid selection control returned HTTP ${staged.outcome.status}, which is not a decision.`);
  }
  // Every record these cases cite is a refusal duty. A refused valid control shows no refusal that the invalid
  // variant caused, so it decides none of them: the target must let a valid control reach owner review.
  return unverified(
    `A valid selection control that reaches owner review: the control answered HTTP ${staged.outcome.status} and did not reach it, so a refusal of the invalid variants cannot be attributed to them.`,
    undefined,
    { cause: "target" }
  );
}

/** A variant's verdict, and whether it reached owner review, which contradicts the refusal duty on its own. */
async function validateVariation(
  fixture: SelectionFixture,
  { label, withChange }: ShapeVariation
): Promise<{ readonly verdict?: CaseVerdict; readonly reachedReview?: true }> {
  const rejected = await fixture.submit(withChange);
  if (!rejected) {
    return { verdict: unverified(`No target observation for ${label}.`) };
  }
  if (rejected.choose) {
    return { verdict: fail(`${label} reached owner review before rejection.`), reachedReview: true };
  }
  if (isNonDecision(rejected.outcome.status)) {
    return { verdict: unverified(`${label} returned HTTP ${rejected.outcome.status}, which is not a decision.`) };
  }
  if (!denied(rejected.outcome, "invalid_authorization_details")) {
    return { verdict: fail(`${label} did not receive invalid_authorization_details before owner review.`) };
  }
  return {};
}

function requestShape(
  scope: CaseScope,
  name: string,
  assertion: string,
  validDetail: readonly unknown[],
  variants: readonly ShapeVariation[],
  additionalControls: readonly (readonly unknown[])[] = []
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
        return unverified(
          unavailableHook(
            adapter,
            "selectionFixture",
            "Requires a disposable OAuth/RAR selectionFixture with an independently provisioned public declaration."
          )
        );
      }
      let control: CaseVerdict | undefined;
      for (const valid of [validDetail, ...additionalControls]) {
        // biome-ignore lint/performance/noAwaitInLoops: Each control uses a separate transaction on the same fixture.
        control ??= await validateControl(fixture, valid);
      }
      for (const { label, withChange } of variants) {
        // biome-ignore lint/performance/noAwaitInLoops: Each comparison starts a fresh transaction on the same fixture.
        const { verdict, reachedReview } = await validateVariation(fixture, { label, withChange });
        // An invalid variant that reached owner review contradicts the refusal duty whatever the controls did.
        // Any other wrong reply counts only once a valid control has shown the target accepts what is valid.
        if (verdict && (control === undefined || reachedReview)) {
          return verdict;
        }
      }
      return control ?? pass();
    },
  };
}

function variant(label: string, changes: Readonly<Record<string, unknown>>): ShapeVariation {
  return { label, withChange: [detail([{ ...mainStream, ...changes }])] };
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
      variant("a date-time bound on a date field", { time_range: { since: INSTANT_RANGE.since }, minimum: undefined }),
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
      variant("an undeclared minimum field", { minimum: { fields: ["never_declared"] } }),
      variant("a declared minimum field outside the request ceiling", { minimum: { fields: [FIXTURE.outside] } }),
    ]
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
    ]
  ),
  requestShape(
    { requirementId: "AS-53" },
    "minimum-time-window-requires-declared-time-field",
    "The same untimed stream reaches review without a minimum window and is refused with one.",
    [detail([optionalStream])],
    [
      {
        label: "minimum window on a stream without consent_time_field",
        withChange: [detail([{ ...optionalStream, minimum: { time_range: MINIMUM_RANGE } }])],
      },
    ]
  ),
] as const;
