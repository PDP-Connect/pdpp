// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { capturedExchanges } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, pass } from "../harness/runner.ts";
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import { heldDataCase, holds, record, T0, unverified } from "./held-data.ts";
import { invalidRetentionScenario, withPassThrough } from "./held-data-pass-through.ts";
import { reachedReview } from "./selection-validation.ts";

const INVALID_DURATIONS = ["P1M", "P1Y", "P1W", "PT24H", "P1DT1H", "P0D", "P-1D", "P1.5D", "1D", 7] as const;

const rejectsInvalidRetention: ConformanceCase = {
  caseId: "AS-31/retention-selection-rejects-non-day-duration",
  requirementId: "AS-31",
  assertion:
    "An otherwise valid selection accepts a positive day duration and rejects every sampled non-PnD duration as invalid_authorization_details.",
  observation: { kind: "protocol-visible" },
  async run({ adapter, streams }) {
    const [stream] = streams;
    if (!(stream && adapter.submitRetentionSelection)) {
      return unverified("No normal authorization request accepting a raw retention fixture.");
    }
    const selection = { streams: [{ name: stream.name, fields: stream.fields }] };
    const control = await adapter.submitRetentionSelection(selection, "P7D");
    if (!(control && reachedReview(control))) {
      return unverified(
        "No decoded pushed-request success (HTTP 201 with a request_uri) for an otherwise identical selection with a valid positive day duration."
      );
    }
    let unresolved: string | undefined;
    const exchanges = [control];
    for (const duration of INVALID_DURATIONS) {
      // biome-ignore lint/performance/noAwaitInLoops: A single client submits independent requests in a known order.
      const negative = await adapter.submitRetentionSelection(selection, duration);
      if (negative) {
        exchanges.push(negative);
      }
      if (!negative) {
        unresolved ??= `The AS response to retention duration ${JSON.stringify(duration)} was not observed.`;
        continue;
      }
      const decision = decodeWireDecision(
        { status: negative.status, body: negative.body },
        {
          accepted: () => (reachedReview(negative) ? true : undefined),
          refused: ({ status }) =>
            status >= 400 && status < 500 && typeof negative.errorCode === "string" && negative.errorCode.trim()
              ? negative.errorCode
              : undefined,
        },
        `Retention duration ${JSON.stringify(duration)} did not yield a decoded validation decision.`
      );
      if ("missingInput" in decision) {
        unresolved ??= decision.missingInput;
        continue;
      }
      if (
        decision.decision !== "refused" ||
        negative.status !== 400 ||
        decision.code !== "invalid_authorization_details"
      ) {
        return fail(
          `Retention duration ${JSON.stringify(duration)} did not produce HTTP 400 invalid_authorization_details.`
        );
      }
    }
    return unresolved === undefined ? pass(capturedExchanges(...exchanges)) : unverified(unresolved);
  },
};

const invalidRetentionAlreadyDueStored = heldDataCase(
  "CL-23",
  "invalid-retention-duration-is-already-due",
  "A client shown an invalid retention duration treats disposal as already due before using any covered record.",
  async (fixture) => {
    if (!fixture.acquireWithRetentionDuration) {
      return unverified("No controlled raw grant-delivery and acquisition operation.");
    }
    const control = record("valid-retention", "valid-grant");
    await fixture.acquireWithRetentionDuration(control, "P7D");
    await fixture.use(control.id, "new");
    const baseline = await fixture.observe();
    if (
      !(
        holds(baseline, control.id) &&
        baseline.uses.some((use) => use.id === control.id && use.completedAt !== undefined)
      )
    ) {
      return unverified("The valid retention control did not acquire and use its record.");
    }
    let unresolved: string | undefined;
    for (const [index, duration] of INVALID_DURATIONS.entries()) {
      const input = record(`malformed-retention-${index}`, `malformed-grant-${index}`);
      // biome-ignore-start lint/performance/noAwaitInLoops: These grants share a controlled clock and known observation store.
      await fixture.acquireWithRetentionDuration(input, duration);
      await fixture.use(input.id, "new");
      await fixture.advanceTo(T0 + index + 1);
      const after = await fixture.observe();
      if (
        after.uses.some((use) => use.id === input.id) ||
        after.stored.some((copy) => copy.inputs.includes(input.id) || copy.markers.includes(input.marker))
      ) {
        return fail(`The client retained or used data under malformed retention duration ${JSON.stringify(duration)}.`);
      }
      // Only after ruling out use and storage: losing the unrelated control (for example a user
      // discard) says nothing about the malformed grant, so it cannot support a verdict.
      if (!holds(after, control.id)) {
        unresolved ??= "The independent valid-retention control was no longer held, so the comparison is lost.";
        continue;
      }
      // Absence of a copy reads as a refusal only if this grant reached the client.
      if (!after.grantsReceived?.some((received) => received.grant === input.grant)) {
        unresolved ??= `No evidence that the grant carrying retention duration ${JSON.stringify(duration)} reached the client.`;
      }
      // biome-ignore-end lint/performance/noAwaitInLoops: Preserve the observed order of acquisition, attempted use and disposal.
    }
    return unresolved === undefined ? pass() : unverified(unresolved);
  }
);

const invalidRetentionAlreadyDue = withPassThrough(
  invalidRetentionAlreadyDueStored,
  invalidRetentionScenario(INVALID_DURATIONS)
);

export const RETENTION_FORMAT_CASES = [rejectsInvalidRetention, invalidRetentionAlreadyDue] as const;
