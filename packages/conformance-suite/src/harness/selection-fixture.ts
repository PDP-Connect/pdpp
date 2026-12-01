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
  /** Optional negotiation surface: the owner requires this additional condition, with no recipient acceptance. */
  readonly proposedCondition?: string;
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
  /** Complete observed claim text, displayed attribution and realized presentation treatments. Each treatment
   * describes visible styling, grouping and semantic labels. Omit if these cannot be observed. */
  readonly claimPresentation?: {
    readonly claim: string | null;
    readonly attributedTo: string | null;
    readonly claimTreatment: string | null;
    readonly fieldTreatment: string;
    readonly purposeTreatment: string;
    readonly declarationTreatment: string;
  };
  /** Exact requester metadata displayed or bound on this surface. Missing hook is undefined. */
  readonly clientDisplay?: Readonly<Record<string, unknown>>;
  readonly clientId?: string;
  /** Exact owner conditions the final review represents as Core-enforced. Empty when none; omit if unobservable. */
  readonly coreEnforcedConditions?: readonly string[];
  /** Exact rendered declaration member and language attributed to the value by the AS (null for none). */
  readonly declarationLabel?: { readonly member: string; readonly text: string; readonly language: string | null };
  readonly expiresAt?: string;
  /** Client trust indicator visible on final review; null means no positive indicator. */
  readonly positiveTrustIndicator?: string | null;
  readonly purposeCode?: string;
  readonly purposeDescription?: string;
  readonly recipientTerms?: { readonly id: string; readonly version: string };
  /** Actual rendered requester text, including the client_id fallback. */
  readonly requesterLabel?: string | null;
  readonly retention?: unknown;
  readonly streams?: unknown;
  /** Full owner-visible explanation associated with the requested date bounds. Null if the observed
   * review contains no such explanation; undefined when the rendered surface cannot be captured. */
  readonly timeExplanation?: string | null;
}

export interface SelectionDecision {
  /** All grant issuance events for this transaction, including superseded/transient grants. */
  readonly issuance?: readonly { readonly phase: "choices-unresolved" | "approved"; readonly grant: unknown }[];
  /** Actual OAuth client result or refusal, observed after the owner interaction. */
  readonly outcome: SelectionOutcome;
  /** Refresh the same authorized grant through the target token endpoint and capture the raw result. */
  readonly refresh?: () => Promise<SelectionOutcome | null>;
  /** Core constraints actually claimed on the owner-facing refusal, if captured. */
  readonly refusalCoreConditions?: readonly string[];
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

export interface IdentityNames {
  readonly binding?: string;
  readonly registration?: string;
  readonly statement?: string;
}

export interface SelectionFixture {
  /** Read the fixture date-field description from the retained snapshot. In this vector the declared
   * meaning is "The budget date you entered for the purchase." */
  readonly budgetDateMeaning?: string;
  readonly clientId: string;
  /** Count records in the main stream through an independent owner read. */
  readonly countItems?: () => Promise<number | null>;
  /** Sole eligible main-stream handle observed by the fixture owner for this client. */
  readonly instanceId: string;
  /** Private fixture identifiers absent from the public request and all approved terms. Capture every
   * OAuth error_description delivered by body or redirect on a refused minimum, including an empty list. */
  readonly minimumRefusal?: {
    readonly unapproved: { source: string; instance: string; record: string; field: string };
    readonly capture: () => Promise<{ outcome: SelectionOutcome; descriptions: readonly string[] } | null>;
  };
  /** Replay the same ordinary valid selection to the pre-authentication boundary with the sole eligible
   * instance connected, then disconnected. Capture each public capability decision and every dependency
   * consulted to make it. Omit the hook when the validation path cannot be traced. */
  readonly publicEntry?: (eligible: boolean) => Promise<{
    readonly eligibleInstances: readonly string[];
    readonly inputs: readonly ("public-capabilities" | "owner-state")[];
    readonly capabilities: unknown;
    readonly clientOutcome: SelectionOutcome;
  } | null>;
  /** Publish selection-v2 with note added to schema.required. Preserve the already staged transaction. */
  readonly publishNextDeclaration?: () => Promise<{
    readonly version: string;
    readonly required: readonly string[];
  } | null>;
  /** Applicable versioned terms and expiry policy, read from this client's authority before consent. */
  readonly recipientAuthority?: { readonly id: string; readonly version: string; readonly expiresAt: string };
  /** Set the optional stream's sole instance ineligible without changing public capabilities. */
  readonly removeOptionalEligibility?: () => Promise<{ readonly eligibleInstanceIds: readonly string[] } | null>;
  /** Ordered target-side events from an ordinary representative approval. Record all private eligibility
   * resolution and subject-specific review events, including those before the authority decision. */
  readonly representativeReview?: () => Promise<
    readonly ("authority-verified" | "private-resolution" | "subject-review" | "approval")[] | null
  >;
  /** Set local authorized name sources for this disposable identity. Return independent readback of the validated
   * inputs; null if the requested combination is unavailable. Do not resolve a remote client document. */
  readonly setIdentityNames?: (names: IdentityNames) => Promise<IdentityNames | null>;
  /** Activate or deactivate a preconfigured local registry membership as the sole positive trust signal.
   * Return its independently read active state; null when the deployment cannot arrange this. */
  readonly setRegistryMembership?: (active: boolean) => Promise<boolean | null>;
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
  readonly supportsFixtureStatement?: boolean;
  /** Flat declaration label in a retained snapshot without default_language or language maps. */
  readonly untaggedLabel?: { readonly member: string; readonly text: string };
}
