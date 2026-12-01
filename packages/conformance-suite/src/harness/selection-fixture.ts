// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SelectionOutcome } from "./adapter.ts";

/**
 * Provision this owner-independent declaration in a disposable OAuth/RAR target.
 * The main stream is eligible for exactly one instance and initially has zero
 * records. It declares every named field except instantField, which belongs
 * to the dateTime stream. The main stream requires only id and declares
 * event_date as a date consent field. The optional stream requires only id
 * and has no consent time field. All streams expose explicit field selection.
 */
export const SELECTION_FIXTURE = {
  source: "https://pdpp-conformance.invalid/source/selection",
  revision: "selection-v1",
  stream: "fixture_items",
  optional: "fixture_optional",
  dateTime: "fixture_events",
  floor: "id",
  minimum: "title",
  removable: "note",
  outside: "private_note",
  timeField: "event_date",
  instantField: "event_at",
} as const;

export interface OwnerSelection {
  /** New terms proposed by the owner, through an ordinary negotiation surface if supported. */
  readonly proposedRetention?: { readonly max_duration: string; readonly on_expiry: "delete" };
  readonly streams: readonly {
    readonly name: string;
    readonly fields?: readonly string[];
    readonly timeRange?: { readonly since: string; readonly until: string };
  }[];
}

/**
 * Decision fields copied from the indicated real surface. Adapters can identify
 * fields in binding-specific markup or records, preserving their received values.
 * Missing values on an observed surface stay missing.
 */
export interface SelectionReviewTerms {
  /** Exact requester metadata displayed or bound on this surface. Missing hook is undefined. */
  readonly clientDisplay?: Readonly<Record<string, unknown>>;
  readonly clientId?: string;
  readonly purposeCode?: string;
  readonly purposeDescription?: string;
  readonly retention?: unknown;
  readonly streams?: unknown;
}

export interface SelectionDecision {
  /** Actual OAuth client result or refusal, observed after the owner interaction. */
  readonly outcome: SelectionOutcome;
  /** Refresh the same authorized grant through the target token endpoint and capture the raw result. */
  readonly refresh?: () => Promise<SelectionOutcome | null>;
  /** Optional terms read independently from persisted consent evidence. */
  readonly retained?: SelectionReviewTerms;
}

export type OwnerSelectionResult =
  | { readonly refusal: SelectionDecision }
  | {
      readonly review: {
        readonly shown: SelectionReviewTerms;
        readonly artifact?: SelectionReviewTerms;
        readonly revision?: SelectionReviewTerms;
        readonly approve: () => Promise<SelectionDecision | null>;
      };
    };

export interface SelectionFixture {
  readonly clientId: string;
  /** Count records in the main stream through an independent owner read. */
  readonly countItems?: () => Promise<number | null>;
  /** Sole eligible main-stream handle observed by the fixture owner for this client. */
  readonly instanceId: string;
  /** Publish selection-v2 with note added to schema.required. Preserve the already staged transaction. */
  readonly publishNextDeclaration?: () => Promise<{
    readonly version: string;
    readonly required: readonly string[];
  } | null>;
  /** Set the optional stream's sole instance ineligible without changing public capabilities. */
  readonly removeOptionalEligibility?: () => Promise<{ readonly eligibleInstanceIds: readonly string[] } | null>;
  /**
   * Clauses exercise only the fixture declaration and ordinary owner choices.
   * Pass details verbatim as authorization_details without correcting,
   * populating or prevalidating any detail. An interaction is present only
   * when actually reached in the target. Start a fresh transaction each time.
   * When supplied, pass clientDisplay as top-level client_display.
   */
  readonly submit: (
    details: readonly unknown[],
    options?: { readonly clientDisplay: Readonly<Record<string, string>> }
  ) => Promise<{
    readonly outcome: SelectionOutcome;
    readonly choose?: (choice: OwnerSelection) => Promise<OwnerSelectionResult | null>;
  } | null>;
}
