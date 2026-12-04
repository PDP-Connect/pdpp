// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Duties Core gives an actor outside the three deployment roles that no
// published artifact can establish: they concern what a publisher meant, how an
// artifact is published or changes over time, or an operating practice. Each is
// a record with `evidenceMethod: "signed-statement"`; the report keeps the
// signed statement beside the assessment and never scores it. Nothing here is a
// check, and no duty is listed here when an artifact shows it.

import type { ClauseRole, RequirementLevel, RequirementRecord, RequirementTrigger } from "../requirements/catalog.ts";

export interface SignedStatementDuty {
  readonly requirement: RequirementRecord;
  /** Why no artifact can show this duty. */
  readonly why: string;
}

type Condition = Extract<RequirementTrigger, { kind: "core-condition" }>;

const when = (coreLine: number, condition: string): Condition => ({ kind: "core-condition", coreLine, condition });

function duty(
  id: string,
  role: ClauseRole,
  level: RequirementLevel,
  coreLine: number,
  text: string,
  why: string,
  trigger: Condition | undefined = undefined,
  leadInLine: number | undefined = undefined
): SignedStatementDuty {
  return {
    why,
    requirement: {
      id,
      coreLine,
      text,
      level,
      role,
      trigger: trigger ?? { kind: "unconditional" },
      evidenceMethod: "signed-statement",
      ...(leadInLine === undefined ? {} : { leadInLine }),
    },
  };
}

const LANGUAGE_MAP = "a display value is a language map";

/** Source-declaration publisher duties in Core Section 5 that the declaration alone cannot show. */
export const SOURCE_DECLARATION_STATEMENT_DUTIES: readonly SignedStatementDuty[] = [
  duty("5.3-10", "source-declaration", "must", 802,
    "A publisher MUST list a top-level field in the root `required` array if the field must be included in every disclosed record.",
    "Whether a field must be in every disclosed record is the publisher's intent; the schema shows only what the publisher wrote."),
  duty("5.5-4", "source-declaration", "must", 856,
    "The publisher MUST make every version of one value state the same meaning: a language map carries translations, not different descriptions.",
    "Sameness of meaning across languages is a judgment about the text, not a property of the JSON.",
    when(856, LANGUAGE_MAP)),
  duty("5.6-1", "source-declaration", "must", 868,
    "The `consent_time_field` may be the same field as `cursor_field`, but they serve different purposes and MUST be declared separately:",
    "Two members are always separate in a declaration; whether the publisher declared the consent boundary it meant, rather than reusing the cursor, is intent."),
  duty("5.6-4", "source-declaration", "must", 877,
    "A stream whose records can do this MUST declare `consent_time_content_may_exceed: true`.",
    "Whether a stream's records can contain data from outside their own time value depends on the source's records, which a declaration does not show.",
    when(877, "a stream's records can contain data from outside their own `consent_time_field` value")),
  duty("5.L877-1", "source-declaration", "should", 877,
    "A declaration SHOULD put summary records, such as coverage receipts, in their own stream.",
    "Whether a stream mixes in summary records depends on the records the source emits.",
    when(877, "a source serves summary records")),
];

export const SOURCE_SIGNED_STATEMENT_DUTIES: readonly SignedStatementDuty[] = [...SOURCE_DECLARATION_STATEMENT_DUTIES];
