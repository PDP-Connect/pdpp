// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Duties Core gives an actor outside the three deployment roles that no
// published artifact can establish: they concern what a publisher meant, how an
// artifact is published or changes over time, or an operating practice. Each is
// a record of the Core inventory whose evidence method is a signed statement; the
// report keeps the signed statement beside the assessment and never scores it.
// Nothing here is a check, and no duty is listed here when an artifact shows it.
// The text, level, role and trigger come from the inventory, never from this file.

import type { RequirementRecord } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";

export interface SignedStatementDuty {
  readonly requirement: RequirementRecord;
  /** Why no artifact can show this duty. */
  readonly why: string;
}

const duty = (id: string, why: string): SignedStatementDuty => ({ requirement: requirementRecord(id), why });

const predicateNameReason =
  "Core gives no lexical rule separating a human-readable name such as amazon_messages from a name encoding predicates. A statement about the name is not evidence of static registration or of runtime behavior.";

const declarationSlotReasons: ReadonlyMap<string, string> = new Map([
  [
    "5.R868-1",
    "The declaration already defines consent_time_field and cursor_field as separate members by construction; the same field may be named in both. No exchange can distinguish alternative behavior for this clause.",
  ],
  [
    "S12-predicate-based-grant-scoping-3",
    "Core expresses a design preference for named streams with human-readable semantics. No exchange can establish why the implementation chose named streams or predicates.",
  ],
  ["S12-predicate-based-grant-scoping-4", predicateNameReason],
  ["S12-predicate-based-grant-scoping-4-m", predicateNameReason],
]);

export const sourceDeclarationSlotReason = (id: string): string | undefined => declarationSlotReasons.get(id);

/** Source-declaration publisher duties in Core Sections 5 and 12 that the declaration alone cannot show. */
export const SOURCE_DECLARATION_STATEMENT_DUTIES: readonly SignedStatementDuty[] = [
  ...[...declarationSlotReasons].map(([id, why]) => duty(id, why)),
  duty(
    "5.3-10",
    "Whether a field must be in every disclosed record is the publisher's intent; the schema shows only what the publisher wrote."
  ),
  duty("5.5-4", "Sameness of meaning across languages is a judgment about the text, not a property of the JSON."),
  duty(
    "5.6-4",
    "Whether a stream's records can contain data from outside their own time value depends on the source's records, which a declaration does not show."
  ),
  duty("5.L877-1", "Whether a stream mixes in summary records depends on the records the source emits."),
];

/**
 * Duties of the other external actors. Their artifacts (a profile, a registry, a
 * report, a runtime's operating record) are not inputs of this family.
 */
export const EXTERNAL_ACTOR_STATEMENT_DUTIES: readonly SignedStatementDuty[] = [
  duty(
    "6.R1112-4",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.7-5",
    "Whether the profile's publisher controls the URI is a fact about the publisher, not about the URI string."
  ),
  duty(
    "6.8-5",
    "The registry's decisions and entries are its maintainers' acts over time; no artifact the suite receives records them."
  ),
  duty(
    "6.8-6",
    "Comparing a revision with the bound version is a change over time in a profile the suite does not receive."
  ),
  duty(
    "6.8-7",
    "How a revision is published and what it invalidates is a change over time in a profile the suite does not receive."
  ),
  duty(
    "6.8-8",
    "The registry's decisions and entries are its maintainers' acts over time; no artifact the suite receives records them."
  ),
  duty(
    "6.8-9",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-10",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-11",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-12a",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-13",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-14",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-15",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-16",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-17",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.8-18",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "6.16-7",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "7.0-3",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "7.0-3b",
    "A companion profile is a separate published document; the Core text and every artifact this suite receives show nothing about what it defines."
  ),
  duty(
    "7.3-11",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "7.8-2",
    "Whether a binding lets the resource server enforce the window end is fixed by the binding's published definition; no artifact this suite receives records it."
  ),
  duty(
    "8.L2016c",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "8.3-20",
    "Whether the profile's publisher controls the URI is a fact about the publisher, not about the URI string."
  ),
  duty(
    "8.6-2",
    "What a later revision of this specification does with a member is the specification publisher's act when it publishes; no artifact this suite receives records it."
  ),
  duty(
    "8.17-2",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "8.L2498a",
    "Which identifiers a later document release keeps is the specification publisher's decision when it publishes; no artifact this suite receives records it."
  ),
  duty(
    "8.17-22",
    "Whether an incompatible contract carries a distinct identifier is the specification publisher's decision when it publishes; no artifact this suite receives records it."
  ),
  duty(
    "8.17-23",
    "A profile is a separate published document; the Core text and every artifact this suite receives show nothing about what the profile defines."
  ),
  duty(
    "S10-credential-handling-1",
    "A runtime's logging and storage are operating practice; no artifact shows what a runtime wrote."
  ),
  duty(
    "S10-connector-trust-1",
    "How a runtime isolates connector processes is an operating practice; no artifact this suite receives records it."
  ),
  duty(
    "S11-auditability-and-transparency-boundary-2",
    "Where future audit or transparency events are defined is the specification publisher's decision when it publishes; no artifact this suite receives records it."
  ),
];

export const SOURCE_SIGNED_STATEMENT_DUTIES: readonly SignedStatementDuty[] = [
  ...SOURCE_DECLARATION_STATEMENT_DUTIES,
  ...EXTERNAL_ACTOR_STATEMENT_DUTIES,
];
