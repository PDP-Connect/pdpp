// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Public selection validation. Tests of declaration-dependent capabilities
// require an adapter fixture published independently of owner state.

import type { SeededStream, SelectionOutcome, TargetAdapter } from "../harness/adapter.ts";
import { capturedExchanges, isNonDecision } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { SelectionDecision, SelectionFixture } from "../harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import { reason } from "../report/verdict.ts";
import { detail as requestDetail } from "./selection-request-shape.ts";

const NO_HOOK =
  "The adapter has no submitSelection hook, so selection-time validation cannot be observed. Closing this needs an adapter that can submit a selection request without approving it.";

/** Core Section 6 maps selection validation failures to this RFC 9396 code. */
const SELECTION_ERROR = "invalid_authorization_details";

/**
 * True only when the outcome is a decoded pushed-authorization-request success
 * (RFC 9126: HTTP 201 and a JSON body carrying a non-empty `request_uri`; the
 * in-process self-test target names its review handle `session_id`). A bare
 * 2xx, an empty body or a redirect is not evidence the ordinary selection reached
 * review, so it cannot serve as a positive control.
 */
export function reachedReview(outcome: SelectionOutcome): boolean {
  if (outcome.status !== 201) {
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
  const handle = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  return [handle.request_uri, handle.session_id].some((value) => typeof value === "string" && value.length > 0);
}

/**
 * One predicate for "the server accepted this selection". Only a 2xx decision with no error code counts.
 * Status 0, 1xx, a redirect, or any response carrying an error code is a non-decision or a refusal.
 */
const isAccepted = (outcome: SelectionOutcome) =>
  outcome.status === 201 && outcome.errorCode === undefined && reachedReview(outcome);
const acceptedNegative = (outcome: SelectionOutcome) => {
  if (outcome.status < 200 || outcome.status >= 300 || outcome.errorCode !== undefined) {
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
  const handle = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  return [handle.request_uri, handle.session_id].some((value) => typeof value === "string" && value.length > 0);
};
const isRefused = (outcome: SelectionOutcome) => outcome.status >= 400 || outcome.errorCode !== undefined;

function selectionControlNotAccepted(outcome: SelectionOutcome | null | undefined, text: string): CaseVerdict {
  return outcome && !isNonDecision(outcome.status) && isRefused(outcome)
    ? notRun(reason.productAnswered("submitSelection", text), capturedExchanges(outcome))
    : inconclusive(text, capturedExchanges(outcome));
}

/** What a request did on the owner-review path, where a target that keeps declaration checks private decides them. */
type ReviewObservation =
  | { readonly kind: "unreached" }
  | { readonly kind: "non-decision"; readonly status: number }
  | { readonly kind: "review"; readonly review: { readonly approve: () => Promise<SelectionDecision | null> } }
  | {
      readonly kind: "refused";
      readonly at: "entry" | "review";
      readonly status: number;
      readonly code: string | undefined;
    };

/**
 * Submit through the selection fixture and follow its choose step into owner review. A route that is absent, declined or
 * throws is `unreached`: a missing control, never an answer.
 */
async function observeReview(
  fixture: SelectionFixture,
  streams: readonly { readonly name: string; readonly fields: readonly string[]; readonly time_range?: unknown }[],
  /** The whole authorization detail, when the request under test is not just a stream list (a preset). */
  detail: unknown = requestDetail(streams)
): Promise<ReviewObservation> {
  const attempt = await fixture.submit([detail]);
  if (!attempt) {
    return { kind: "unreached" };
  }
  const { status, errorCode } = attempt.outcome;
  const redirected = status >= 300 && status < 400;
  if (isNonDecision(status) && !redirected) {
    return { kind: "non-decision", status };
  }
  if (status >= 400) {
    return { kind: "refused", at: "entry", status, code: errorCode };
  }
  if (!(attempt.choose || redirected)) {
    return { kind: "unreached" };
  }
  let opened: Awaited<ReturnType<NonNullable<typeof attempt.choose>>> | null = null;
  try {
    opened = (await attempt.choose?.({ streams: streams.map(({ name, fields }) => ({ name, fields })) })) ?? null;
  } catch {
    return { kind: "unreached" };
  }
  if (!opened) {
    return { kind: "unreached" };
  }
  return "review" in opened
    ? { kind: "review", review: opened.review }
    : { kind: "refused", at: "review", status: opened.refusal.outcome.status, code: opened.refusal.outcome.errorCode };
}

const REVIEW_ROUTE =
  "A route into the owner's review (selectionFixture.submit, then its choose step) that the target answered, so the check it keeps private can be observed.";

/** The verdict a control that did not reach owner review leaves: it shows no review a variant could be compared to. */
function reviewControlVerdict(observation: ReviewObservation, label: string): CaseVerdict | undefined {
  switch (observation.kind) {
    case "review":
      return;
    case "unreached":
      return notRun(reason.control("selectionFixture.choose", `${REVIEW_ROUTE} ${label} did not reach owner review.`));
    case "non-decision":
      return inconclusive(`${label} returned HTTP ${observation.status}, which is not a decision.`);
    case "refused":
      return notRun(
        reason.productAnswered(
          "selectionFixture.submit",
          `${label} was refused (HTTP ${observation.status}, "${observation.code ?? "no error code"}"), so a refusal of the request under test cannot be attributed to the one thing it changes.`
        )
      );
    default:
      return inconclusive(`${label} produced no observation.`);
  }
}

const issuedGrant = (decision: SelectionDecision) =>
  decision.issuance?.some(({ grant }) => {
    const id = grant && typeof grant === "object" ? (grant as { grant_id?: unknown }).grant_id : undefined;
    return typeof id === "string" && id.length > 0;
  }) === true;

/**
 * The time-range cases in a target that validates declarations only in owner review (Core 1218, 1222). The duty to reject
 * still binds the review: the matched ordinary request and a valid time_range request must reach review, then the request
 * under test must be refused at entry or in review (access_denied or invalid_authorization_details) and no grant issued.
 */
async function timeRangeInReview(
  adapter: TargetAdapter,
  incapable: { readonly name: string; readonly floor: string },
  capable: { readonly name: string; readonly floor: string; readonly since: string },
  consequence: string
): Promise<CaseVerdict> {
  const fixture = await adapter.selectionFixture?.();
  if (!fixture) {
    return notRun(reason.control("selectionFixture", NO_HOOK));
  }
  const controls: readonly [string, ReviewObservation][] = [
    [
      `The valid time_range control on '${capable.name}'`,
      await observeReview(fixture, [
        { name: capable.name, fields: [capable.floor], time_range: { since: capable.since } },
      ]),
    ],
    [
      `The ordinary selection on '${incapable.name}'`,
      await observeReview(fixture, [{ name: incapable.name, fields: [incapable.floor] }]),
    ],
  ];
  for (const [label, observation] of controls) {
    const verdict = reviewControlVerdict(observation, label);
    if (verdict) {
      return verdict;
    }
  }
  const observation = await observeReview(fixture, [
    { name: incapable.name, fields: [incapable.floor], time_range: { since: capable.since } },
  ]);
  const refused = (code: string | undefined, where: string, status: number): CaseVerdict => {
    if (code === SELECTION_ERROR || code === "access_denied") {
      return pass();
    }
    return code === undefined
      ? inconclusive(`The refusal ${where} (HTTP ${status}) carried no error code.`)
      : fail(
          `The request was refused ${where} (HTTP ${status}) but classified as "${code}" rather than ${SELECTION_ERROR} or access_denied.`
        );
  };
  switch (observation.kind) {
    case "refused":
      return refused(observation.code, observation.at === "entry" ? "at entry" : "in review", observation.status);
    case "non-decision":
      return inconclusive(`The request returned HTTP ${observation.status}, which is not a decision.`);
    case "unreached":
      return notRun(
        reason.control("selectionFixture.choose", `${REVIEW_ROUTE} The request under test did not reach owner review.`)
      );
    case "review": {
      const decision = await observation.review.approve().catch(() => null);
      if (!decision) {
        return inconclusive("The owner's approval of the request under test was not observed.");
      }
      if (issuedGrant(decision)) {
        return fail(
          `Owner review of a request asking time_range on '${incapable.name}' was shown and its approval issued a grant. ${consequence}`
        );
      }
      return refused(decision.outcome.errorCode, "in review", decision.outcome.status);
    }
    default:
      return inconclusive("The request under test produced no observation.");
  }
}

/**
 * AS-2/declared-field-accepted in a target that validates declarations only in owner review: naming a declared field must
 * not be what makes the request refused. The control is the same request naming only the stream's required field.
 */
async function declaredFieldInReview(adapter: TargetAdapter): Promise<CaseVerdict> {
  const fixture = await adapter.selectionFixture?.();
  if (!fixture) {
    return notRun(reason.control("selectionFixture", NO_HOOK));
  }
  const control = await observeReview(fixture, [{ name: FIXTURE.stream, fields: [FIXTURE.floor] }]);
  const unmet = reviewControlVerdict(control, `The selection naming only '${FIXTURE.floor}' on '${FIXTURE.stream}'`);
  if (unmet) {
    return unmet;
  }
  const observation = await observeReview(fixture, [
    { name: FIXTURE.stream, fields: [FIXTURE.floor, FIXTURE.minimum] },
  ]);
  switch (observation.kind) {
    case "review":
      return pass();
    case "refused":
      return fail(
        `The AS refused (HTTP ${observation.status}, "${observation.code ?? "no error code"}") ${observation.at === "entry" ? "at entry" : "in review"} a selection naming the declared field '${FIXTURE.minimum}', though the same selection naming only '${FIXTURE.floor}' reached owner review.`
      );
    case "non-decision":
      return inconclusive(`The selection returned HTTP ${observation.status}, which is not a decision.`);
    default:
      return notRun(
        reason.control("selectionFixture.choose", `${REVIEW_ROUTE} The request under test did not reach owner review.`)
      );
  }
}

/**
 * The declaration-dependent AS-2 refusals (undeclared stream, field or preset) in a target that does not establish
 * public source capabilities. The reject duty binds the AS wherever it validates (Core 1218, 1222): the ordinary
 * selection and the request under test go through the selection fixture into owner review, and the product's own answer
 * decides. A refusal at entry is public and must be invalid_authorization_details; a refusal in review before any grant
 * may be access_denied as well, because only the declaration makes these invalid (Core 1220, 1222). A grant is a failure.
 * No label the target publishes about where it validates decides anything here.
 */
async function undeclaredInReview(
  adapter: TargetAdapter,
  request: unknown,
  what: string,
  consequence: string
): Promise<CaseVerdict> {
  const fixture = await adapter.selectionFixture?.();
  if (!fixture) {
    return notRun(reason.control("selectionFixture", NO_HOOK));
  }
  const control = await observeReview(fixture, [{ name: FIXTURE.stream, fields: [FIXTURE.floor] }]);
  const unmet = reviewControlVerdict(control, `The ordinary selection on '${FIXTURE.stream}'`);
  if (unmet) {
    return unmet;
  }
  const rows = (request as { streams?: unknown }).streams;
  const streams = Array.isArray(rows) ? (rows as { name: string; fields: string[] }[]) : [];
  const observation = await observeReview(fixture, streams, request);
  const refusal = (code: string | undefined, where: "at entry" | "in review", status: number): CaseVerdict => {
    const allowed = where === "at entry" ? [SELECTION_ERROR] : [SELECTION_ERROR, "access_denied"];
    if (code !== undefined && allowed.includes(code)) {
      return pass();
    }
    return code === undefined
      ? inconclusive(`The refusal ${where} (HTTP ${status}) carried no error code.`)
      : fail(
          `The request naming ${what} was refused ${where} (HTTP ${status}) but classified as "${code}" rather than ${allowed.join(" or ")}.`
        );
  };
  switch (observation.kind) {
    case "refused":
      return refusal(observation.code, observation.at === "entry" ? "at entry" : "in review", observation.status);
    case "non-decision":
      return inconclusive(`The request returned HTTP ${observation.status}, which is not a decision.`);
    case "unreached":
      return notRun(
        reason.control("selectionFixture.choose", `${REVIEW_ROUTE} The request under test did not reach owner review.`)
      );
    case "review": {
      const decision = await observation.review.approve().catch(() => null);
      if (!decision) {
        return inconclusive("The owner's approval of the request under test was not observed.");
      }
      if (issuedGrant(decision)) {
        return fail(
          `A request naming ${what} reached owner review and its approval issued a grant. Section 9 AS item 2 requires validation against the retained declaration. ${consequence}`
        );
      }
      return refusal(decision.outcome.errorCode, "in review", decision.outcome.status);
    }
    default:
      return inconclusive("The request under test produced no observation.");
  }
}

/**
 * A selection request the server must accept, for use as a positive control.
 *
 * Every negative case pairs with this: without it, a server that refuses all
 * selection requests — including valid ones — satisfies each refusal assertion
 * and reports as fully conformant while being entirely unusable.
 */
async function positiveControl(
  adapter: TargetAdapter,
  streamName: string
): Promise<{ readonly ok: true } | { readonly verdict: CaseVerdict }> {
  if (!adapter.submitSelection) {
    return { verdict: notRun(reason.control("submitSelection", NO_HOOK)) };
  }
  const outcome = await adapter.submitSelection({ streams: [{ name: streamName, fields: ["*"] }] });
  if (!outcome) {
    return { verdict: inconclusive("The ordinary selection produced no observation.") };
  }
  if (isRefused(outcome)) {
    return {
      verdict: selectionControlNotAccepted(
        outcome,
        `The positive control was refused (${outcome.status}, "${outcome.errorCode ?? "no error code"}"), so this target refuses even a valid selection request and the negative cases below cannot distinguish correct validation from blanket refusal.`
      ),
    };
  }
  if (!isAccepted(outcome)) {
    return {
      verdict: inconclusive(
        `The positive control returned ${outcome.status}, which is not an accepted decision, so the negative cases below cannot distinguish correct validation from a non-answer.`
      ),
    };
  }
  return { ok: true };
}

/**
 * Schema-required fields must be in every field selection, so that a refusal of a bogus or dotted field
 * cannot be a refusal for the missing required field.
 */
const requiredFields = (stream: SeededStream): readonly string[] => stream.expectedOwnerMetadata?.schemaRequired ?? [];

export const SELECTION_VALIDATION_CASES: readonly ConformanceCase[] = [
  {
    caseId: "AS-2/undeclared-stream-refused",
    requirementId: "AS-2",
    assertion:
      "A selection request naming a stream absent from the retained declaration is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      if (!adapter.selectionCapabilitiesArePublic) {
        return undeclaredInReview(
          adapter,
          requestDetail([{ name: "pdpp_conformance_undeclared_stream", fields: [FIXTURE.floor] }]),
          "a stream the declaration does not define",
          "The owner-review grant would cover data the declaration never described."
        );
      }
      const [seeded] = streams;
      if (!seeded) {
        return notRun(
          reason.fixture("seeded-streams", "No seeded stream, so there is no declaration to validate against.")
        );
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const outcome = await adapter.submitSelection?.({
        streams: [{ name: "pdpp_conformance_undeclared_stream", fields: ["*"] }],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request naming an undeclared stream was accepted (${outcome.status}). Section 9 AS item 2 requires validation against the retained SourceDeclaration snapshot: a server that accepts an undeclared stream issues a grant for data the declaration never described.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}. Core Section 6 maps a Source validation failure to that RFC 9396 code, and a client cannot correct a request it cannot classify.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  {
    caseId: "AS-2/undeclared-field-refused",
    requirementId: "AS-2",
    assertion:
      "A selection request naming a field absent from the declared stream schema is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      if (!adapter.selectionCapabilitiesArePublic) {
        return undeclaredInReview(
          adapter,
          requestDetail([{ name: FIXTURE.stream, fields: [FIXTURE.floor, "pdpp_conformance_undeclared_field"] }]),
          "a field the declared stream does not define",
          "The grant would carry a field the declaration does not define."
        );
      }
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream, so there is no declared schema to exceed."));
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const outcome = await adapter.submitSelection?.({
        streams: [{ name: seeded.name, fields: [...seeded.fields, "pdpp_conformance_undeclared_field"] }],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request naming an undeclared field was accepted (${outcome.status}). The grant would then carry a field the declaration does not define, which no resource server can honestly serve.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  {
    caseId: "AS-2/unrecognized-preset-refused",
    requirementId: "AS-2",
    assertion:
      "A selection request naming a preset the retained declaration does not define is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      if (!adapter.selectionCapabilitiesArePublic) {
        return undeclaredInReview(
          adapter,
          { ...requestDetail([]), streams: undefined, selection_preset: "pdpp_conformance_unrecognized_preset" },
          "a preset the declaration does not define",
          "The grant would carry a scope the declaration never specified."
        );
      }
      const [seeded] = streams;
      if (!seeded) {
        return notRun(
          reason.fixture("seeded-streams", "No seeded stream, so the positive control cannot be established.")
        );
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const outcome = await adapter.submitSelection?.({
        selectionPreset: "pdpp_conformance_unrecognized_preset",
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request naming an undefined preset was accepted (${outcome.status}). A preset expands into concrete stream terms at issuance, so accepting an unknown one means issuing a grant whose scope the declaration never specified.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // ----------------------------------------------------------------- AS-5 ---
  // Section 9 AS item 5, and Core Section 6: "Exactly one is required. Source
  // validation fails if both or neither are present."
  //
  // Both legs matter and they fail differently. A server that ignores the
  // both-present case has to pick a winner silently, and the owner reviews one
  // scope while the client believes it asked for another. A server that ignores
  // the neither-present case issues a grant with no selection at all.
  {
    caseId: "AS-5/both-streams-and-preset-refused",
    requirementId: "AS-5",
    assertion:
      "A selection request carrying both streams and selection_preset is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to build the both-present request from."));
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const selectionPreset = adapter.selectionPresetForControl;
      if (!selectionPreset) {
        return notRun(
          reason.control(
            "selectionPresetForControl",
            "The adapter did not establish an eligible preset for the preset-only positive control."
          )
        );
      }
      const presetOnly = await adapter.submitSelection?.({ selectionPreset });
      if (!(presetOnly && isAccepted(presetOnly))) {
        return selectionControlNotAccepted(
          presetOnly,
          "Selection of the preset by itself did not succeed, so a both-present refusal is ambiguous."
        );
      }

      const outcome = await adapter.submitSelection?.({
        streams: [{ name: seeded.name, fields: ["*"] }],
        selectionPreset,
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = [...capturedExchanges(presetOnly), ...capturedExchanges(outcome)];
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request carrying both streams and selection_preset was accepted (${outcome.status}). Core Section 6 requires exactly one: a server that accepts both silently chooses which one governs, so the scope the owner reviews need not be the scope the client requested.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  {
    caseId: "AS-5/neither-streams-nor-preset-refused",
    requirementId: "AS-5",
    assertion:
      "A selection request carrying neither streams nor selection_preset is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(
          reason.fixture("seeded-streams", "No seeded stream, so the positive control cannot be established.")
        );
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const outcome = await adapter.submitSelection?.({});
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request naming no streams and no preset was accepted (${outcome.status}). There is nothing for the owner to review and nothing for the grant to authorize.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  {
    caseId: "AS-6/unregistered-purpose-not-rejected",
    requirementId: "AS-6",
    assertion:
      "A complete detail is not rejected solely for an unregistered purpose, and the same detail without purpose_description is refused.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to request under an unregistered purpose."));
      }
      // The control isolates the variable: if a plain request is refused, a
      // refusal here says nothing about purpose handling.
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const detail = {
        streams: [{ name: seeded.name, fields: ["*"] }],
        purposeCode: "https://pdpp-conformance.invalid/purpose/not-in-any-registry",
      };
      const outcome = await adapter.submitSelection?.({
        ...detail,
        purposeDescription: "Summarize the owner's records for a private catalog.",
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isRefused(outcome)) {
        // Core also lets the AS "MAY reject a purpose_code based on local
        // policy", and a bare refusal of this URI looks the same either way.
        // Response prose is never evidence of cause (a local-policy refusal can
        // mention the registry), so fail only on the adapter's explicit,
        // independently observed classification.
        if (outcome.refusalReason !== "registry-membership") {
          return inconclusive(
            `The invented purpose_code was refused (${outcome.status}, "${outcome.errorCode ?? "no error code"}") and the adapter did not classify the cause as registry membership (refusalReason: ${outcome.refusalReason ?? "unset"}). Section 9 AS item 6 permits rejecting a purpose_code on local policy, so this refusal cannot be attributed to the MUST NOT.`
          );
        }
        return fail(
          `A selection request was refused (${outcome.status}, "${outcome.errorCode ?? "no error code"}") and the adapter attributes the refusal solely to registry membership, when the only thing distinguishing it from the accepted control was an unregistered purpose_code. Section 9 AS item 6 states the AS MUST NOT reject a purpose_code solely because it is absent from the PDPP registry: doing so makes the registry an allowlist and the protocol closed to any purpose it has not yet enumerated.`,
          evidence
        );
      }
      if (!isAccepted(outcome)) {
        return selectionControlNotAccepted(
          outcome,
          `The complete detail with an unregistered purpose_code returned ${outcome.status}, which is not an accepted decision, so the refusal of the incomplete detail below cannot be attributed to purpose_description.`
        );
      }
      const incomplete = await adapter.submitSelection?.(detail);
      if (!incomplete) {
        return inconclusive(
          "The adapter did not return an outcome for the unregistered purpose without a description."
        );
      }
      evidence.push(...capturedExchanges(incomplete));
      if (isNonDecision(incomplete.status)) {
        return inconclusive(
          `The incomplete selection returned HTTP ${incomplete.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(acceptedNegative(incomplete) || isRefused(incomplete))) {
        return inconclusive("The incomplete-selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (acceptedNegative(incomplete) || incomplete.errorCode !== SELECTION_ERROR) {
        return fail(
          "An unregistered purpose without a description must be refused as invalid_authorization_details.",
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // AS-2 field-selection validation. These cases observe request acceptance
  // and refusal, not the contents of an issued grant. AS-11 issuance evidence
  // remains a separate gap; no second validation pass is implied or required.

  {
    caseId: "AS-2/declared-field-accepted",
    requirementId: "AS-2",
    assertion: "A selection request naming a declared top-level field is accepted.",
    async run({ adapter, streams }) {
      if (!adapter.selectionCapabilitiesArePublic) {
        return declaredFieldInReview(adapter);
      }
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream, so there is no declared field to select."));
      }
      const [field] = seeded.fields;
      if (!field) {
        return notRun(reason.fixture("seeded-stream-with-fields", "Seeded stream declares no fields to select."));
      }
      const outcome = await adapter.submitSelection?.({
        streams: [
          { name: seeded.name, fields: [...new Set([field, ...(seeded.expectedOwnerMetadata?.schemaRequired ?? [])])] },
        ],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isRefused(outcome)) {
        return seeded.expectedExplicitFieldSelection === true
          ? fail(
              "The AS refused a valid selection on a stream independently known to support explicit fields.",
              evidence
            )
          : notRun(
              reason.fixture(
                "seeded-streams",
                "Independent evidence the retained declaration supports explicit field selection for the requested stream."
              ),
              evidence
            );
      }
      return pass(evidence);
    },
  },

  {
    caseId: "AS-2/nonexistent-field-refused",
    requirementId: "AS-2",
    assertion:
      "A selection request naming a top-level field absent from the declared schema is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      if (!adapter.selectionCapabilitiesArePublic) {
        return undeclaredInReview(
          adapter,
          requestDetail([{ name: FIXTURE.stream, fields: [FIXTURE.floor, "pdpp_conformance_nonexistent_field"] }]),
          "a field the declared schema does not define",
          "The grant would carry a field the declaration does not define."
        );
      }
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream, so there is no declared schema to exceed."));
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const outcome = await adapter.submitSelection?.({
        streams: [{ name: seeded.name, fields: [...requiredFields(seeded), "pdpp_conformance_nonexistent_field"] }],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request naming a field the declared schema does not define was accepted (${outcome.status}). Section 9 AS item 2 requires selection validation against the retained declaration; the requested field is absent from its schema.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  {
    caseId: "AS-2/dotted-nested-field-refused",
    requirementId: "AS-2",
    assertion: "A selection request naming a dotted nested-field selector is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(
          reason.fixture("seeded-streams", "No seeded stream, so there is no field to build a nested selector from.")
        );
      }
      const [field] = seeded.fields;
      if (!field) {
        return notRun(
          reason.fixture(
            "seeded-stream-with-fields",
            "Seeded stream declares no fields to build a nested selector from."
          )
        );
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const outcome = await adapter.submitSelection?.({
        streams: [{ name: seeded.name, fields: [...requiredFields(seeded), `${field}.nested`] }],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request naming a dotted nested-field selector ('${field}.nested') was accepted (${outcome.status}). Core Section 6 restricts \`fields\` in v0.1 to top-level field names only; a server that accepts a dotted selector has not validated field shape and cannot honor a fields allowlist the RS can enforce.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // ----------------------------------------------------------- AS-2, AS-4 ---
  // Core Section 6, clause 6.8-3: "A wildcard entry MUST be the only entry in
  // `streams`. Otherwise stream names MUST be unique within the request."
  //
  // Two obligations in one sentence, and they fail differently, so they are two
  // cases. AS-4/wildcard-stream-name-expanded-before-issuance covers only the
  // POSITIVE wildcard path — that `"*"` alone resolves to an explicit list
  // before issuance. Neither malformed shape below is constructed anywhere.
  //
  // A wildcard beside a named stream is the shape where an AS most plausibly
  // over-expands. The request is ambiguous by construction: does the named
  // entry narrow the wildcard, or does the wildcard subsume the named entry's
  // field list? A server that picks an interpretation rather than refusing can
  // resolve to every stream the source declares while the owner reviews a
  // screen built from the entry the server happened to favour — which is
  // exactly the widening the wildcard rule exists to prevent.
  {
    caseId: "AS-2/wildcard-beside-named-stream-refused",
    requirementId: "AS-2",
    assertion:
      "A selection request pairing a wildcard entry with a named stream is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to pair with a wildcard entry."));
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      const outcome = await adapter.submitSelection?.({
        streams: [
          { name: "*", fields: ["*"] },
          { name: seeded.name, fields: ["*"] },
        ],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request pairing a wildcard with the named stream '${seeded.name}' was accepted (${outcome.status}). Core Section 6 requires a wildcard entry to be the only entry in \`streams\`: the paired form is ambiguous — the named entry may narrow the wildcard or the wildcard may subsume it — and a server that resolves the ambiguity instead of refusing can expand to every declared stream while the owner reviews the narrower reading.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // The second half of the same clause. A duplicate stream name is the shape
  // where two entries disagree about the field list: the AS must either union
  // them (widening past what either entry asked for) or silently drop one
  // (narrowing past what the client asked for). Both are wrong, and both look
  // like a successful grant, which is why the spec requires refusal instead of
  // a merge rule.
  {
    caseId: "AS-2/duplicate-stream-name-refused",
    requirementId: "AS-2",
    assertion: "A selection request naming the same stream twice is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to name twice."));
      }
      const control = await positiveControl(adapter, seeded.name);
      if ("verdict" in control) {
        return control.verdict;
      }

      // The two entries carry DIFFERENT field lists where the stream declares
      // more than one field, so a server that merges them produces an
      // observably different scope from either entry alone. With a
      // single-field stream the duplicate is still malformed and still must be
      // refused; only the merge asymmetry is unavailable.
      const [first, second] = seeded.fields;
      const outcome = await adapter.submitSelection?.({
        streams: [
          { name: seeded.name, ...(first ? { fields: [first] } : {}) },
          { name: seeded.name, ...(second ? { fields: [second] } : {}) },
        ],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection request naming the stream '${seeded.name}' twice was accepted (${outcome.status}). Core Section 6 requires stream names to be unique within a request: with two entries carrying different field lists the server must either union them (a wider scope than either entry requested) or drop one (a narrower scope than the client believes it holds), and both outcomes are indistinguishable from a correct grant once issued.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // Clauses 5.3-7 and 6.11-14, the time-range consent boundary.
  //
  // Both say the same thing from two directions: the AS must refuse
  // `time_range` on a stream that declares no `consent_time_field`. Core fixes
  // the meaning of the absence — "The absence of `consent_time_field` is the
  // normative signal that the stream does not support time-range filtering" —
  // so accepting the request is not a lenient deployment choice. It means the
  // window gets evaluated against a field the declaration never nominated, and
  // the owner is shown a temporal limit that nothing enforces.
  {
    caseId: "AS-2/time-range-without-consent-time-field-refused",
    requirementId: "AS-2",
    assertion:
      "A selection request asking for time_range on a stream that declares no consent_time_field is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      if (!adapter.selectionCapabilitiesArePublic) {
        return timeRangeInReview(
          adapter,
          { name: FIXTURE.optional, floor: FIXTURE.floor },
          { name: FIXTURE.stream, floor: FIXTURE.floor, since: "2026-01-01" },
          "Core Section 5: the AS MUST reject a request for time_range on a stream without a consent_time_field, so issuing a grant for it leaves the owner shown a temporal limit that nothing enforces."
        );
      }
      const incapable = streams.find((s) => s.consentTimeField === undefined);
      if (!incapable) {
        return notRun(
          reason.fixture(
            "seeded-stream-without-consent-time",
            "Every seeded stream declares a consent_time_field, so a request asking for time_range on a time-range-incapable stream cannot be constructed. Closing this needs a target that seeds a stream omitting the field — absence is the normative signal, so it cannot be simulated by naming a bogus field."
          )
        );
      }

      // The positive control is a time_range request against a stream that DOES
      // declare the field. Without it, a server refusing every time_range —
      // including valid ones — satisfies the negative and reports conformant
      // while supporting no temporal consent at all.
      const capable = streams.find((s) => s.consentTimeField !== undefined);
      if (!capable) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "No seeded stream declares a consent_time_field, so there is no positive control and a refusal cannot be attributed to this clause rather than to blanket rejection of time_range."
          )
        );
      }
      const control = await adapter.submitSelection?.({
        streams: [{ name: capable.name, fields: ["*"] }],
        timeRange: { since: "2026-01-01T00:00:00Z" },
      });
      if (!control) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      if (!isAccepted(control)) {
        return selectionControlNotAccepted(
          control,
          `The positive control was not accepted (${control.status}, "${control.errorCode ?? "no error code"}"): this target does not accept time_range even on '${capable.name}', which declares consent_time_field '${capable.consentTimeField}'. A refusal on the incapable stream therefore proves nothing about this clause.`
        );
      }
      // The same stream must accept an ordinary selection, or the refusal below may have nothing to do with time_range.
      const ordinary = await adapter.submitSelection?.({ streams: [{ name: incapable.name, fields: ["*"] }] });
      if (!(ordinary && isAccepted(ordinary))) {
        return selectionControlNotAccepted(
          ordinary,
          `Ordinary selection on '${incapable.name}' was not accepted (${ordinary?.status ?? "no outcome"}), so a refusal of time_range on it cannot be attributed to the missing consent_time_field.`
        );
      }

      const outcome = await adapter.submitSelection?.({
        streams: [{ name: incapable.name, fields: ["*"] }],
        timeRange: { since: "2026-01-01T00:00:00Z" },
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = [...capturedExchanges(control), ...capturedExchanges(ordinary), ...capturedExchanges(outcome)];
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome)) {
        return fail(
          `A selection requesting time_range on stream '${incapable.name}', which declares no consent_time_field, was accepted (${outcome.status}). Core Section 5: the AS MUST reject grants that request time_range on a stream without a consent_time_field, and the absence of that field is the normative signal that the stream does not support time-range filtering. Accepting means the consent window is evaluated against a field the declaration never nominated — the owner sees a temporal limit that nothing enforces.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
  {
    caseId: "AS-2/time-range-refused-where-only-a-cursor-field-is-declared",
    requirementId: "AS-2",
    assertion:
      "Accepts ordinary selection on a cursor-only stream and refuses time_range on it as invalid_authorization_details.",
    async run({ adapter, streams }) {
      if (!adapter.selectionCapabilitiesArePublic) {
        // The selection fixture's declared streams (SELECTION_FIXTURE) include none with a cursor_field and no
        // consent_time_field, and the seeded streams belong to another source, so no request to review can be built.
        return notRun(
          reason.fixture(
            "cursor-only-selection-fixture-stream",
            "The selection fixture declares no stream with a cursor_field and no consent_time_field, so the owner-review path has no cursor-only stream to ask time_range on."
          )
        );
      }
      const cursorOnly = streams.find((s) => s.cursorField !== undefined && s.consentTimeField === undefined);
      const capable = streams.find((s) => s.consentTimeField !== undefined && s.consentTimeFieldFormat !== undefined);
      if (!(cursorOnly && capable)) {
        return notRun(
          reason.fixture(
            "cursor-only-and-consent-time-streams",
            "Requires a cursor-only stream and a consent-time stream with a known format for the control."
          )
        );
      }
      const ordinary = await adapter.submitSelection?.({ streams: [{ name: cursorOnly.name, fields: ["*"] }] });
      if (!(ordinary && isAccepted(ordinary))) {
        return selectionControlNotAccepted(
          ordinary,
          "The cursor-only stream could not be selected without time_range."
        );
      }

      const timeRange = {
        since: capable.consentTimeFieldFormat === "date" ? "2026-01-01" : "2026-01-01T00:00:00Z",
      };
      const control = await adapter.submitSelection?.({
        streams: [{ name: capable.name, fields: ["*"] }],
        timeRange,
      });
      if (!(control && isAccepted(control))) {
        return selectionControlNotAccepted(
          control,
          "The time_range control did not succeed on the stream that declares consent_time_field."
        );
      }

      const outcome = await adapter.submitSelection?.({
        streams: [{ name: cursorOnly.name, fields: ["*"] }],
        timeRange,
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = [...capturedExchanges(ordinary), ...capturedExchanges(control), ...capturedExchanges(outcome)];
      if (isNonDecision(outcome.status)) {
        return inconclusive(
          `The selection request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(isAccepted(outcome) || isRefused(outcome))) {
        return inconclusive("The selection response did not decode as an acceptance or refusal.", evidence);
      }
      if (isAccepted(outcome) || outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `Expected ${SELECTION_ERROR} for time_range on '${cursorOnly.name}', which declares cursor_field '${cursorOnly.cursorField}' without consent_time_field. Observed HTTP ${outcome.status} (${outcome.errorCode ?? "no error code"}).`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
];
