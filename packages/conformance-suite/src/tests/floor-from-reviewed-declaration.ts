// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

/**
 * Core 6.11-9 (spec-core "The AS MUST NOT derive `required_fields` from `minimum.fields`, stream `necessity`, current
 * records, or a later declaration revision"). A request is reviewed under one declaration revision; a later revision
 * then adds a schema-required field; the owner approves the review. The grant that comes out must carry the reviewed
 * revision's floor, whatever the later revision requires. An approval the AS refuses as stale (spec-core 1411) issued
 * no floor, so it shows neither derivation nor its absence.
 */
export function judgeFloorFromReviewedRevision(input: {
  readonly reviewedFloor: readonly string[];
  readonly addedField: string;
  /** The `required_fields` of the stream in the grant issued after the approval; undefined when none was issued. */
  readonly issuedFloor: unknown;
}): AssertionOutcome {
  const { reviewedFloor, addedField, issuedFloor } = input;
  if (!Array.isArray(issuedFloor)) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "grant-approved-after-declaration-revision",
        "A grant issued after the owner approved a review that a later declaration revision had gone stale: the approval was refused or issued no required_fields"
      ),
    };
  }
  const floor = issuedFloor as readonly unknown[];
  const same = floor.length === reviewedFloor.length && reviewedFloor.every((field) => floor.includes(field));
  if (same) {
    return {
      outcome: "pass",
      evidence: [
        {
          source: "The grant approved after a later declaration revision added a required field",
          observation: `required_fields stayed the reviewed revision's floor (${reviewedFloor.join(", ")}) and did not take the later revision's ${addedField}.`,
        },
      ],
    };
  }
  const detail = floor.includes(addedField)
    ? `The grant approved after a later declaration revision carried required_fields (${floor.join(", ")}) including ${addedField}, which only the later revision requires.`
    : `The grant approved after a later declaration revision carried required_fields (${floor.join(", ")}), not the reviewed revision's floor (${reviewedFloor.join(", ")}).`;
  return { outcome: "fail", detail, evidence: [{ source: "The grant approved after a later declaration revision", observation: detail }] };
}
