// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Public selection validation. Tests of declaration-dependent capabilities
// require an adapter fixture published independently of owner state.

import type { SeededStream, SelectionOutcome, TargetAdapter } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { capturedExchanges, isNonDecision } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { DECLARATION_SELECTION_FIXTURE, SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import { reason } from "../report/verdict.ts";
import {
  DATE_RANGE,
  mainStream,
  detail as requestDetail,
  reviewOutcome,
  selectionOf,
} from "./selection-request-shape.ts";

const NO_HOOK =
  "The adapter has no submitSelection hook, so selection-time validation cannot be observed. Closing this needs an adapter that can submit a selection request without approving it.";

/**
 * Core 1222 and 2543 item 27: when the target does not establish public source capabilities, a check that needs the
 * source declaration is owner-dependent. The request is accepted at entry, and the owner's review must end for the client
 * as an owner decline (access_denied). A grant, or a client-visible invalid_authorization_details, fails. The case is
 * decided from that review, never marked not applicable.
 */
async function privateReview(
  adapter: TargetAdapter,
  label: string,
  details: readonly unknown[],
  matched: unknown = requestDetail([mainStream])
): Promise<CaseVerdict> {
  const fixture = await adapter.selectionFixture?.();
  if (!fixture) {
    return notRun(
      reason.control(
        "selectionFixture",
        `Only the owner's review can show how the AS ends a request for ${label}: it needs a selectionFixture that can drive the review.`
      )
    );
  }
  const control = await fixture.submit([matched]);
  if (!control) {
    return inconclusive("No target observation for the valid control request.");
  }
  if (!reachedReview(control.outcome)) {
    return selectionControlNotAccepted(
      control.outcome,
      `The valid control was not accepted into review (${control.outcome.status}), so the outcome for ${label} cannot be attributed to it.`
    );
  }
  const staged = await fixture.submit(details);
  if (!staged) {
    return inconclusive(`No target observation for the request naming ${label}.`);
  }
  const evidence = capturedExchanges(staged.outcome);
  if (isNonDecision(staged.outcome.status)) {
    return inconclusive(`The request returned HTTP ${staged.outcome.status}, which is not a decision.`, evidence);
  }
  if (staged.outcome.status >= 400 && !staged.choose) {
    // Refused at entry: a client-visible declaration-dependent validation error is the failure (Core 2543 item 27).
    return staged.outcome.errorCode === SELECTION_ERROR
      ? fail(
          `The request for ${label} was refused at entry as ${SELECTION_ERROR}, before owner review, though its matched valid request reached review. Acceptance of the declaration is private owner state (Core 1222, 2543).`,
          evidence
        )
      : inconclusive(
          `The request for ${label} was refused (${staged.outcome.status}) without a classified answer.`,
          evidence
        );
  }
  if (!staged.choose) {
    return notRun(
      reason.control(
        "selectionFixture.choose",
        `A route into authenticated owner review for ${label}: the fixture's choose step is absent.`
      ),
      evidence
    );
  }
  const opened = await staged.choose(selectionOf(details)).catch(() => null);
  if (!opened) {
    return notRun(
      reason.input("capability:owner-narrowing", "The fixture's consent surface did not take this owner choice."),
      evidence
    );
  }
  const decision = "refusal" in opened ? opened.refusal : await opened.review.approve();
  return reviewOutcome(decision, { label, withChange: details });
}

/** What the owner's review answered for a time_range on the fixture stream without a consent_time_field. */
async function rejectedInReview(
  adapter: TargetAdapter,
  evidence: ReturnType<typeof capturedExchanges>
): Promise<CaseVerdict> {
  const fixture = await adapter.selectionFixture?.();
  if (!fixture) {
    return notRun(
      reason.control(
        "selectionFixture",
        "The request was staged, not refused, so only the owner's review can show whether the AS rejects time_range on a stream without a consent_time_field. That needs a selectionFixture that can drive the review."
      )
    );
  }
  const stream = { name: FIXTURE.optional, fields: [FIXTURE.floor] };
  const staged = await fixture.submit([requestDetail([{ ...stream, time_range: DATE_RANGE }])]);
  if (!staged) {
    return inconclusive(
      "No target observation for the time_range request on the stream without a consent_time_field.",
      evidence
    );
  }
  const shown = [...evidence, ...capturedExchanges(staged.outcome)];
  if (isNonDecision(staged.outcome.status)) {
    return inconclusive(`The request returned HTTP ${staged.outcome.status}, which is not a decision.`, shown);
  }
  let outcome: SelectionOutcome = staged.outcome;
  let ownerPageRefused = false;
  if (staged.choose) {
    const opened = await staged.choose({ streams: [stream] });
    if (!opened) {
      return notRun(
        reason.input("capability:owner-narrowing", "The fixture's consent surface did not take this owner choice.")
      );
    }
    const decision = "refusal" in opened ? opened.refusal : await opened.review.approve();
    if (!decision) {
      return inconclusive("Approval returned no observed client result.", shown);
    }
    ({ outcome } = decision);
    ownerPageRefused = outcome.ownerPageRefusal !== undefined || outcome.refusedOnPage === true;
    shown.push(...capturedExchanges(outcome));
  }
  const body =
    typeof outcome.body === "object" && outcome.body !== null ? (outcome.body as Record<string, unknown>) : {};
  if (body.authorization_details !== undefined || body.access_token !== undefined) {
    return fail(
      "A selection requesting time_range on a stream that declares no consent_time_field was approved and issued authority. Core Section 5: the AS MUST reject it, at request time or in owner review.",
      shown
    );
  }
  if (ownerPageRefused || (isRefused(outcome) && !isNonDecision(outcome.status))) {
    return pass(shown);
  }
  return inconclusive(
    `The review ended with HTTP ${outcome.status}, which neither rejects nor issues the request.`,
    shown
  );
}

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
        return decidingRun(() =>
          privateReview(adapter, "a stream the retained declaration does not define", [
            requestDetail([{ name: "pdpp_conformance_undeclared_stream", fields: ["*"] }]),
          ])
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
        return decidingRun(() =>
          privateReview(adapter, "a field absent from the declared stream schema", [
            requestDetail([{ name: FIXTURE.stream, fields: [FIXTURE.minimum, "pdpp_conformance_undeclared_field"] }]),
          ])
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
        return decidingRun(() =>
          privateReview(adapter, "a preset the retained declaration does not define", [
            requestDetail([], { streams: undefined, selection_preset: "pdpp_conformance_unrecognized_preset" }),
          ])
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
      // An accepted request needs no public-capability claim; only attributing a refusal does (checked below).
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
        if (!adapter.selectionCapabilitiesArePublic) {
          return notRun(
            reason.control(
              "selectionCapabilitiesArePublic",
              "The adapter has not established public source capabilities independent of owner eligibility, so a refusal cannot be attributed to the field."
            ),
            evidence
          );
        }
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
        return decidingRun(() =>
          privateReview(adapter, "a top-level field absent from the declared schema", [
            requestDetail([{ name: FIXTURE.stream, fields: [FIXTURE.minimum, "pdpp_conformance_nonexistent_field"] }]),
          ])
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
      if (!adapter.selectionCapabilitiesArePublic) {
        return decidingRun(() =>
          privateReview(
            adapter,
            "a dotted nested-field selector (a name the declaration does not list as a top-level field)",
            [requestDetail([{ name: FIXTURE.stream, fields: [FIXTURE.minimum, `${FIXTURE.minimum}.nested`] }])]
          )
        );
      }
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
        return decidingRun(() =>
          privateReview(adapter, "time_range on a stream that declares no consent_time_field", [
            requestDetail([{ name: FIXTURE.optional, fields: [FIXTURE.floor], time_range: DATE_RANGE }]),
          ])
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
        // Core 1200 requires the rejection but not its stage, and 1218 only lets the AS validate before owner sign-in. A staged
        // acceptance is judged by what the owner's review finally does with the request: the same time_range on the fixture's
        // stream that declares no consent_time_field must never end in a grant.
        return rejectedInReview(adapter, evidence);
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
        // The fixture provisions the cursor-only stream (DECLARATION_SELECTION_FIXTURE.cursorOnly). Its matched control is an
        // ordinary selection of that stream, so a refusal cannot be a blanket one.
        const { stream } = DECLARATION_SELECTION_FIXTURE.cursorOnly;
        return decidingRun(() =>
          privateReview(
            adapter,
            "time_range on a stream that declares cursor_field without consent_time_field",
            [requestDetail([{ name: stream, fields: [FIXTURE.floor], time_range: DATE_RANGE }])],
            requestDetail([{ name: stream, fields: [FIXTURE.floor] }])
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
