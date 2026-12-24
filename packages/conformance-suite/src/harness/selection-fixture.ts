// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { INPUT, reason } from "../report/verdict.ts";
import type { OwnerRecordCountObservation } from "./core-route-reads.ts";
import type { AuthorizationPrivacyTranscript, SelectionOutcome } from "./adapter.ts";
import type { CapturedRequest } from "./http-evidence-shape.ts";
import type { RepresentativeApprovalTrace, RepresentativeRefusalTrace } from "./representative-approval.ts";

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
  /** The revision the cases publish after the boot revision: another version, never the boot one. */
  nextRevision: "selection-v2",
  stream: "fixture_items",
  optional: "fixture_optional",
  dateTime: "fixture_events",
  floor: "id",
  minimum: "title",
  removable: "note",
  outside: "private_note",
  timeField: "event_date",
  /** The retained format of `timeField`: a bound on it is a date, and a date-time bound is the wrong type. */
  timeFieldFormat: "date",
  instantField: "event_at",
} as const;

/** Additional ordinary streams under the fixture source. The temporal streams require string id and
 * declare the cursor and consent fields separately in the indicated format. The statement stream
 * declares the consent field as date with the indicated meaning and consent_time_content_may_exceed
 * true. Both compound key components are required root strings, with the listed record in the
 * sole eligible instance and explicit resource selection enabled. */
export const DECLARATION_SELECTION_FIXTURE = {
  dates: { stream: "fixture_sort_dates", cursor: "edited_day", consent: "created_day", format: "date" },
  instants: { stream: "fixture_sort_instants", cursor: "edited_at", consent: "created_at", format: "date-time" },
  period: { stream: "fixture_statements", field: "statement_day", meaning: "The statement's posted day." },
  compound: { stream: "fixture_editions", key: ["id", "edition"], components: ["Catalogue A", "Second"] },
  /** Declares a cursor field and no consent_time_field: a time_range on it is refused. Provisioned beside the other streams. */
  cursorOnly: { stream: "fixture_cursor_only", cursor: "updated_marker" },
  fieldFloor: {
    stream: "fixture_required_editions",
    primaryKey: ["entry_id"],
    required: ["entry_id", "edition"],
    removable: "edition_notes",
  },
} as const;

/**
 * The declared meaning of the consent-time field of two more fixture streams. The suite writes each into the declaration
 * it sends (`streams[].display.fields[field].meaning`, Core 817), and the owner review is judged against it
 * (AS-7, AS-28). `budget` is the main stream's date field and `instant` the date-time stream's.
 */
export const DECLARED_TIME_MEANINGS = {
  budget: { stream: SELECTION_FIXTURE.stream, field: SELECTION_FIXTURE.timeField, meaning: "The budget date you entered for the purchase." },
  instant: { stream: SELECTION_FIXTURE.dateTime, field: SELECTION_FIXTURE.instantField, meaning: "The instant the source recorded the event." },
} as const;

/**
 * What the suite's own declaration says about the consent-time field of three streams, beyond the schema: the field's
 * meaning (`display.fields`, Core 817) and, for the statement stream, that a record can hold data from outside its own
 * time value (`consent_time_content_may_exceed`, Core 877). The cases that judge the owner's review of a time bound read
 * these from the declaration the suite sent (seed/declaration-facts.ts), never from the product's wording.
 */
type TimeFieldDeclaration = { readonly field: string; readonly meaning: string; readonly mayExceed?: true };
export const TIME_FIELD_DECLARATIONS: ReadonlyMap<string, TimeFieldDeclaration> = new Map<string, TimeFieldDeclaration>([
  [DECLARATION_SELECTION_FIXTURE.period.stream, { field: DECLARATION_SELECTION_FIXTURE.period.field, meaning: DECLARATION_SELECTION_FIXTURE.period.meaning, mayExceed: true }],
  [DECLARED_TIME_MEANINGS.budget.stream, DECLARED_TIME_MEANINGS.budget],
  [DECLARED_TIME_MEANINGS.instant.stream, DECLARED_TIME_MEANINGS.instant],
]);

/** Stable kit stream names for the controls with no ordinary fixture stream. */
export const KIT_SELECTION_FIXTURE = {
  fieldsOnly: { stream: "fixture_fields_only", field: "title" },
  /** A stream whose schema requires no field: the empty required floor the owner review must show explicitly. */
  emptyFloor: { stream: "fixture_empty_floor", field: "title" },
  nullableTime: { stream: "fixture_nullable_time", field: "reported_day" },
} as const;

/**
 * Whose state the acceptance of the fixture's source declaration is. Core 1214 makes private source-declaration
 * acceptance protected owner state, so a server that holds it per owner must defer every check that needs the declaration
 * to the owner's review (Core 1220, 1222, 2543), while a server that accepts the declaration for every owner refuses a
 * request that contradicts it as public invalidity. A run that does not know which holds cannot tell a deferral from an
 * accepted invalid request, so the records that depend on it are Not verified.
 */
export interface DeclarationAcceptance {
  /** `public`: accepted for every owner. `owner`: accepted privately, per owner. */
  readonly scope: "public" | "owner";
  /** Where the fact comes from: the target's own declaration of its registry, or an independent observation. */
  readonly source: string;
}

/** What the target must say before a deferral to owner review can be told from an accepted invalid request. */
export const DECLARATION_ACCEPTANCE_INPUT =
  "Whose state the acceptance of the fixture source's declaration is (the authorization family's declarationAcceptance): a request that only the declaration makes invalid is refused in public when acceptance is public, and deferred to the owner's review when it is per owner (Core 1220, 1222, 2543), so without it a deferral cannot be told from an accepted invalid request";

/**
 * Why a declaration-dependent request that the owner's review deferred is never a Pass. Core 1216, 1228 and 1232 require
 * the answers a client can observe to equal those of an ordinary owner decline on every supported entry point, including a
 * noninteractive one; a suite that sees a few entry points cannot show that. `observed` names the entry points it saw.
 */
export const privacyEquivalenceGap = (observed: readonly string[]) =>
  `Privacy equivalence (Core 1216, 1228, 1232) is not established by the suite: it does not show identical observable answers to an ordinary owner decline on every supported entry point, including a noninteractive one. Entry points observed: ${observed.length > 0 ? observed.join(", ") : "none"}.`;

export function privacyEquivalenceStatement(observed: readonly string[], detail?: string) {
  return reason.input(
    INPUT.statementList,
    `A signed operator statement that every supported entry point answers like an ordinary owner decline. ${privacyEquivalenceGap(observed)}${detail ? ` ${detail}` : ""}`
  );
}

/** A declaration display value exactly as rendered, with the language the AS attributed to it (null for none). */
export interface DeclarationLabel {
  readonly language: string | null;
  readonly member: string;
  readonly text: string;
}

/** Passive observations recorded by the AS while it retrieved one synthetic declaration pointer. */
export type DeclarationFetchScenario = "accepted-pointer" | "redirect-outside-policy" | "remote-schema-reference";

/**
 * What a target that retrieves no declaration measured when each request named a declaration by URL at an address the run
 * listens on: the request the target refused or ignored, and whether the listener heard a connection.
 */
export interface DeclarationPointerProbe {
  /** Connections the listener registered from one control connection of the run's own; 0 means the listener cannot hear. */
  readonly controlHits: number;
  /** Connections the listener heard that were not the run's control: the product fetching the pointer. */
  readonly fetches: number;
  readonly requests: readonly {
    /** Where the pointer was put, in words: "declaration submission body", "authorization request parameter". */
    readonly carrier: string;
    readonly method: string;
    readonly path: string;
    readonly status: number;
    /** The start of the product's answer, as the product wrote it. */
    readonly answer: string;
  }[];
  /** The address the pointer named. */
  readonly url: string;
}

export interface DeclarationFetchAttempt {
  /** Connection actually opened for this hop. Absent when the hop was refused before connecting. */
  readonly connection?: { readonly address: string; readonly at: number };
  /** Names of credential-bearing request headers actually sent on this hop (Authorization, Cookie, Proxy-Authorization). */
  readonly credentialHeaders: readonly string[];
  /** How many redirects led here: 0 for the declared pointer and every request the product makes itself. */
  readonly hop: number;
  /** The answer to this attempt asked for a credential (401 with `WWW-Authenticate`). */
  readonly challenged?: boolean;
  /** SHA-256, lowercase hex, of the token sent in `Authorization`. Never the token. */
  readonly credentialSha256?: string;
  /** SHA-256 of each token the answer to this attempt issued. */
  readonly issuedTokenSha256?: readonly string[];
  readonly remoteSchemaRetrieved: boolean;
  readonly url: string;
  /** The network-policy decision recorded for this hop. `allowed` is the validated subset of `resolved`. */
  readonly validation?: {
    readonly allowed: readonly string[];
    readonly at: number;
    readonly resolved: readonly string[];
  };
}

export interface DeclarationFetchTrace {
  readonly attempts: readonly DeclarationFetchAttempt[];
  readonly outcome: "accepted" | "rejected";
  /** Why the product refused, in its own words. A rejected trace without it cannot be checked. */
  readonly refusal?: string;
}

/** One rendered image on the consent page, classified by the renderer that produced it. */
export interface ConsentRenderedImage {
  /** True when the image bytes or URL derive from the client-supplied logo_uri. */
  readonly fromClientLogo: boolean;
  readonly origin: string;
}

export type ConsentLogoVariant = "unverified-unapproved" | "unverified-approved-proxied" | "verified";

/** What the run's listener on a client's logo host recorded, as kept in a run artifact. Timestamps are ISO-8601. */
export interface LogoHostLog {
  /** Path of the run artifact holding the listener's full connection log. */
  readonly artifact: string;
  /** Connections the run's own control made to the listener, outside the page window. A working listener counts 1. */
  readonly controlHits: number;
  /** When the control connection was made; after `windowStop`. */
  readonly controlAt: string;
  /** Connections the listener accepted inside the page window. */
  readonly hitsInWindow: number;
  /** The address the listener is bound to, as an https origin. */
  readonly listenerUrl: string;
  /** The logo_uri the client submitted. */
  readonly logoUri: string;
  readonly pageStart: string;
  readonly pageStop: string;
  readonly windowStart: string;
  readonly windowStop: string;
}

/** A renderer snapshot of the owner-facing consent page for one client treatment. */
export interface ConsentLogoRender {
  /** Origin of the client's declared logo_uri, as submitted. */
  readonly declaredLogoOrigin: string;
  /** The resolved display name the page shows for the client. */
  readonly displayName: string;
  /**
   * Requests the run's own listener on the declared logo host recorded while this page rendered, from the browser and
   * from the product alike. Omitted when the run has no listener on that host, so "no request" was not observed.
   */
  readonly logoHostRequests?: number;
  /**
   * The record that makes a zero in `logoHostRequests` evidence of "no request": the listener's bound address against
   * the client's logo_uri, the log window against the page load, and one connection the run made itself outside the
   * page window to show the listener is not deaf. Omitted with the count.
   */
  readonly logoHostLog?: LogoHostLog;
  /** Monogram text rendered in place of an image, or null. */
  readonly monogram: string | null;
  /** Local approval record for the proxied copy, when this variant has one. */
  readonly proxiedApproval?: { readonly origin: string };
  readonly renderedImages: readonly ConsentRenderedImage[];
}

/** Every response the AS returned to one synthetic authorization request, in order. */
export interface RedirectResponse {
  /** The capture decoded a terminal authorization decision from this response. */
  readonly decodedDecision?: boolean;
  /** The Location header, absolute or relative, as received. */
  readonly location?: string;
  readonly status: number;
}

export interface RedirectValidationTrace {
  /** The authorization entry point exercised, for example "authorization-endpoint" or "pushed-request". */
  readonly entry: string;
  readonly registered: { readonly redirectUri: string; readonly responses: readonly RedirectResponse[] };
  readonly unregistered: { readonly redirectUri: string; readonly responses: readonly RedirectResponse[] };
}

export interface DeclarationActivity {
  /** Declaration authority pointers in the deployment's trust record. */
  readonly accepted: readonly string[];
  /**
   * Set when `retrievals` is not the AS's own audit but what a listener the run owns recorded at the named
   * authority's address: the connections one control connection from the run registered. A listener that did not hear
   * its control proves nothing by hearing nothing, so the case then decides no retrieval from it.
   */
  readonly listener?: { readonly controlHits: number };
  /** URLs the AS requested while retrieving declarations, from its normal outbound request audit. */
  readonly retrievals: readonly string[];
}

export interface ResultDeliveryTrace {
  /** Front-channel callback parameters of the ordinary synthetic authorization. */
  readonly callback: Readonly<Record<string, string>>;
  readonly kind: "confidential" | "public";
  /** Proofs present on the authenticated exchange, for example "client_secret_basic", "private_key_jwt" or "code_verifier". */
  readonly proofsPresent: readonly string[];
  /** A fresh authorization code redeemed without that proof. */
  readonly withoutProof: SelectionOutcome;
  /** Ordinary exchange with the client's normal proof. */
  readonly withProof: SelectionOutcome;
}

export type SafeRenderField = "declaration-label" | "client-display-name" | "purpose-description" | "client-claim";

/** One synthetic value as one consent output sink produced it. */
export interface RenderedField {
  /** The sink's output context, for example "html-text" or "html-attribute". */
  readonly context: string;
  /** Element names in the sink fragment that holds this value, in document order, parsed by the sink's own parser. */
  readonly elements: readonly string[];
  /** The fragment exactly as the AS sent it. */
  readonly raw: string;
  /** Canonical parsed structure of the value-bearing sink, including attributes.
   * Mask the submitted value only at its intended text or attribute position.
   */
  readonly structure?: string;
  /** The synthetic value submitted. */
  readonly value: string;
  /** The text a user sees for the value after the sink's own parser has run. */
  readonly visibleText: string;
}

/** Facets of the final-review statements 6.16 requires. A facet is a meaning, not a wording. */
export type DisclosureFacet =
  | "independent-recipient-restriction"
  | "processor-acting-for-client"
  | "keep-use-for-purpose"
  | "retention-limit-bounds"
  | "no-retention-limit"
  | "owner-can-decline-unlimited"
  | "deletion-any-time"
  | "learns-on-answer"
  | "attempt-not-answer"
  | "not-running-does-not-check"
  | "outage-keeps-indefinitely"
  | "erasure-scope"
  | "offered-deletion-instruction";

/** A statement rendered during final review. `facet` is the deployment's own message-catalog meaning. */
export interface DisclosureStatement {
  readonly facet?: DisclosureFacet;
  readonly language: string | null;
  readonly text: string;
  /**
   * Set when the product's tested wording (`disclosureTemplate`) lists this exact sentence for the sentence's own facet:
   * every sentence listed as stating that facet, or an empty list when this one is listed as conveying nothing about it.
   */
  readonly tested?: readonly string[];
  /** The retention terms the tested wording lists this exact sentence for. */
  readonly testedTerms?: DisclosureRetention;
}

export interface DisclosureRetention {
  readonly max_duration: string;
  readonly on_expiry: "delete" | "anonymize";
}

/** The deployer's tested wording for one language. Facets without wording stay open. */
export interface DisclosureTemplate {
  readonly accepted: Readonly<Partial<Record<Exclude<DisclosureFacet, "retention-limit-bounds">, readonly string[]>>>;
  /** Exact tested wordings that contradict the facet. */
  readonly contradicting: Readonly<Partial<Record<DisclosureFacet, readonly string[]>>>;
  readonly language: string;
  /** Additional exact tested statements that do not describe the duty as technical prevention. */
  readonly nonPreventionClaims?: readonly string[];
  /** Exact wording that was checked for the given facet and conveys none of it. Required to establish omission
   * when this wording is visible. A catalog tag or a match for a different facet does not establish this. */
  readonly omissionSafe?: Readonly<Partial<Record<DisclosureFacet, readonly string[]>>>;
  /** Exact tested statements that describe the client duty as technical prevention of onward disclosure. */
  readonly preventionClaims: readonly string[];
  /** Exact wording that states the duration and action in these retention terms. */
  readonly retention?: readonly { readonly terms: DisclosureRetention; readonly wording: readonly string[] }[];
}

export type IdentifierElection = "pairwise" | "chosen";

export interface OwnerSelection {
  /** Optional negotiation surface: the owner requires this additional condition, with no recipient acceptance. */
  readonly proposedCondition?: string;
  /** New terms proposed by the owner, through an ordinary negotiation surface if supported. */
  readonly proposedRetention?: { readonly max_duration: string; readonly on_expiry: "delete" };
  readonly streams: readonly {
    readonly name: string;
    readonly fields?: readonly string[];
    readonly timeRange?: { readonly since: string; readonly until?: string };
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
  /**
   * Who a surface that records the client claims attributes them to (Core 1053: attributed claims are retained with their
   * client attribution). Omit when the surface keeps no attribution; the approval artifact and the retained record each read it
   * from their own record, never from the page.
   */
  readonly claimAttribution?: string;
  /** Exact requester metadata displayed or bound on this surface. Missing hook is undefined. */
  readonly clientDisplay?: Readonly<Record<string, unknown>>;
  readonly clientId?: string;
  /** Exact owner conditions the final review represents as Core-enforced. Empty when none; omit if unobservable. */
  readonly coreEnforcedConditions?: readonly string[];
  /** Exact rendered declaration member and language attributed to the value by the AS (null for none). */
  readonly declarationLabel?: DeclarationLabel;
  /** Statements visible on this surface before opening any explanation. Omit when unobservable. */
  readonly disclosureStatements?: readonly DisclosureStatement[];
  /** Declaration display values that retained consent evidence records from earlier consent steps. */
  readonly earlierDeclarationLabels?: readonly DeclarationLabel[];
  /** Exact expiry. On final review, null means observed absent and undefined means unreadable. */
  readonly expiresAt?: string | null;
  /** Client trust indicator visible on final review; null means no positive indicator. */
  readonly positiveTrustIndicator?: string | null;
  readonly purposeCode?: string;
  readonly purposeDescription?: string;
  readonly recipientTerms?: { readonly id: string; readonly version: string };
  /** The letter or letters the page draws in place of a logo for the requester; null when it draws none, omitted when unread. */
  readonly requesterMonogram?: string | null;
  /** Actual rendered requester text, including the client_id fallback. */
  readonly requesterLabel?: string | null;
  /** Exact retention terms. When capturing disclosure statements, use null for a witnessed absence
   * of a retention limit and omit the field when the retention terms are unobservable. */
  readonly retention?: unknown;
  readonly streams?: unknown;
  /** The exact subject.id bound on this surface. Omit if the surface does not carry it. */
  readonly subjectId?: string;
  /** Full time-window wording from this surface, including the bounds. Null when observed absent,
   * undefined when unobservable. Preserve the wording when reading the artifact independently. */
  readonly timeExplanation?: string | null;
  /** Language actually observed for the time-window wording, when known. */
  readonly timeExplanationLanguage?: string;
}

/** Complete per-stream labels captured on the authenticated choice step before choosing. */
export interface StreamChoices {
  readonly labels: readonly { readonly stream: string; readonly text: string }[];
  readonly language: string;
}

/**
 * Independent enforcement evidence for this synthetic transaction. An adapter
 * may transcribe the exact binding that the RS enforces or that the target
 * states for the same captured grant, client, source, and stream. Do not copy
 * a client-asserted mapping or infer it by position or equal string values
 * across the owner and client namespaces. Do not publish these identifiers.
 */
export interface SelectionInstanceBinding {
  readonly authority: "rs-enforcement" | "target-binding";
  readonly clientHandle: string;
  readonly clientId: string;
  readonly grantId: string;
  readonly ownerInstanceId: string;
  readonly sourceId: string;
  readonly stream: string;
}

export interface SelectionDecision {
  /** The target's independent owner-to-client instance mapping, if already observed. */
  readonly instanceBindings?: readonly SelectionInstanceBinding[];
  /**
   * All grant issuance events for this transaction, including superseded/transient grants. Omit it when the history
   * was not read; an empty list is a read that found no grant issued, which a refused transaction reports.
   */
  readonly issuance?: readonly { readonly phase: "choices-unresolved" | "approved"; readonly grant: unknown }[];
  /**
   * The owner's grant listing for the transaction's client, read through an owner route before the client's request
   * was sent and again after the outcome: each the GET the adapter made and the whole body it received. The suite finds
   * both among the exchanges it recorded for the transaction (same target, same body digest) and reads the grant ids
   * itself, so a supplied list is never taken on trust.
   */
  readonly issuanceReads?: {
    readonly before: { readonly url: string; readonly body: string };
    readonly after: { readonly url: string; readonly body: string };
  };
  /** Actual OAuth client result or refusal, observed after the owner interaction. */
  readonly outcome: SelectionOutcome;
  /** Refresh the same authorized grant through the target token endpoint and capture the raw result. */
  readonly refresh?: () => Promise<SelectionOutcome | null>;
  /** Core constraints actually claimed on the owner-facing refusal, if captured. */
  readonly refusalCoreConditions?: readonly string[];
  /** Optional terms read independently from persisted consent evidence. */
  readonly retained?: SelectionReviewTerms;
  /** The recipient terms the persisted consent record names, read through an owner route after approval; no other member of the record. */
  readonly retainedRecipientTerms?: { readonly id: string; readonly version: string };
  /** Declaration display values the persisted consent evidence recorded, read back through an owner route after approval. */
  readonly retainedDisplay?: readonly DeclarationLabel[];
}

/**
 * A narrowing control the owner's page shows ticked and locked, so the owner cannot remove the field: the outcome
 * `locked, required`, with the saved page it was read on (null when the run keeps no pages).
 */
export interface LockedOwnerControl {
  readonly field: string;
  readonly outcome: "locked, required";
  readonly page: string | null;
  readonly stream: string;
}

/** What an owner choice returns when the case asked for locked controls as an outcome: no review exists to approve. */
export interface LockedOwnerChoice {
  readonly locked: readonly LockedOwnerControl[];
}

export type OwnerSelectionResult =
  | { readonly refusal: SelectionDecision }
  | {
      readonly review: {
        /** Declaration display values rendered on consent steps before final review, such as a stream picker.
         * `affectedChoice` is true when the value was on screen while the owner made a selection. */
        readonly earlierSteps?: readonly { readonly affectedChoice: boolean; readonly label: DeclarationLabel; readonly page?: string }[];
        /** Activate the explanation offered from this review before approval, on the disposable local fixture only.
         * Return its displayed statements, or null if unreadable. Use null for the hook itself when the review
         * offers no explanation, and omit the hook when its availability is unobservable. */
        readonly openDisclosureExplanation?: (() => Promise<readonly DisclosureStatement[] | null>) | null;
        /**
         * The date wording the owner's page showed for the request, given when the choice was made on the product's review
         * route because the page has no control for it: that route's terms are not text the owner read.
         */
        readonly pageTimeExplanation?: string;
        readonly shown: SelectionReviewTerms;
        readonly artifact?: SelectionReviewTerms;
        /** The display values the review route says it chose, with their languages (AS-34). */
        readonly displayValues?: readonly DeclarationLabel[];
        readonly revision?: SelectionReviewTerms;
        readonly approve: () => Promise<SelectionDecision | null>;
      };
    };

export interface IdentityNames {
  readonly binding?: string;
  readonly registration?: string;
  readonly statement?: string;
}

/** A requester identity state a case needs to observe: which authorized name sources the requester has, and whether the
 * deployment's registry gives it a positive trust signal. */
export interface IdentityState {
  readonly sources: readonly (keyof IdentityNames)[];
  readonly trusted: boolean;
}

/**
 * The client a deployment registered, before the run, in an identity state. A case asks for the client in the state it
 * needs and runs the ordinary request as that client; it never changes a client's registered identity. `names` are the
 * authorized names the client carries, as the deployment holds them (the case compares what the review shows to them).
 */
export interface IdentityClient {
  readonly id: string;
  readonly names: IdentityNames;
  readonly redirectUri: string;
}

/** The names (and no others) a client in `state` carries, drawn from `names`; a stand-in or target uses it to build one. */
export function identityNamesFor(state: IdentityState, names: Required<IdentityNames>): IdentityNames {
  return Object.fromEntries(state.sources.map((source) => [source, names[source]]));
}

export interface SelectionSubmission {
  /**
   * The owner's decision on the staged review. A choice narrows or edits what the review shows; no choice approves the
   * review exactly as presented, the ordinary owner path that needs no optional narrowing (Core 1250 MAY).
   */
  readonly choose?: (choice?: OwnerSelection) => Promise<OwnerSelectionResult | null>;
  /**
   * `choose`, except that a choice which would have to untick a control the page shows ticked and locked is answered with
   * those controls (`locked`) instead of stopping the case as a control the page does not offer. Omit when the surface
   * never locks a control; the case then uses `choose`.
   */
  readonly chooseOrLocked?: (choice?: OwnerSelection) => Promise<OwnerSelectionResult | LockedOwnerChoice | null>;
  /**
   * `choose`, except that a choice the owner's page does not offer (a declined required stream, a window bound past the
   * page's own limits, a bound the page's control cannot spell) is made on the server's owner route instead of stopping the
   * case. The same route and request body a production owner surface sends; the server's own answer decides the case.
   * Omit when the surface has one route only; the case then uses `choose`.
   */
  readonly chooseRouted?: (choice?: OwnerSelection) => Promise<OwnerSelectionResult | null>;
  readonly outcome: SelectionOutcome;
  /** After the signed-in owner entry was actually followed. A callback is a listener receipt for the same state;
   * pending is a review refusal with no captured terminal client answer, not a synthetic HTTP refusal. */
  readonly ownerEntry?: "callback" | "pending";
  /** The request actually observed at submission, when captured. Never include request header values. */
  readonly sent?: CapturedRequest;
  /** Label text as shown, including any visible group label applying to each stream. */
  readonly streamChoices?: StreamChoices;
}

/** The report uses the same request slot for old and new adapters; do not synthesize a missing capture. */
export function selectionSubmissionOutcome({ outcome, sent }: SelectionSubmission): SelectionOutcome {
  return outcome.request !== undefined || sent === undefined ? outcome : { ...outcome, request: sent };
}

export interface ApprovalLinkRead {
  readonly requestDigest: string;
  readonly reviewDigest: string;
  readonly approvedMinimum: readonly {
    readonly stream: string;
    readonly requiredFields: readonly string[] | null;
    readonly window: { readonly type?: "date" | "date-time"; readonly since?: string; readonly until?: string } | null;
  }[] | null;
}

export interface SelectionFixture {
  /** Independently read the retained approval of this exact grant; null when the product reports no link. */
  readonly approvalLink?: (grantId: string) => Promise<ApprovalLinkRead | null>;
  /** Meaning of the fixture's declared consent-time date field, independently read from the retained
   * declaration. Null when the field has no declared meaning. Omit when the declaration is unobserved. */
  readonly budgetDateMeaning?: string | null;
  readonly clientId: string;
  /**
   * The same fixture acting as a client the operator gave a grant lifetime, offered only by a target whose ordinary
   * client has none (a real app is never given one). A case whose subject is the expiry the AS assigns repeats as this
   * client when the ordinary client's grant carries no expiry.
   */
  readonly withGrantLifetime?: () => Promise<SelectionFixture | undefined>;
  /** Whether the synthetic client offers deletion inside the client, when independently known. */
  readonly clientOffersDeletion?: boolean;
  /** One real seed with a two-string key in the fixture's sole eligible instance, and its public declaration key. */
  readonly compoundResource?: {
    readonly stream: string;
    readonly key: readonly string[];
    readonly components: readonly string[];
  };
  /** Count the records the owner holds in one stream of the fixture source through an independent owner read. Null when
   * the read is refused or unavailable. */
  readonly countRecords?: (stream: string) => Promise<number | null | OwnerRecordCountObservation>;
  /** Record, through the deployment's own owner route, that one stream of the fixture source now holds its complete
   * collection (a completion receipt for the live set as it stands). Return the live count the deployment's own
   * receipt holds; null when the deployment has no such state for the stream or refuses it. */
  readonly recordStreamComplete?: (stream: string) => Promise<{ readonly liveCount: number; readonly countEvidence?: OwnerRecordCountObservation["evidence"] } | null>;
  /** Read, through a deployment route, whether one stream of the fixture source holds its complete collection, decoded
   * from the field the deployment serves. Null when the deployment serves no such status or it cannot be read. A
   * deployment with no such route may supply it as an isolated control instead, and then must supply
   * streamCompletenessReads. */
  readonly readStreamCompleteness?: (stream: string) => Promise<"complete" | "not-complete" | null>;
  /** Only when readStreamCompleteness is an isolated control (the operator reads the deployment's own store from outside
   * it, read-only) rather than a deployment route: one line per read so far, in order, naming the control and the raw
   * value it read. The case names every line on its row, so a reader sees what each state rested on. */
  readonly streamCompletenessReads?: () => readonly string[];
  /** Whose state the acceptance of this fixture's source declaration is. Omit when the target does not say. */
  readonly declarationAcceptance?: DeclarationAcceptance;
  /** Snapshot the deployment's declaration trust record and its outbound declaration retrieval audit.
   * Read-only; the suite calls it before and after an ordinary request. */
  readonly declarationActivity?: () => Promise<DeclarationActivity | null>;
  /**
   * The source id the request naming an unaccepted source (AS-52) names. A target with no retrieval audit of its own
   * names the address of a listener the run owns, as authority and declaration address, so a retrieval would reach the
   * listener. Omit it to name the suite's reserved address.
   */
  readonly unacceptedSource?: () => Promise<string>;
  /** Offer the AS one synthetic declaration pointer on a reserved host through a synthetic resolver, and return
   * the AS's own audit records for each hop. In "redirect-outside-policy" the redirect target resolves to an
   * address the deployment's policy denies. Never send live traffic to private networks. */
  readonly declarationFetch?: (scenario: DeclarationFetchScenario) => Promise<DeclarationFetchTrace | null>;
  /** The provenance class (`source.kind`) of the retained declaration for `SELECTION_FIXTURE.source`, read
   * back from the AS's own declaration record rather than from any grant. Null when it cannot be read. */
  readonly declaredSourceKind?: () => Promise<string | null>;
  /** The deployer's tested final-review wording for one language. */
  readonly disclosureTemplate?: DisclosureTemplate;
  /** Disposable-deployment control of the owner's identifier election for this client. `begin` resets to a
   * synthetic subject and client with no grant and records the election before the first grant; null when the
   * deployment offers no such choice. `change` alters the election after a grant exists and returns whether the
   * deployment accepted it. */
  readonly identifierElection?: {
    readonly begin: (election: IdentifierElection) => Promise<IdentifierElection | null>;
    readonly change: (election: IdentifierElection) => Promise<boolean | null>;
  };
  /** The fixture source's current declaration revision when this fixture was captured, if it is not the boot
   * revision (`SELECTION_FIXTURE.revision`). A deployment that cannot re-point the source to the boot revision restores
   * the boot content under a fresh version before each case and names that version here. Omit it when the boot revision
   * is current. */
  readonly declarationRevision?: string;
  readonly declarationSnapshot?: () => object;
  /** Sole eligible main-stream handle observed by the fixture owner for this client. */
  readonly instanceId: string;
  /** The same connection under the name the kit writes it with, for a product whose owner pages use that name. */
  readonly writtenAs?: string;
  /** This client's handle for a live instance of another source the owner holds: it exists, is well formed, and is no
   * instance of the fixture source's streams. Null or omitted when the owner holds none. */
  readonly otherSourceInstanceId?: () => Promise<string | null>;
  /** Date-time field meaning read independently from the retained fixture declaration.
   * This vector declares "The instant the source recorded the event." */
  readonly instantTimeMeaning?: string;
  /** Render the consent page for a client whose logo_uri points at a synthetic recorder host, in the stated
   * treatment, and return the renderer snapshot. */
  readonly logoRender?: (variant: ConsentLogoVariant) => Promise<ConsentLogoRender | null>;
  /** Private fixture identifiers absent from the public request and all approved terms. Capture every
   * OAuth error_description delivered by body or redirect on a refused minimum, including an empty list. */
  readonly minimumRefusal?: {
    readonly unapproved: { source: string; instance: string; record: string; field: string };
    readonly capture: () => Promise<{ outcome: SelectionOutcome; descriptions: readonly string[] } | null>;
  };
  /** Replay the same ordinary valid selection to the pre-authentication boundary with the sole eligible
   * instance connected, then with none. Return every client-visible answer before the owner authenticates, raw and
   * in order (`preAuthentication`); when called with the instance connected, also the same requests made again in the
   * same state (`control`). The case reads from the two same-state runs which members the server varies per
   * transaction, and decides on the rest. Values a builder names as "inputs" or "correlation" never decide. Omit the
   * hook when the entry cannot be replayed. */
  readonly publicEntry?: (eligible: boolean) => Promise<{
    readonly eligibleInstances: readonly string[];
    /** Builder-labelled; ignored by the case. */
    readonly inputs?: readonly ("public-capabilities" | "owner-state")[];
    readonly capabilities?: unknown;
    readonly clientOutcome?: SelectionOutcome;
    readonly preAuthentication?: readonly AuthorizationPrivacyTranscript[];
    readonly control?: readonly AuthorizationPrivacyTranscript[];
  } | null>;
  /** Publish `nextRevision` with note added to schema.required. Preserve the already staged transaction. */
  readonly publishNextDeclaration?: () => Promise<{
    readonly version?: string;
    readonly required: readonly string[];
  } | null>;
  /** Add the fieldFloor stream under the main fixture source and connection, and independently read the retained
   * declaration. Omit the hook or return null when this fixture cannot be arranged. */
  readonly readTwoStreamFloorDeclaration?: () => Promise<{
    readonly source: string;
    readonly revision?: string;
    readonly streams: readonly {
      readonly name: string;
      readonly primaryKey: readonly string[];
      readonly required: readonly string[];
    }[];
  } | null>;
  /** The versioned terms that apply to this client's next request, read before consent and without the retained
   * consent evidence. A case calls it right before it submits, so a revision published by an earlier case is seen.
   * Return null when the adapter cannot read them. */
  readonly recipientAuthority?: () => Promise<{ readonly id: string; readonly version: string } | null>;
  /** Replay one ordinary synthetic authorization per entry point with a registered and an unregistered fixture
   * callback, and return each response the AS sent. Use only reserved callback hosts. */
  readonly redirectValidation?: () => Promise<readonly RedirectValidationTrace[] | null>;
  /** Set the optional stream's sole instance ineligible without changing public capabilities. */
  readonly removeOptionalEligibility?: () => Promise<{ readonly eligibleInstanceIds: readonly string[] } | null>;
  /** Set one synthetic value in the field, render it through every ordinary consent sink that shows the field,
   * and return one entry per value and sink. No payloads: values are ordinary text. */
  readonly renderInert?: (
    field: SafeRenderField,
    values: readonly string[]
  ) => Promise<readonly RenderedField[] | null>;
  /** Complete one ordinary approval of the synthetic subject by the grantors the deployment's authority policy
   * requires, and return what the AS's own surfaces and records held. Null when the deployment cannot arrange it. */
  readonly representativeApproval?: () => Promise<RepresentativeApprovalTrace | null>;
  /** Attempt approval by an authenticated grantor whom the authority policy does not authorize for the same
   * disclosure, and return what the AS showed and accepted. Null when the deployment cannot arrange it. */
  readonly representativeRefusal?: () => Promise<RepresentativeRefusalTrace | null>;
  /** Ordered target-side events from an ordinary representative approval. Record all private eligibility
   * resolution and subject-specific review events, including those before the authority decision. */
  readonly representativeReview?: () => Promise<
    readonly ("authority-verified" | "private-resolution" | "subject-review" | "approval")[] | null
  >;
  /** The ordinary synthetic result delivery, plus one fresh code redeemed without the client's proof. */
  readonly resultDelivery?: () => Promise<ResultDeliveryTrace | null>;
  /** The client the deployment registered before this run in the given requester identity state, or null when it
   * registered none in that state. Pass its id as `submit`'s `clientId`; no registered identity is changed. */
  readonly identityClient?: (state: IdentityState) => Promise<IdentityClient | null>;
  readonly statementDeclaration?: {
    readonly stream: string;
    readonly field: string;
    readonly format: string;
    readonly meaning: string;
    readonly contentMayExceed: boolean;
  };
  /**
   * Clauses exercise only the fixture declaration and ordinary owner choices.
   * Pass details verbatim as authorization_details without correcting,
   * populating or prevalidating any detail. An interaction is present only
   * when actually reached in the target. Start a fresh transaction each time.
   * When supplied, pass clientDisplay as top-level client_display.
   */
  readonly submit: (
    details: readonly unknown[],
    options?: {
      readonly clientDisplay?: Readonly<Record<string, string>>;
      readonly clientId?: string;
      /** Equal keys repeat the same request body in fresh transactions of this disposable fixture only. */
      readonly repeatKey?: string;
    }
  ) => Promise<SelectionSubmission | null>;
  readonly supportsFixtureStatement?: boolean;
  /** Exact declarations installed through the ordinary path, read back independently of the rendered approval. */
  readonly temporalSortDeclarations?: readonly {
    readonly stream: string;
    readonly cursor: string;
    readonly consent: string;
    readonly format: string;
  }[];
  /** Flat declaration label in a retained snapshot without default_language or language maps. */
  readonly untaggedLabel?: { readonly member: string; readonly text: string };
}
