// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An authorization server MUST reject a declaration containing an unrecognized `streams[].semantics` value or an
// unrecognized `source.kind` (Core 278, 1112). When it does, no stream or grant with such a value reaches the resource
// server, so the resource-server duties that name them (Core 278, 2596 item 17) have no trigger to observe. This module
// makes that refusal observable: the baseline declaration is accepted, then each unrecognized value is submitted and its
// refusal is recorded. A refusal is the ground for "does not apply"; an acceptance is a failure of the Core MUST.

import { randomUUID } from "node:crypto";
import type { DeclarationOutcome } from "../harness/adapter.ts";
import { capturedExchanges, outcomeExchange } from "../harness/http.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { inconclusive, notApplicable, notRun } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome, Evidence, EvidenceOfCondition } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { declaration, editBooks, hasDecision, source } from "./declaration-admission.ts";

export type SubmitDeclaration = (document: Readonly<Record<string, unknown>>) => Promise<DeclarationOutcome | null>;

const PROBES = [
  ["an unrecognized streams[].semantics value", editBooks({ semantics: "snapshot" })],
  [
    "an unrecognized source.kind",
    (revision: string) =>
      declaration(revision, { source: { ...source, kind: "urn:pdpp:conformance:unregistered-source-kind" } }),
  ],
] as const;

export type UnknownValueRefusals =
  | { readonly kind: "refused"; readonly observations: EvidenceOfCondition; readonly wire: readonly Evidence[] }
  | { readonly kind: "accepted"; readonly detail: string }
  | { readonly kind: "undecided"; readonly detail: string; readonly baselineRefused: boolean };

/** Submit the baseline, then each unrecognized value. The submissions of the unrecognized values decide, so they are marked. */
export async function unknownValueRefusals(submit: SubmitDeclaration): Promise<UnknownValueRefusals> {
  const baseline = await submit(declaration(randomUUID()));
  if (!hasDecision(baseline) || !baseline.accepted) {
    return {
      kind: "undecided",
      baselineRefused: hasDecision(baseline),
      detail: "The valid baseline declaration was not accepted, so a refusal of the probes cannot be attributed to them.",
    };
  }
  const observations: AssertionEvidence[] = [];
  const wire: Evidence[] = [];
  for (const [description, change] of PROBES) {
    // biome-ignore lint/performance/noAwaitInLoops: Admission is serial within one authority and source.
    const outcome = await decidingRun(() => submit(change(randomUUID())));
    if (!hasDecision(outcome)) {
      return {
        kind: "undecided",
        baselineRefused: false,
        detail: `No admission decision was observed for ${description}.`,
      };
    }
    if (outcome.accepted) {
      return { kind: "accepted", detail: `The AS accepted a declaration with ${description}.` };
    }
    wire.push(...capturedExchanges(outcomeExchange(outcome)));
    observations.push({
      source: "Declaration admission",
      observation: `A declaration with ${description} was refused with HTTP ${outcome.status}${typeof outcome.errorCode === "string" ? ` (${outcome.errorCode})` : ""}.`,
    });
  }
  const [first, ...rest] = observations;
  return first
    ? { kind: "refused", observations: [first, ...rest], wire }
    : { kind: "undecided", baselineRefused: false, detail: "No probe was submitted." };
}

/**
 * The trigger of the resource-server duty, as the 4.2-4 and RS-17 records state it (Core 278; Core 2596 item 17 and 1112
 * extend it to the grant source.kind). The refusals of both values are the evidence that it is absent.
 */
export const UNRECOGNIZED_VALUE_CONDITION = "an unrecognized stream semantic";

const condition = (text: string) => ({ coreLine: 278, condition: text });

/** The legacy case's verdict for what the admission probes showed. */
export function unknownValuesVerdict(found: UnknownValueRefusals, text: string): CaseVerdict {
  switch (found.kind) {
    case "refused":
      return notApplicable(
        `Core line 278: ${text}. The AS refused a declaration with an unrecognized semantics and one with an unrecognized source.kind, so neither reaches the resource server.`,
        { condition: condition(text), evidence: found.observations },
        found.wire
      );
    case "accepted":
      return { outcome: "fail", detail: `${found.detail} Core 278 and 1112 require refusal.` };
    default:
      return found.baselineRefused
        ? notRun(reason.productAnswered("submitDeclarationDocument", found.detail))
        : inconclusive(found.detail);
  }
}

/** The family record's outcome for the same observation. */
export function unknownValuesOutcome(found: UnknownValueRefusals, text: string): AssertionOutcome {
  switch (found.kind) {
    case "refused":
      return { outcome: "not-applicable", condition: condition(text), evidence: found.observations, exchanges: found.wire };
    case "accepted":
      return {
        outcome: "fail",
        detail: `${found.detail} Core 278 and 1112 require refusal.`,
        evidence: [{ source: "Declaration admission", observation: found.detail }],
      };
    default:
      return { outcome: "inconclusive", reason: reason.rerun(found.detail) };
  }
}
