// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationPrivacyTranscript, PrivateSelectionVariant } from "../adapter.ts";
import type { OwnerCallbackExpectation } from "../journey/authorization-journey.ts";
import type { IdentifierElectionReceipt } from "../identifier-election-receipt.ts";
import type { ClientFixtureOwnerChoice, FixtureStreamGrant } from "../client-selection.ts";
import type { MinimumCollectionCapture, MinimumCollectionReceipt } from "../collection-removal-receipts.ts";
import type { DeclarationDisplayBinding, DeclarationDisplayValueChange } from "../declaration-display-binding.ts";
import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";
import type { PairwiseEntityTable } from "../pairwise-entity-table.ts";
import type { SentParameters } from "../product-answer.ts";
import type { RealClientEntryCapture } from "../real-client-entry.ts";
import type { GrantorBinding } from "../representative-approval.ts";
import type { ConsentBindingReceipt, ExpectedTerms } from "../retained-consent-binding.ts";
import type {
  DeclarationAcceptance,
  DeclarationFetchScenario,
  DeclarationFetchTrace,
  DeclarationPointerProbe,
  DeclarationLabel,
  DisclosureStatement,
  IdentifierElection,
  IdentityClient,
  IdentityState,
  SelectionReviewTerms,
} from "../selection-fixture.ts";

export type OwnerEligibility = "eligible" | "no-instance" | "optional-ineligible" | PrivateSelectionVariant;

export interface AuthorizationOwnerChoice {
  /** A condition the owner proposes on the review, in the owner's words; a route carries it as `{ownerCondition}`. */
  readonly condition?: string;
  /** A retention the owner proposes on the review; a route carries it as `{ownerConditions}` and on the review read's query. */
  readonly retention?: { readonly max_duration: string; readonly on_expiry: "delete" };
  readonly expiresAt?: string;
  readonly language?: string;
  readonly representativeSessions?: readonly string[];
  readonly streams?: Readonly<Record<string, ClientFixtureOwnerChoice | null>>;
}

export interface AuthorizationReviewTerms extends SelectionReviewTerms {
  readonly accessMode: "single_use" | "continuous";
  readonly clientClaims?: readonly string[];
  readonly earlierDeclarationLabels: readonly DeclarationLabel[];
  readonly grantors?: readonly GrantorBinding[];
  readonly streams: readonly FixtureStreamGrant[];
}

export interface AuthorizationReview {
  readonly artifact: AuthorizationReviewTerms | null;
  /**
   * The statements the owner's pages showed about held data and onward disclosure, for a review whose other terms were not
   * read from the page (`shown` is null). Omit when the target does not read them; an empty list is an observed absence.
   */
  readonly disclosureStatements?: readonly DisclosureStatement[];
  /** Semantic observation of visible AS-authored prose, not an echo of the grant fields. */
  readonly displayedAccessMode?: {
    readonly language: string | null;
    readonly mode: AuthorizationReviewTerms["accessMode"] | null;
  };
  /** True when the page states a retention duration in a sentence that goes on after it, so the limit was not read. */
  readonly retentionUnread?: true;
  /**
   * Entries other than the one that opened this review that refused the same client request, as the product answered them
   * (for example an owner page's own request-push route). Absent when none refused. Each is judged apart from the entry the
   * review came from.
   */
  readonly entryRefusals?: readonly { readonly entry: string; readonly errorCode?: string; readonly status: number }[];
  /** Independent final-page regions; null is a captured absence, not an unread field. */
  readonly requesterLinks?: {
    readonly policy_uri?: string | null;
    readonly tos_uri?: string | null;
  };
  /**
   * Independently captured ordinary browser/asset trace for this review, with the configured logo policy branch.
   * `complete` is true only when the capture covers the whole review surface; `requestedUrls` is every asset the
   * browser or server requested for it, and `visibleIconUrl` is the icon actually shown, or null when none was.
   * Omit when no such trace was captured: a rendered page alone cannot show a logo was not requested.
   */
  readonly assetTrace?: {
    readonly complete: boolean;
    readonly logoPolicy: "approved-proxied" | "denied" | "verified";
    readonly requestedUrls: readonly string[];
    readonly visibleIconUrl?: string | null;
  };
  /**
   * Independent semantic reading of the captured final review, recorded by a reader of the page rather than derived
   * from adapter labels or exact phrases. Omit a member when no such reading was made.
   */
  readonly semanticReview?: {
    readonly claimRegister?: "enforcement" | "separate" | null;
    /** Whether the page keeps the data container apart from the other consent categories (Core 1069). */
    readonly dataContainer?: "distinct" | "merged" | null;
    /**
     * Whether the page keeps the client's structured policy declarations apart from the protocol-enforced terms, rather
     * than presenting what the client declares as terms the server enforces (Core 1069).
     */
    readonly policyRegister?: "enforcement" | "separate" | null;
    /**
     * Whether the final review shows declaration-authored text other than the source's display name: stream, field,
     * preset or view labels and meanings (Core 2550, AS item 34). `name-only` means the name is the only such value.
     */
    readonly declarationText?: "name-only" | "more-shown" | null;
    /**
     * Whether the page keeps requester identity metadata, the client's structured policy declarations and its claims apart
     * from each other, rather than merging any two into one category (Core 2520, AS item 7).
     */
    readonly identityPolicyClaims?: "distinct" | "merged" | null;
    readonly independentRecipient?: {
      readonly preventionPromised: boolean;
      readonly restrictionShown: boolean;
    } | null;
  };
  /** `page` is the earlier step's own captured page; an earlier choice with no capture of its page is unobserved. */
  readonly earlierSteps?: readonly { readonly label: DeclarationLabel; readonly affectedChoice: boolean; readonly page?: string }[];
  /** Only for the authenticated reviewer. */
  readonly eligibilityExplanation?: string;
  readonly finish: (decision: "approve" | "decline", revision: string) => Promise<Response>;
  readonly renderedHtml?: string;
  /** The visible words of each consent category, from the `category.*` regions a kit names on its own final review. */
  readonly categoryTexts?: Readonly<Record<string, string>>;
  readonly representative?: {
    readonly events: readonly {
      readonly phase: "authenticated" | "verified" | "subject-review" | "approval";
      readonly session: string;
    }[];
    readonly surface: string;
    readonly approve: (session: string, revision: string) => Promise<boolean>;
  };
  readonly retained: () => Promise<AuthorizationReviewTerms | null>;
  /** Separate owner evidence read, not populated from the rendered view or grant. */
  readonly retainedBinding?: () => Promise<ConsentBindingReceipt | null>;
  /**
   * The same owner evidence read again after the authorization server was stopped and started on its stored state.
   * Absent when the target cannot restart its server; the retained-binding case then cannot show retention.
   */
  readonly retainedBindingAfterRestart?: () => Promise<ConsentBindingReceipt | null>;
  /** Independently captured actual request or authorized standing terms, not inferred from the issued grant. */
  readonly resolvedRecipientTerms?: ExpectedTerms;
  /**
   * The declaration display values the approval's retained consent evidence recorded, each with its member, the
   * language the AS attributed and its exact text, read back through an owner route after the approval. Null when
   * the evidence could not be read; omit the member when the target offers no such read. The earlier-step case reads
   * this in place of `retained`, which carries whole review terms the read does not supply.
   */
  readonly retainedDisplay?: () => Promise<readonly DeclarationLabel[] | null>;
  /** Exact completed-approval display values, with an optional independent final-page inventory. */
  readonly declarationDisplayBinding?: () => Promise<DeclarationDisplayBinding | null>;
  readonly revision: string;
  /** A missing disclosureStatements projection means it was not observed. An empty array records an observed absence. */
  readonly shown: AuthorizationReviewTerms | null;
}

/** What one approval resolved against and retained: the same snapshot when the versions and the review digests agree. */
export interface DeclarationSnapshotEvidence {
  readonly grant: {
    readonly digest: string;
    readonly reviewDigest: string;
    readonly sourceId: string;
    readonly version: string;
  };
  /** The review the owner approved; `version` is null when the target did not observe it on that review. */
  readonly resolution: { readonly reviewDigest: string; readonly version: string | null };
}

/** The persisted-state reader refused the state by not serving, and the target's own operator log said why. */
/** How one stored grant leaves the supported contract: its version, its shape, or the client it is bound to. */
export type StoredGrantFault = "unknown-version" | "unsupported-shape" | "missing-binding";

export interface PersistedStateRefusal {
  readonly refusedToServe: true;
  /** The target's own diagnostic line, as its operator log carried it. */
  readonly diagnostic: string;
}

export interface AuthorizationControls extends FamilyControls {
  /**
   * Make the source's declaration carry one stream whose schema requires no field, and name it with one
   * field a client can select. A target without this control leaves the empty-floor records (AS-51c) Not verified.
   */
  readonly declareEmptyRequiredFloor?: () => Promise<{ readonly stream: string; readonly field: string }>;
  /**
   * The primary key and the required fields of the fixture source's streams, as the server's own owner metadata serves them. It
   * shows whether an empty floor can exist there at all, for a target whose declarations always keep the key required (Core 788).
   */
  readonly readRequiredFloors?: () => Promise<readonly { readonly name: string; readonly primaryKey: readonly string[]; readonly required: readonly string[] }[]>;
  /**
   * Make the source's declaration carry one stream whose `selection` member supports only `fields` (resources: false),
   * and name it with one field a client can select. A target without this control leaves the unsupported-selection-parameter
   * half of 5.3-7 Not verified.
   */
  readonly declareFieldsOnlySelection?: () => Promise<{ readonly stream: string; readonly field: string }>;
  /** Provision an eligible nullable consent-time field and read its schema from the retained declaration. */
  readonly declareNullableConsentTime?: () => Promise<{
    readonly stream: string;
    readonly field: string;
    readonly schema: { readonly type: readonly string[]; readonly format: "date" | "date-time" };
  } | null>;
  /** The client registered before the run in a requester identity state (see IdentityClient), or null when none. */
  readonly identityClient?: (state: IdentityState) => Promise<IdentityClient | null>;
  /** Independently supplied identifier selected by the owner for this client, when observable. */
  readonly identifierForElection?: (clientId: string) => Promise<string | null>;
  /**
   * Replace the synthetic persisted state and report whether its reader accepted it. A target whose reader refuses by
   * not coming up at all (there is then nothing to send a request to) answers with the refusal, naming the diagnostic
   * its own operator log gave. A refusal to serve is not an outage: the target must have said why.
   */
  readonly loadAuthorizationState: (state: unknown) => Promise<boolean | PersistedStateRefusal>;
  /**
   * Take the fact that binds one issued grant to its client out of the stored copy of that grant, leave the deployment's
   * current configuration as it is (it still names the client), start the server on that state, and report whether the
   * reader accepted it, as `loadAuthorizationState` does. The grant was issued through the ordinary routes first. A target
   * without it leaves the duty not to rebuild a missing binding fact from configuration (Core 1477) Not run.
   */
  readonly loadStateMissingBindingFact?: (grantId: string) => Promise<boolean | PersistedStateRefusal>;
  /**
   * For a target that versions each stored grant instead of its whole store (the kit's `persistedGrantVersions`): change
   * the stored record of one issued grant so that it is outside every supported contract, as `example` says, start the
   * server on it, and leave every other grant as it was written. AS-21a, AS-21b and Core 1477 are then judged by grant.
   */
  readonly storeGrantOutsideContract?: (grantId: string, example: StoredGrantFault) => Promise<void>;
  /** Changes synthetic eligibility without publishing public capabilities. */
  readonly publishNextDeclaration: () => Promise<{ readonly version?: string; readonly addedField: string }>;
  /**
   * The handle this client holds for a live instance of ANOTHER source the owner holds: well formed and issued by the AS,
   * naming an instance that exists but is no instance of the fixture source's streams. Null when the owner holds none.
   * A target without it leaves AS-53's real ineligible-instance arm unavailable; only the ghost arm is judged.
   */
  readonly otherSourceInstance?: (clientId: string) => Promise<string | null>;
  readonly setDeclarationLabel: (text: string) => Promise<void>;
  /**
   * Make the source's `display.name` a language map with these versions and this `default_language`, as a publisher
   * supplies them (Core "Display language"). A target without it is judged on the declaration it already carries.
   */
  readonly setLocalizedDeclarationName?: (names: Readonly<Record<string, string>>, defaultLanguage: string) => Promise<void>;
  /** Opt in only on a dedicated disposable fixture; the acknowledgment describes publication, not the shown label. */
  readonly setDeclarationDisplayValue?: (change: DeclarationDisplayValueChange) => Promise<{
    readonly version: string;
    readonly digest: string;
  }>;
  readonly setEligibility: (eligibility: OwnerEligibility) => Promise<void>;
  readonly setIdentifierElection?: (clientId: string, election: IdentifierElection) => Promise<boolean>;
  /**
   * Give the owner a second eligible instance of the fixture source. A target may answer the source's eligible instance
   * handles as the owner's own routes list them (not the consent review), which the suite reads as the independent count.
   */
  readonly setSecondInstance: () => Promise<void | readonly string[]>;
  /** End the second connection `setSecondInstance` made, so the owner's one connection is the only choice again. */
  readonly dropSecondInstance?: () => Promise<void>;
}

export interface AuthorizationPrivacyFinding {
  readonly entryPoint: string;
  readonly observationLimits: string;
  readonly status: "exercised" | "unverified";
  readonly timingMethod: string;
  readonly variants: readonly PrivateSelectionVariant[];
}

export interface PublicRegistrationInventory {
  /** Independently read from the registration store, never from public discovery. */
  readonly clients: readonly {
    readonly id: string;
    readonly kind: "pre-registered-public" | "dynamic" | "owner-scoped" | "private";
  }[];
  /** Synthetic private registration values. Compare locally and never copy them into the report. */
  readonly privateValues: readonly string[];
}

export interface AuthorizationPrivacyStatusInventory {
  /** Every client-visible transaction-status surface in scope. An empty array explicitly records there are none. */
  readonly channels: readonly {
    /** A stable, public label. Never include a transaction identifier, credential or observed value in this name. */
    readonly name: string;
    /** The target when it can supply the capture input; otherwise the suite must add an observer. */
    readonly missingObservationOwner: "target" | "suite";
  }[];
  /** How the complete inventory was established independently of the samples. Not a URL or a transaction identifier. */
  readonly source: string;
}

/** Captured client-visible status for this transaction, with optional evidence from the already-open owner review. */
export interface AuthorizationPrivacyStatusCapture {
  readonly samples: readonly unknown[];
  /**
   * A capture already made while this exact transaction awaited the owner's decision. An adapter reports it
   * with the after-review read; the suite neither starts a new status request nor infers the phase from timestamps.
   */
  readonly whileReviewPending?: { readonly phase: "review-pending"; readonly samples: readonly unknown[] };
}

export type AuthorizationPrivacyStatusRead = {
  readonly entryPoint: "direct" | "pushed";
  readonly pending: Response;
  readonly receipt: Response | undefined;
} & ({ readonly phase: "before-review" } | { readonly phase: "after-review"; readonly decision: Response });

/** Observed terminal result for one requested detail within the same companion authorization. */
export interface CompanionDetailOutcome {
  readonly codeIssued: boolean;
  readonly decision: "approved" | "declined";
  readonly detailIndex: number;
  readonly grantIds: readonly string[];
}

export interface CompanionAuthorization {
  /** Resolve and review both entries together, then correlate each terminal result to its requested position. `seen` gets the token reply. */
  authorize: (
    details: readonly { readonly detail: Readonly<Record<string, unknown>>; readonly approve: boolean }[],
    seen?: (reply: import("../http.ts").PdppResponse) => void
  ) => Promise<readonly CompanionDetailOutcome[] | null>;
  /** End only the selected grant with its lifecycle control; null/false is not evidence that it ended. */
  end: (grantId: string) => Promise<boolean | null>;
  /** Observe the grant's lifecycle separately. Unavailable, temporary or indeterminate reads return null. `seen` gets the reply it rests on. */
  read: (grantId: string, seen?: (reply: import("../http.ts").PdppResponse) => void) => Promise<"active" | "ended" | null>;
  /** Whether the credential that covers the grant is still active by the product's own introspection; null when it does not say. */
  credential?: (grantId: string, seen?: (answer: { readonly status: number; readonly body: unknown }) => void) => Promise<"active" | "ended" | null>;
  /** Whether the product issued one and the same credential for both grants. */
  sharesCredential?: (first: string, second: string) => boolean;
  /**
   * Where the product says it has a companion binding (Core 1333): the kit's declaration or the server's metadata.
   * Undefined when neither does; issuing one credential over two grants is not by itself such a statement.
   */
  statedBinding?: () => string | undefined;
}

/**
 * Evidence associated with the exact issued response. Opaque, isolated fixture sessions label the known people;
 * callers must not record session labels, identifiers or token contents in the report.
 */
export interface RepresentativeIdentityEvidence {
  readonly grantors: Readonly<Record<string, string>>;
  /** Only after verification of the ID Token of this successful exchange and its authenticated person. */
  readonly idToken?: { readonly authenticatedSession: string; readonly subject: string };
}

export type AuthorizationNavigationIntent = "signed-out" | "owner";

export interface AuthorizationFamily extends ConformanceFamily<"authorization", AuthorizationControls> {
  /** Already-captured, matched owner and approval receipts; no target calls. */
  readonly minimumCollectionEvidence?: MinimumCollectionReceipt;
  /**
   * Only a kit target: the selection fixture of the throwaway instance the suite itself started from the kit's launcher.
   * A case that needs a disposable instance may use it when the target offers no disposable server of its own.
   */
  readonly throwawaySelectionFixture?: () => Promise<import("../selection-fixture.ts").SelectionFixture | null>;
  /** Existing approved readback only; not permission to collect another observation. */
  readonly minimumCollectionCapture?: MinimumCollectionCapture;
  /** Entry point for binding-neutral selection probes. Explicit endpoint probes use the advertised routes. */
  readonly authorizationEntry?: "direct";
  /** The kit opens its API review on the owner session, unlike ordinary PAR client arrival. */
  readonly ownerFollowsPushedRequest?: true;
  readonly bindsBrowserCallback?: true;
  readonly metadataObservation?: () => import("../http.ts").PdppResponse;
  readonly resolveMetadataEndpoint?: (address: string, member: string) => string;
  /** Already captured comparisons for this synthetic grant; no production subjects or delivered identifiers. */
  readonly pairwiseEntityTable?: (grantId: string) => Promise<PairwiseEntityTable | undefined>;
  /** Already captured ordinary synthetic elections; reading these receipts never sets or requests an election. */
  readonly identifierElectionReceipt?: IdentifierElectionReceipt;
  /** Independently observed owner-independent correlation values on an actual authorization reply. */
  readonly authorizationPrivacyCorrelation?: (reply: Response) => AuthorizationPrivacyTranscript["responseCorrelation"];
  readonly client: {
    readonly id: string;
    readonly redirectUri: string;
    /** The name the suite registered this client under, when it registered it itself. It outranks inline `client_display`. */
    readonly registeredName?: string;
  };
  /** Opt-in companion binding; single-detail or publicly refused requests are not a substitute. */
  readonly companionAuthorization?: CompanionAuthorization;
  /**
   * Whose state the acceptance of the fixture source's declaration is (Core 1214). With `owner`, a request that only the
   * declaration makes invalid must be deferred to the owner's review and refused there as `access_denied`. With `public`
   * it is refused as `invalid_authorization_details`. Without it those records are Not verified naming this input.
   *
   * With `owner` the suite sends each such request on every entry point the target offers, beside its own matched valid
   * request, and fails it only for an observed violation: a client-visible declaration-dependent refusal before review while
   * the matched request reached review, or a code issued in review. It never passes the deferral: the privacy equivalence of
   * Core 1216, 1228 and 1232 is not established, so the record is Not verified. It needs `review` to open and approve an
   * interaction reached from each entry point.
   */
  readonly declarationAcceptance?: DeclarationAcceptance;
  /**
   * One request with no credential for the declaration of the fixture source's stream (or its public registry or metadata
   * entry), as an outside client would send it. The suite reads the answer to settle whether the declaration is publicly
   * obtainable, which decides whether a check against its `primary_key` may be refused before owner review (Core 1190,
   * 1222). Omit it when the target has no such entry; the answer then stays unsettled and acceptance is as declared.
   */
  readonly publicDeclaration?: (stream: string) => Promise<Response>;
  /**
   * The declaration snapshot behind one approved authorization, read through the target's ordinary routes. `grantId` is the
   * grant the approval issued and `reviewDigest` the digest of the review the owner approved. The target answers with what
   * the review resolved the selection against and what the grant's retained consent evidence recorded; the suite compares
   * them (Core 2515, item 2). Null when the target could not read the retained evidence. Omit it when the target has no such read.
   */
  readonly declarationSnapshots?: (grantId: string, reviewDigest: string) => Promise<DeclarationSnapshotEvidence | null>;
  readonly declarations?: {
    readonly admit: (document: unknown, protectedResource?: string) => Promise<"accepted" | "rejected" | "violation">;
    /**
     * The declaration the suite takes as an input to build its requests (names of presets and views): the publisher's
     * own copy, not an answer of the product. A target that cannot read back what the product retains supplies only
     * this. Without it the suite uses `read`, as before.
     */
    readonly input?: (source: string, revision: string) => Promise<unknown>;
    /**
     * The protected-resource identifier the AS serves and has accepted, as its own metadata states it. Null when the
     * target publishes none.
     */
    readonly servedResource?: () => Promise<string | null>;
    /**
     * Submit a declaration document as given and report the AS's decision with the request that was sent. Used where the
     * decision itself is the evidence, beside `admit`, which reports only its class.
     */
    readonly submit?: (document: Readonly<Record<string, unknown>>) => Promise<import("../adapter.ts").DeclarationOutcome | null>;
    /**
     * What the product serves back for an accepted declaration revision. Tests that judge retention (AS-12 view
     * membership, 5.10-4 equivocation) require it and are Not run without it. It never stands in for an input.
     */
    readonly read?: (source: string, revision: string) => Promise<unknown>;
    /** Independent reread of the product-retained selection seed, tied to its own opaque revision. */
    readonly readSelection?: () => Promise<unknown>;
    /** Offered only by a target whose AS retrieves declarations from a pointer; a target that retrieves none omits it. */
    readonly fetch?: (scenario: DeclarationFetchScenario) => Promise<DeclarationFetchTrace | null>;
    /**
     * Offered by a target that retrieves no declaration, in place of `fetch`: it sends requests that name a declaration by
     * URL at an address the run listens on and reports each answer and what the listener heard. Only that measurement can
     * settle the retrieval duties as Not applicable; a static declaration is supporting evidence.
     */
    readonly pointerProbe?: () => Promise<DeclarationPointerProbe | null>;
  };
  /**
   * What the target claims about the deployment under assessment, and where the claim comes
   * from. Core Section 10 recommends PAR for production deployments only, so the PAR case needs
   * it: no claim leaves that recommendation Not verified; a claimed test deployment makes it Not
   * applicable on that claim.
   */
  readonly deployment?: { readonly purpose: "production" | "test"; readonly source: string };
  /** Independent inventory of supported client entry points in this assessed scope. */
  readonly entryPoints?: readonly string[];
  /** Clients hosted on the synthetic HTTPS origin. No preregistration is performed. */
  readonly hostedClients?: Readonly<Record<"valid" | "invalid" | "policyDenied", AuthorizationFamily["client"]>>;
  /**
   * How the suite proves that a client's instance handle is the connection the owner reviewed, where the review names
   * the owner's own id and the grant the client's handle. `client` reads a stream's records with the client's token;
   * `owner` reads the same stream with the owner's token for the reviewed source. Both are plain Resource Server
   * reads; the suite compares the records they return.
   */
  /**
   * The fixture source's current declaration revision, if it is not the boot revision (`SELECTION_FIXTURE.revision`).
   * A deployment that cannot re-point the source to the boot revision restores the boot content under a fresh version
   * between cases and names that version here, as `SelectionFixture.declarationRevision` does. Omit it when the boot
   * revision is current.
   */
  readonly declarationRevision?: () => string | undefined;
  /** Where the product's own review answer states the declaration revision (the kit's `reviewRead.returns.declarationVersion`). */
  readonly reviewedRevisionPath?: string;
  /** The suite's identity for the currently published fixture snapshot, not its product revision. */
  readonly declarationSnapshot?: () => object;
  readonly instanceRecords?: {
    readonly client: (token: string, stream: string) => Promise<Response>;
    readonly owner: (stream: string) => Promise<Response>;
  };
  /** Authenticated RS observation or its co-located equivalent. */
  readonly introspect?: (token: string) => Promise<unknown>;
  readonly metadataUrl: string;
  /** Exact configured issuer, including an intentional trailing slash. */
  readonly metadataIssuer?: string;
  readonly narrowing?: (grantId: string) => Promise<{
    readonly keep: string;
    readonly delete: string;
    readonly preselected: "keep" | "delete" | null;
    /** The read state the same narrowing view gives for the grant (for example "active"), when it states one. */
    readonly readState?: string | null;
    readonly finish: (disposition: "keep" | "delete") => Promise<void>;
  } | null>;
  /**
   * Observe the named channel for this exact client transaction and phase. Return an ordered JSON-compatible capture
   * including all client-visible output in that phase; retain the semantics of any terminal response or observed
   * absence. Match only independently established, owner-independent transaction correlation. Return null when no
   * comparable capture is available. An empty array is not evidence that the channel was observed. A raw array
   * records only the named before/after phase, never the pending review. The optional capture in
   * `AuthorizationPrivacyStatusCapture` records that separately, without any additional suite read.
   */
  readonly observePrivacyStatus?: (
    channel: string,
    read: AuthorizationPrivacyStatusRead
  ) => Promise<AuthorizationPrivacyStatusCapture | readonly unknown[] | null>;
  /** Read only verified identity facts from this representative exchange. */
  readonly observeRepresentativeIdentities?: (reply: Response) => Promise<RepresentativeIdentityEvidence | null>;
  /**
   * Follow an authorization entry through the adapter's isolated owner session. Return that transaction's
   * authenticated review, its terminal refusal response, or null if neither could be observed.
   * This hook does not submit a decision.
   */
  readonly observeReviewEntry?: (location: string, callback?: OwnerCallbackExpectation) => Promise<AuthorizationReview | Response | null>;
  /**
   * Open the paired RS that trusts this issuer and serves the same selection fixture. The case reads
   * owner stream metadata and uses this AS's actual OAuth credential on the companion's normal route.
   */
  readonly openClientView?: () => Promise<{
    readonly queryBase: string;
    readonly ownerToken: string;
    /** The parameters the owner's own reads carry on this server (the kit's `ownerReadScope`), when it needs any. */
    readonly ownerQuery?: Readonly<Record<string, string>>;
    readonly view: string;
    readonly close: () => Promise<void>;
  }>;
  /**
   * Returns the deployment to its starting state before each case (the owner's connection back, a second one removed),
   * as `ResourcesFamily.beforeCase` does. Nothing is called when no case changed it.
   */
  readonly beforeCase?: () => Promise<void>;
  readonly otherClient?: AuthorizationFamily["client"];
  /**
   * A client the deployment's operator has given a grant lifetime, offered only by a target whose ordinary `client` has
   * none (a real app is never given one). The cases whose subject is an expiry the AS assigns repeat their exchange as
   * this client when the ordinary client's grant carries no expiry, and say so in their result.
   */
  readonly lifetimeClient?: AuthorizationFamily["client"];
  /**
   * Set when the deployment's client-facing authorization entry is outside the assessed deployment and the
   * adapter plays that step through `request`. `exchangeOf` names the exchange really sent for a response of
   * the played step (undefined for any other response), so evidence never calls it the advertised endpoint.
   * `missing` names the client-reachable entry the run lacks: AS-1, which needs a client's request accepted at
   * an entry of the assessed deployment, reads Not verified naming it instead of passing on the played step.
   */
  readonly playedEntry?: {
    readonly exchangeOf: (response: Response) => string | undefined;
    readonly missing: string;
    /**
     * The parameters the adapter really sent for this response of the played step, decoded (the JSON members of a form
     * body, `authorization_details` and `client_display`, as objects). The suite compares them with the request it built:
     * equal is verified, different is an adapter error, and absent means a refusal of this step cannot be blamed on the
     * product (Core duty attribution, rows X1 and X2).
     */
    readonly sentParameters?: (response: Response) => SentParameters | undefined;
  };
  /** Independent signed-out client-wire intake for the exact original response, not a new probe or played step. */
  readonly realClientEntry?: (response: Response) => Promise<readonly RealClientEntryCapture[] | null>;
  /**
   * For a deployment whose advertised authorization endpoint serves no client GET: hands the client's own authorization
   * request to the deployment's real client-facing entry (for a product that serves it as a page, that page, after the request is pushed there as an
   * app does) and returns the exact signed-out GET it sent, with redirects not followed, and the unmodified answer. The
   * answer is read by `realClientEntry`, so the observation stays the target's own, never a step the run plays.
   */
  readonly clientEntry?: (request: Request) => Promise<{ readonly request: Request; readonly response: Response } | null>;
  readonly privacyReport?: () => Promise<readonly AuthorizationPrivacyFinding[]>;
  readonly privacyStatusChannels?: AuthorizationPrivacyStatusInventory;
  /**
   * A processing permission this AS advertises as supported and whose request its owner review can approve.
   * Without it a case cannot ask for a permission the AS accepts, so what the AS issues for one is Not verified.
   */
  readonly processingPermission?: string;
  /**
   * Declared by the adapter when the target keeps no owner language preference to set (Core "Display language": the
   * owner's preference leads the priority list "when one exists"). The owner-preference vector is then not applicable and
   * the request-language and default vectors are still judged. Absent means the target has one; silence is never this.
   */
  readonly ownerLanguagePreference?: "unsupported";
  /** An exact allowed expiry from a control the final owner page actually offers; omit when it offers none. */
  readonly ownerExpiryChoice?: () => string | undefined;
  /** Classify every registration in the disposable issuer, including the private controls. */
  readonly publicRegistrationInventory?: () => Promise<PublicRegistrationInventory | null>;
  readonly representativeSessions?: {
    readonly authorized: readonly string[];
    readonly unauthorized: string;
    /** An expiry this representative fixture actually offers, permitted by its clock and policy. */
    readonly approvalExpiresAt?: () => string;
  };
  /** Ordinary OAuth exchanges. The adapter may connect to a deployment or dispatch in process. */
  readonly request: (request: Request, navigationIntent?: AuthorizationNavigationIntent) => Promise<Response>;
  /** Start the authenticated owner interaction through the adapter's isolated fixture. */
  readonly review?: (location: string, choice?: AuthorizationOwnerChoice, callback?: OwnerCallbackExpectation, documentRefusal?: boolean) => Promise<AuthorizationReview | null>;
  /**
   * Plain words, for the report, on how the owner's step for the request at this location was made when it was not made
   * on the owner's own surface (for example: the choice was sent to the deployment's own endpoint because its page does not
   * offer it). Undefined when the owner's surface carried it. Read after `review` answers or refuses for that location.
   */
  readonly ownerStepNote?: (location: string) => string | undefined;
  /**
   * Independent review of the exact disclosure captured from the owner's pre-confirmation view.
   * Return true when the copy states all of Core 1530's effects for this option, false for an
   * observed omission or contradiction, or null when the full view or its meaning could not be reviewed.
   * A configured template or the server's claim of conformance does not establish what the owner saw.
   */
  readonly reviewNarrowingDisclosure?: (
    grantId: string,
    option: "keep" | "delete",
    renderedText: string
  ) => Promise<boolean | null>;
}

export const AUTHORIZATION_FAULTS = [
  "AS-1",
  "5.3-7",
  "AS-2a",
  "AS-5a",
  "AS-6a",
  "AS-14a",
  "AS-27a",
  "AS-27b",
  "AS-27c",
  "AS-27d",
  "AS-27f",
  "AS-33",
  "8.4-1",
  "6.9-7",
  "6.6-6",
  "6.11-4",
  "6.11-5",
  "AS-7a",
  "AS-34a",
  "AS-45",
  "AS-49",
  "AS-52a",
  "6.12-25",
  "6.12-29",
  "AS-56a",
  "AS-57a",
  "AS-3a",
  "AS-4",
  "AS-11a",
  "AS-13a",
  "AS-13c",
  "AS-15a",
  "AS-16a",
  "AS-24a",
  "AS-24b",
  "AS-28a",
  "AS-28d",
  "AS-29a",
  "AS-29b",
  "7.4-1",
  "AS-30a",
  "6.11-1a",
  "6.11-1b",
  "6.11-2",
  "4.3-6a",
  "4.3-6b",
  "6.11-9",
  "6.13-1",
  "6.14-5",
  "6.15-4",
  "6.15-10",
  "AS-30d",
  "AS-30e",
  "AS-31a",
  "AS-46c",
  "7.15-10",
  "7.12-1",
  "7.12-2",
  "7.12-3",
  "P3-1",
  "AS-51a",
  "AS-51c",
  "AS-51d",
  "AS-53a",
  "7.2-13",
  "7.2-10",
  "7.2-16",
  "7.3-4",
  "AS-12",
  "AS-21a",
  "AS-22a",
  "AS-23a",
  "AS-36d",
  "AS-48a",
  "AS-50a",
  "5.R936-2",
  "5.10-4",
  "5.10-4-mn",
  "5.R798-2",
  "5.R942-1",
  "5.R942-2",
  "5.R942-3a",
  "5.R942-3b",
  "5.R944-2",
  "6.R1202-5",
  "5.10-8",
  "7.4-4",
  "7.4-5",
  "S10-grant-integrity-2",
  "7.24-3",
  "6.8-24b",
  "6.R1030-1",
  "6.R1030-2",
  "6.R1069-2",
  "6.R1053-2",
  "6.R1057-1",
  "6.5-4",
  "7.2-9",
  "6.R1077-1",
  "6.R1079-1",
  "6.R1081-1",
  "7.2-12",
  "6.16-11",
  "6.16-21",
  "6.16-13",
  "7.2-6",
  "7.2-8",
  "7.2-17",
  "6.R1206-1",
  "6.R1206-2",
  "6.R1210-1",
  "6.R1187-1",
  "7-1692-0",
  "6.5-2",
  "O7-2",
  "6.R1029-1",
  "6.R1034-2",
  "6.R1053-1",
  "6.R1080-1",
  "6.R1091-2",
  "6.5-5",
  "7-1379-5",
  "7-1379-7",
  "6.R1032-1",
  "6.R1033-1-m",
  "6.R1033-2",
  "6.1-7",
  "6.1-12",
  "6.L1032-1",
  "6.L1034-1",
  "5.R879-1",
  "5.6-13",
  "6.R1041-1",
  "S11-data-minimization-2",
  "6.R1286-1",
  "6.R1288-1",
  "6.R1290-1",
  "6.R1291-1",
  "6.R1292-1",
  "6.R1293-1",
  "6.R1294-1",
  "6.R1295-1",
  "6.R1297-1",
  "6.R1298-1",
  "6.R1299-1",
  "6.8-24a",
  "O7-1",
  "7-1390-10",
] as const;

export type AuthorizationFault = (typeof AUTHORIZATION_FAULTS)[number];
export type AuthorizationStandIn = StandInFamily<AuthorizationFamily, AuthorizationControls, AuthorizationFault>;

export const AUTHORIZATION_MEMORY_LIMIT =
  "In-process OAuth, synthetic owners and declarations, and in-memory state. No deployment, network timing, or crash-durability evidence.";
