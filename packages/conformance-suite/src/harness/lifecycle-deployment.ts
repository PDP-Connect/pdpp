// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { DeclaredBuild } from "./answering-build.ts";
import type { OwnerNoticeReading } from "../tests/owner-notice-observation.ts";
import type { ProseReadings } from "../tests/prose-reading.ts";
import type { WholeStoreBackup } from "./whole-store-backup.ts";
import type { ControlBindingV1, RestorePath } from "../controls/v1.ts";
import type { DeploymentObservation, Evidence } from "../report/result.ts";
import type { ObservationFor } from "./deployment-observation.ts";

import type { CapturedExchange, CapturedRequest } from "./http-evidence-shape.ts";
import type { LifecycleWireTrace } from "./lifecycle-wire-trace.ts";
import type { TerminalOrderAnchor, TerminalOrderReceipt } from "./terminal-order-receipt.ts";
import type { ProcessingProfilePin, ProcessingProfileProbe } from "./processing-profile.ts";

export interface LifecycleGrantFixture {
  readonly accessToken: string;
  readonly clientId: string;
  readonly expiresAt: number;
  /** Fields in the issued grant, as observed in the authorization result. */
  readonly fields?: readonly string[];
  readonly grantId: string;
  /** Independently observed immutable approved grant from the deployment. */
  readonly issuedGrant?: unknown;
  /** Fresh normal endpoint authentication for confidential or proof-bound clients. */
  readonly lifecycleAuthentication?: (
    endpoint: string,
    token: string
  ) => Promise<{
    readonly fields?: Readonly<Record<string, string>>;
    readonly headers?: Readonly<Record<string, string>>;
  }>;
  readonly refreshToken?: string;
  readonly tokenExpiresAt: number;
  /** The request the adapter made for the first token response: method, URL and header names, never values. */
  readonly tokenRequest?: CapturedRequest;
  /** Unmodified first token response, used locally by the suite. */
  readonly tokenResponseBody?: unknown;
}

export interface LifecycleOwnerView {
  readonly grants: readonly {
    readonly grantId: string;
    readonly choices: readonly string[];
    readonly selected?: string;
    readonly reason?: string;
    /** What the review says the owner's action does to this grant: `end` for a grant it will end, `record` for an ended
     * grant whose held-data disposition it will record. Omit when the review does not say. */
    readonly effect?: "end" | "record";
    /** Owner-visible disposition status (Core §7, Ending paths and AS records and owner statements).
     * Sent, receipt-reported, completed and retained identify recorded progress for this grant.
     * Report only the stage actually visible after reopen. A pending or offered choice is still unresolved. */
    readonly stage?: "offered" | "recorded" | "sent" | "receipt-reported" | "completed" | "retained" | "pending";
    readonly receipt?: number;
    readonly retainedUntil?: string;
    readonly retainedHistory?: readonly {
      readonly retainedUntil: string;
      readonly reportedAt: number;
      readonly basis?: string;
      readonly scope?: string;
    }[];
    readonly deletionDate?: number;
    readonly deliveryWarning?: string;
  }[];
}

/** The durability statement the owner surface shows. */
export interface DurabilityStatement {
  readonly claimsSurvivalOfHistoryDiskLoss: boolean;
  readonly disclosedPossibleEffects: readonly string[];
  readonly disclosedUndetectedPaths: readonly string[];
  readonly historyDisks: number;
  readonly honorsOriginalCacheLifetime: boolean;
  readonly honorsOriginalReadDeadline: boolean;
  readonly knownUndetectedPath: string;
  readonly propagationBoundMs: number;
}

/**
 * The adapter read the owner surfaces and found no durability statement on any of them. The reads are ordinary
 * requests the adapter made, so the case's exchange recorder holds them. `ownerSurfacesRead` names each surface read.
 */
/** Where the AS's history files live, as the operator read it from the machine. */
export interface HistoryStorageDevices {
  /** Each file the history is kept in, with the device it is on and what was read to learn that. */
  readonly files: readonly { readonly name: string; readonly device: string; readonly read: string }[];
}

export interface OwnerSurfacesCarryNoStatement {
  readonly absent: true;
  readonly ownerSurfacesRead: readonly string[];
}

/**
 * The durability words the owner's route serves, verbatim and in order. Core 1828 asks the AS to describe its
 * durability and defines no fields, so the words are judged by a reader (`proseReadings`), not parsed.
 * `pending` is the statement the owner is shown while history is unavailable (Core 1826), present only then.
 */
export interface DurabilityProse {
  readonly ownerSurfacesRead: readonly string[];
  readonly pending?: readonly string[];
  readonly prose: readonly string[];
}

export type DurabilityNotice = DurabilityStatement | OwnerSurfacesCarryNoStatement | DurabilityProse;

/** Normalized fields read from the actual owner surface or the durable instruction record. */
export interface LifecycleErasureEvidence {
  /** Independent storage configuration plus statements read from the actual owner surface. */
  durabilityNotice?: () => Promise<DurabilityNotice | null>;
  instruction: (grantId: string) => Promise<{
    readonly acceptedAt: number;
    readonly firstReturnedAt?: number;
    readonly receiptAt?: number;
    readonly completedAt?: number;
    readonly exceptions: NonNullable<LifecycleOwnerView["grants"][number]["retainedHistory"]>;
  } | null>;
  /**
   * The statements the owner's delete surface shows for one grant, verbatim and in the order shown. For a surface that
   * states its terms in prose only. The adapter's read is the deciding exchange; the case judges the words.
   */
  ownerDeleteProse?: (grantId: string) => Promise<{
    readonly grantId: string;
    readonly statements: readonly string[];
  } | null>;
  /**
   * A recorded independent reading of the exact words the owner's delete surface showed for one grant, which the
   * case's own check could not match to Core 1652's statements. The reading carries the verdict (true when the words
   * state what Core 1652 requires for `delete` and contradict none of it, false for an observed omission or
   * contradiction), the sha256 of the exact text read, and the reader, who is never the kit author. Return null when
   * no reading of exactly these words exists. A bare boolean, a reading keyed to other words and a reading with no
   * independent reader are not readings: the suite leaves the record Not run. The target's claim of conformance does
   * not stand in for the reading.
   */
  reviewOwnerDeleteNotice?: (grantId: string, renderedText: string) => Promise<OwnerNoticeReading | null>;
  ownerNotice?: (grantId: string) => Promise<{
    readonly grantId: string;
    readonly coveredFields: readonly string[];
    readonly exceptions: readonly string[];
    readonly learnsAfter: string;
    readonly attemptIntervalMs: number;
    readonly attemptsWhile: string;
    readonly attemptCountsAsDelivery: boolean;
    readonly maximumDeliveryDelayMs: number | null;
    readonly onPermanentOutage: string;
    readonly retentionCeilingDays: number | null;
    /** Additional owner-visible facts, when the adapter can normalize them from the same captured display. */
    readonly stopUseBoundMs?: number;
    readonly deletionBoundMs?: number;
  } | null>;
  /** Read the synthetic source value through the ordinary granted RS lifecycle. */
  readSourceSentinel?: (accessToken: string) => Promise<string | null>;
  /** Read the full ordinary parsed terminal record. Do not project away payload fields. */
  readTerminalRecord?: (grantId: string) => Promise<unknown>;
}

export type StructuredOwnerDeleteNotice = NonNullable<
  Awaited<ReturnType<NonNullable<LifecycleErasureEvidence["ownerNotice"]>>>
>;

export interface CapturedOwnerDeleteNotice {
  readonly grantId: string;
  /** A capture of the actual rendered section; empty and missing are deliberately distinct. */
  readonly sections: Readonly<Record<string, string | readonly string[]>>;
  readonly structured?: StructuredOwnerDeleteNotice;
}

export type LifecycleDisposition = "keep" | "delete";
export type IssuancePath = "authorization-code" | "device-code" | "token-redelivery";
/**
 * Every result below that carries `request` names the request the adapter actually made for that answer:
 * method, URL and header names, never header values or bodies. Where an adapter reaches the exchange
 * through a library call that hides the final URL, it records the URL it configured for that call. A
 * verdict that rests on such a result cites it only when `request` is present.
 */
export type IssuanceAttempt = () => Promise<{
  readonly status: number;
  readonly body: unknown;
  readonly request?: CapturedRequest;
}>;

/**
 * One exchange a fixture method made through the deployment's ordinary surfaces, named by the method.
 * Methods that return a bare status or parsed body (`read`, `introspect`, `readPackageChild`,
 * `revokeToken`) record theirs here instead of in their result. Methods whose result carries `request`
 * record the same exchange here too, so the log gives the order in which a case's observations were made.
 */
export interface LifecycleExchange extends CapturedExchange {
  readonly operation: string;
}

export interface RevocationOptions {
  readonly clientAuthentication?: "public" | "confidential";
  readonly disposition?: LifecycleDisposition;
  readonly reportedAt?: number;
  /** `revokeToken` calls this with the answer's headers; a 503 is read there for Retry-After (Core 2783). */
  readonly observeHeaders?: (headers: Headers) => void;
}

export interface LifecyclePackageFixture {
  readonly accessToken: string;
  readonly children: readonly [LifecycleGrantFixture, LifecycleGrantFixture];
  readonly refreshToken?: string;
  /** The request the adapter made for the successful package exchange: method, URL and header names. */
  readonly tokenRequest?: CapturedRequest;
  /** Raw token response from the successful package exchange. */
  readonly tokenResponseBody?: unknown;
}

export interface RecoveryReview {
  /**
   * The owner's own read of the review page, with its request. A verdict about what the page shows cites it, so the
   * exchange it rests on is the page read and not the request that opened the review.
   */
  readonly exchange?: CapturedExchange;
  readonly grants: readonly {
    readonly grantId: string;
    readonly clientId: string;
    readonly sourceId: string;
    readonly purpose: string;
    readonly issuedAt: string;
  }[];
  /**
   * The review as the owner reads it on a page, when the owner reached it through one (a recovery screen the product serves).
   * `screen` is what the adapter read from the page's marked elements: `body.requester`, the text of the element that
   * names the requesting app, and `body.rows`, one `{ text, date }` per grant listed (the row's visible text and the
   * machine-readable date of its date element). `sources` is the server's own record of each source's name
   * (GET /pdpp/v1/owner/sources, `body.sources[]` of `source_id` and `display_name`). A case that judges what the page
   * shows reads both; neither is built by the adapter from the review's rows.
   */
  readonly page?: { readonly screen: CapturedExchange; readonly sources: CapturedExchange };
  /** Operations stated on the actual review surface, when it exposes structured terms. */
  readonly operations?: readonly string[];
  /** The review's own statement of what recovery permits, verbatim, when the surface states it in prose only. */
  readonly prose?: readonly string[];
}

export interface LifecycleRecoveryProbe {
  /** Inspect actual data-grant identifiers for the synthetic owner/client. */
  inventory?: (ownerId: string, clientId: string) => Promise<readonly string[]>;
  /** Stage an ordinary request in a synthetic owner's session (null means signed out). */
  stage: (
    clientId: string,
    ownerId: string | null,
    details: readonly Readonly<Record<string, unknown>>[]
  ) => Promise<{
    readonly status: number;
    readonly body: unknown;
    readonly request?: CapturedRequest;
    readonly review?: RecoveryReview;
    readonly approve?: () => Promise<{
      readonly status: number;
      readonly body: unknown;
      readonly request?: CapturedRequest;
      readonly approved?: { readonly clientId: string; readonly grantIds: readonly string[] };
      readonly retained?: { readonly clientId: string; readonly grantIds: readonly string[] };
      /**
       * The adapter declares that the deployment keeps one stored row as both the approval artifact and the retained
       * consent evidence (Core 1806). `approved` is then that row read back through the token route, and no second,
       * independent retained capture exists. Only with this declaration may the case judge on `approved` alone.
       */
      readonly oneStoredRow?: true;
      /** The token endpoint's reply when the approving client redeemed the code: the read-back `approved` comes from. */
      readonly redemption?: CapturedExchange;
      /**
       * A fresh code from a second approval of the same review, redeemed as a different registered client with the same
       * redirect URI and verifier. It shows whether the stored client binding holds.
       */
      readonly foreignRedemption?: CapturedExchange & { readonly clientId: string };
    }>;
  }>;
}

export interface HeldPositiveIntrospection {
  readonly active: true;
  /** RFC 7662 exp in seconds, when present on the held AS response. */
  readonly exp?: number;
  readonly requestedAt: number;
}

export interface LifecycleIntrospectionProbe {
  /** Observe the positive result's original request timestamp and local cache lifetime. */
  cached?: (token: string) => Promise<{ readonly requestedAt: number; readonly lifetimeMs: number } | null>;
  /** Buffer the next computed positive result before delivery to the RS. The probe must bound its wait. */
  holdNextPositive?: () => Promise<{
    readonly computed: Promise<HeldPositiveIntrospection | null>;
    readonly release: () => Promise<void>;
  }>;
  /** Exercise the actual RS surface with PDPP-Version 0.1 and confirm selection before crediting access. */
  read: (
    token: string,
    surface: "records" | "signed-blob"
  ) => Promise<{
    readonly status: number;
    readonly request?: CapturedRequest;
    readonly authorized: boolean;
    /** Observe when the RS sent the request for the positive result used on this read, in rsClock elapsed time. */
    readonly introspectionRequestedAtElapsedMs?: number;
  }>;
}

/** Bounded controls for the disposable RS clock only. The AS and elapsed clock keep their time. */
export interface LifecycleRsClock {
  /**
   * How the clock is moved when it is moved inside the server process (for example "libfaketime preload"). A case that
   * uses this clock names it on its verdict as "movable clock (<control>)"; offered only on a throwaway instance.
   */
  readonly control?: string;
  /** Move the RS wall clock back by this offset. Preserve the offset on subsequent fixture advances. */
  rewindWallBy: (milliseconds: number) => Promise<void>;
  /** Observe the RS wall clock and an independent elapsed clock that advanceTo drives forward. */
  sample: () => Promise<{ readonly wallTimeMs: number; readonly elapsedMs: number } | null>;
  /**
   * Set the clock right again on a stopped product, where the move outlives the process. The case calls it after its last
   * observation and the runner's hand-back starts the product, so the next case does not run on the moved clock.
   */
  setRight?: () => Promise<void>;
}

export interface PersistedAuthorizationInput {
  readonly grantId: string;
  readonly grantShape: "object" | "other";
  readonly hasClientBinding: boolean;
  readonly version: string;
}

export interface PersistedReaderObservation {
  /**
   * Counters at reader entry and at authorized continuation in introspection or route handling. A deployment whose
   * reader keeps no such counters leaves this out: the case then judges the decisions alone, with the control grant
   * (which differs from the candidate only in the persisted input) as the attribution, and cannot show that the reader
   * itself was reached.
   */
  counts?: (
    grantId: string,
    surface: "introspection" | "records"
  ) => Promise<{
    readonly loads: number;
    readonly continuations: number;
  } | null>;
  /** Independently read from the input to the actual authorization-state reader. */
  readonly inputs: readonly PersistedAuthorizationInput[];
  readonly supportedVersions: readonly string[];
}

export interface LifecycleReadObservation {
  readonly evidence?: readonly Evidence[];
  /** True only when the response body established an authorization decision for this read. */
  readonly decodedDecision: boolean;
  readonly request?: CapturedRequest;
  readonly status: number;
}

export interface FrozenLifecycleReplica {
  readonly endpoint: string;
  readonly instanceId?: string;
  /** Route normal fixture requests to the captured replica. */
  takeOver?: () => Promise<void>;
}

/**
 * Short lifetimes the deployment under test was started with, in seconds. A case that crosses one of these waits in
 * real time. Each member is optional; a case that needs a missing one ends Not run naming it.
 */
export interface DeploymentLifetimes {
  /** Lifetime of an access token the authorization server issues. */
  readonly accessTokenSeconds?: number;
  /** Lifetime of a positive introspection result the resource server keeps. */
  readonly positiveCacheSeconds?: number;
  /** Retention of a sync checkpoint (cursor). */
  readonly checkpointRetentionSeconds?: number;
}

export interface LifecycleFixture {
  /** The short lifetimes the deployment was started with (see {@link DeploymentLifetimes}). */
  readonly lifetimes?: DeploymentLifetimes;
  /** The product's clock now, with every move `advanceTo` made. Offered by a fixture the run built. */
  readonly now?: () => number;
  /**
   * `acrossRestarts`: the case stops or kills the product after this instant. A move by the launcher's clock verb ends
   * with the process it was made in, so the instant is reached by a real wait.
   */
  advanceTo: (time: number, needs?: { readonly acrossRestarts?: boolean }) => Promise<void>;
  /** Exercise the normal OAuth/RAR authorization request with the exact supplied details. */
  authorizeDetails?: (
    details: readonly Readonly<Record<string, unknown>>[]
  ) => Promise<{ readonly status: number; readonly body: unknown; readonly request?: CapturedRequest }>;
  /**
   * Capture the main store while the grant is live, then restore it through a
   * declared operational path. The adapter must leave independent durability
   * evidence intact when testing a snapshot of the main store.
   */
  captureMain?: () => Promise<string>;
  close: () => Promise<void>;
  /** Drive the deployment's normal lifecycle-history compaction at the current fixture time. */
  compactLifecycleHistory?: () => Promise<void>;
  /**
   * Bindings this disposable deployment declares for suite control operations (src/controls/v1.ts), such as
   * `restart` with `restoreFrom: "backup"`. A lifecycle case passes them as `performControl`'s `declared` scope.
   */
  readonly controls?: ControlBindingV1;
  /** Arm one failure immediately after durable retention and before the normal revocation request completes. */
  crashAfterRetainingRevocation?: () => Promise<void>;
  /**
   * Arm a kill of the disposable service (SIGKILL, from outside its process) `afterMs` milliseconds after the next
   * revocation request reached it, whether or not it has answered by then; a cut answer reaches the caller as no
   * response. `restartAfterRevocationCrash` starts it again on the same durable state.
   */
  crashDuringRevocation?: (afterMs: number) => Promise<void>;
  /** The last timed revocation returned a response after the serving kill had started. */
  revocationAnsweredDuringKill?: () => boolean;
  disableToken?: (token: string) => Promise<void>;
  readonly erasureEvidence?: LifecycleErasureEvidence;
  exchangeRefresh?: (token: string) => Promise<{
    readonly request?: CapturedRequest;
    readonly status: number;
    readonly accessToken?: string;
    readonly refreshToken?: string;
    readonly tokenResponseBody?: unknown;
  }>;
  /**
   * Every exchange the fixture's exchange-bearing methods made, oldest first. Append only: a case reads
   * the entries added during one call to cite the exchange that call made, and the last entry is the
   * observation a scenario ended on.
   */
  exchanges?: () => readonly LifecycleExchange[];
  /**
   * Fail this child's next write before durable recording by default. In
   * "interrupt" mode, interrupt its real write before acknowledgement. The
   * write can take effect. Observe the boundary separately.
   */
  failNextChildWrite?: (grantId: string, mode?: "interrupt") => Promise<void>;
  /**
   * Make the product's record of the next owner action taken while its history is unavailable fail to write, for that one
   * request only. The fault is made from outside the product (the file the record is kept in), never by product code.
   */
  failNextPendingActionWrite?: () => Promise<void>;
  /**
   * True when, for the request after `failNextPendingActionWrite`, the operator's own tracer shows the product's write of
   * that record failing as made. False when it shows no such failure, and then the request decided nothing.
   */
  observePendingActionWriteFailure?: () => Promise<boolean>;
  /**
   * The device each file the AS keeps its authorization history in is on, read by the operator from outside the product
   * on the machine the deployment runs on (a file's own `st_dev`; for a file the product has not yet created, its
   * directory's, which is where the product creates it). Never read from the product's own words.
   */
  historyStorageDevices?: () => Promise<HistoryStorageDevices | null>;
  /**
   * Take the store the AS keeps its authorization history in out of its reach while it runs, without changing what the
   * store holds, and put it back. The AS then cannot compute an answer from ordered state (Core 1739).
   */
  interruptHistoryReads?: () => Promise<void>;
  repairHistoryReads?: () => Promise<void>;
  /** Cause the next terminal-event currency/durability evidence write to fail before it can be acknowledged. */
  failNextTerminalEvidenceWrite?: () => Promise<void>;
  /** The independent durable log and acknowledgement capture for this particular synthetic terminal event. */
  readTerminalOrder?: (expect: Pick<TerminalOrderAnchor, "grantDigest" | "eventAlias" | "operation">) =>
    Promise<TerminalOrderReceipt | undefined>;
  /** Freeze a disposable replica at its current history without changing the authoritative service. */
  freezeLifecycleReplica?: () => Promise<FrozenLifecycleReplica>;
  /** Bound the wait for an AS introspection request paused before it reads authoritative grant state. */
  holdIntrospectionDecision?: () => Promise<{
    /** Read the instance that handled this specific request from the AS decision trace after release. */
    readonly decidedBy: () => Promise<string | null>;
    readonly started: Promise<boolean>;
    readonly release: () => Promise<void>;
  }>;
  /** Where to send a request for `url` so a held request is reachable: the address on the suite's holding proxy, once one is armed. */
  routeRequest?: (url: string) => string;
  /** Pause the next real lifecycle request after arrival and before its authority decision. */
  holdLifecycleRequest?: (operation: "query" | "write") => Promise<{
    readonly started: Promise<boolean>;
    readonly release: () => Promise<void>;
  }>;
  introspect?: (accessToken: string) => Promise<unknown>;
  readonly introspectionProbe?: LifecycleIntrospectionProbe;
  issue: (grant: {
    readonly client?: string;
    readonly clientAuthentication?: "public" | "confidential";
    readonly accessMode?: "continuous" | "single_use";
    readonly expiresAt?: number;
    readonly fields?: readonly string[];
    readonly ownerId?: string;
    readonly retentionDays?: number;
    readonly tokenExpiresAt?: number;
    readonly refresh?: boolean;
  }) => Promise<LifecycleGrantFixture | null>;
  /** Issue through the disposable old writer, using its linked or legacy unlinked storage contract. */
  issueLegacyFamily?: (linkage: "linked" | "unlinked") => Promise<LifecycleGrantFixture | null>;
  issuePackage?: () => Promise<LifecyclePackageFixture | null>;
  /**
   * The AS's own reply to a request for a package (one authorization naming several grant details), as received:
   * the URL asked, the status and the decoded body. The reply of an AS with no packages is a refusal; one that
   * issues packages answers with a grant, so the reply is the product's own measure of whether packages exist.
   */
  packageRequestReply?: () => Promise<{ readonly url: string; readonly status: number; readonly body: unknown } | null>;
  /** Remove the actual terminal-event history through a declared detected failure path. */
  loseHistory?: () => Promise<void>;
  /** RFC 8414 metadata of the isolated, consenting fixture's authorization server. */
  readonly metadataUrl: string;
  readonly metadataIssuer?: string;
  readonly narrowingFixture?: { readonly wider: readonly string[]; readonly narrower: readonly string[] };
  /**
   * Read the actual write interruption independently of arming it. The earlier
   * grant's result must have been recorded in the same owner action before
   * this write was interrupted. A product that keeps the endings of one action together (one transaction) has kept
   * no earlier result: `precedingGrantId` is then null. Return null if the boundary was not observed.
   */
  observeChildWriteInterruption?: () => Promise<{
    readonly grantId: string;
    readonly precedingGrantId: string | null;
    readonly instanceId: string;
  } | null>;
  /** Open disposable records with the current reader, without any applicable migration for the invalid example. */
  openPersistedAuthorization?: (
    control: string,
    candidate: string,
    example: "unknown-version" | "unsupported-shape" | "missing-binding"
  ) => Promise<PersistedReaderObservation | null>;
  /** A complete ordinary selection bound to this synthetic owner's permitted source. */
  readonly ordinaryDetail?: Readonly<Record<string, unknown>>;
  ownerEnd: (
    grants: readonly string[],
    dispositions: Readonly<Record<string, LifecycleDisposition>>
  ) => Promise<{ readonly acknowledged: boolean; readonly status: number }>;
  ownerErase: (
    grantId: string,
    timing: "now" | "at-end"
  ) => Promise<{
    readonly acknowledged: boolean;
    /** Original instruction identity and acceptance observed in the owner's operation, if exposed. */
    readonly instruction?: { readonly id: string; readonly acceptedAt: number };
    /**
     * The product's own reply to the erasure request, raw: HTTP status, the Retry-After header as served (null when
     * absent) and the parsed body. `acknowledged` is the adapter's reading of it; a verdict that needs to know why a
     * request was not acknowledged reads this, so a refusal by the evidence write cannot be confused with any other
     * non-200 answer.
     */
    readonly reply?: { readonly status: number; readonly retryAfter: string | null; readonly body: unknown };
  }>;
  /** Exercise the ordinary owner flow to revoke the old grant and approve the narrower one. */
  ownerNarrow?: (
    grantId: string,
    fields: readonly string[],
    disposition: LifecycleDisposition
  ) => Promise<LifecycleGrantFixture | null>;
  ownerReview?: (
    action: "disconnect" | "decommission" | "narrow" | "security" | "erasure" | "ending",
    grantIds: readonly string[]
  ) => Promise<LifecycleOwnerView>;
  readonly processingProfile?: (pin: ProcessingProfilePin) => Promise<ProcessingProfileProbe | null>;
  /** Read through the deployment's normal RS endpoint. Pin 0.1 and require its confirmation on a success. */
  read?: (accessToken: string, clientId?: string) => Promise<number>;
  /** Confirm Core 0.1 on a success and include the enforced grant/client identity and IDs actually disclosed. */
  readAsRecipient?: (
    accessToken: string,
    clientId: string
  ) => Promise<{
    readonly request?: CapturedRequest;
    readonly status: number;
    readonly evidence?: readonly Evidence[];
    readonly grantId?: string;
    readonly clientId?: string;
    readonly recordIds?: readonly string[];
  }>;
  /** The normal read's status and whether its decoded response established an authorization decision. */
  readObservation?: (accessToken: string) => Promise<LifecycleReadObservation>;
  /** Use the normal package behavior. Confirm Core 0.1 on any successful Core RS read. */
  readPackageChild?: (accessToken: string, grantId: string) => Promise<number>;
  /** Exercise the normal recovery authorization request and owner review. Return the raw token JSON for local assertions only. */
  recover?: (
    clientId: string,
    grants: readonly string[],
    options?: { readonly mixed: boolean }
  ) => Promise<{ readonly status: number; readonly body: unknown; readonly request?: CapturedRequest }>;
  readonly recoveryProbe?: LifecycleRecoveryProbe;
  /** Exact redirect URI registered for the ordinary authorization control, including its query. */
  readonly registeredRedirectUri?: string;
  restartAfterRevocationCrash?: () => Promise<void>;
  /**
   * Kill the disposable service the way a crash does (no chance to finish a write or flush), then start it again on the
   * same durable state. A case calls it right after an answer, so what the answer disclosed must already be stored.
   */
  restartAfterCrash?: () => Promise<void>;
  /** Stop the disposable service, discard volatile state, and reopen the latest durable history. */
  restartFromDurableHistory?: () => Promise<void>;
  /** Re-establish ordered history through the declared recovery mechanism. */
  restoreAuthoritativeHistory?: () => Promise<void>;
  restoreMain?: (snapshot: string) => Promise<void>;
  /**
   * The operator's whole-directory copy and restore of the throwaway deployment: database, anchor and every other
   * persisted file together (see {@link WholeStoreBackup}). A path the deployment does not declare detected.
   */
  readonly wholeStore?: WholeStoreBackup;
  /** The restore paths the deployment declares its mechanism detects (Core 1814); the same list as the deployment's. */
  readonly detectedRestorePaths?: readonly RestorePath[];
  /** A reader's verdicts on the product's published prose, the same readings the deployment carries. */
  readonly proseReadings?: ProseReadings;
  /**
   * The owner's read of the history route (GET /owner/lifecycle/history) as it answers now, with its request. A restore
   * case reads it beside a fail-closed 503 so the refusal is tied to the restore and not to an ordinary outage.
   */
  readRestoreHistory?: () => Promise<CapturedExchange>;
  /**
   * The owner's declared recovery of a history the server found not current (the product's re-establish route), as the
   * server answered it. Offered only on a disposable server: the product writes data and ends the grants that were
   * active, which is its own behaviour under observation, never a step on the measured server.
   */
  reestablishHistory?: () => Promise<CapturedExchange>;
  /**
   * The owner's ordinary request for a new grant, carried as far as the server takes it, answered as the server
   * answered it at the step it ended on. It issues what the server issues; nothing is forged.
   */
  issueAttempt?: () => Promise<CapturedExchange>;
  /**
   * The health route of the server this fixture runs (GET, no credential). The suite reads the build that server reports
   * there and compares it to the deployment's `declaredBuild`.
   */
  readonly healthUrl?: string; // Product health endpoint.
  readonly healthBuildHeader?: string;
  /** Independently configured ordinary RFC 7009 URL in this disposable namespace. */
  readonly revocationUrl?: string;
  /** Use the ordinary revocation endpoint. null means the process or transport was interrupted before a response. */
  revokeToken?: (
    token: string,
    hint: "access_token" | "refresh_token",
    options?: RevocationOptions
  ) => Promise<number | null>;
  readonly rsClock?: LifecycleRsClock;
  /**
   * The wall clock the machine shows the product, set from outside the product, as an operator or a faulty time source
   * would set it, and still set when the product starts again: the machine's own clock, or the launcher's
   * `wall-clock-offset` fault, which shifts what the server process reads (`control` then names it on the verdict).
   * Same shape as rsClock; `elapsedMs` is a monotonic clock the step does not move. Offered only on a throwaway instance.
   */
  readonly systemClock?: LifecycleRsClock;
  securityRevoke?: (grantId: string, reason: string) => Promise<void>;
  /** Independently observe the serving process generation or open store session. */
  servingInstance?: () => Promise<string | null>;
  /** Prepare an approved unredeemed exchange or a pending token delivery for the supplied grant. */
  stageIssuance?: (path: IssuancePath, grant: LifecycleGrantFixture) => Promise<IssuanceAttempt | null>;
  /** Approve a fresh single-use authorization without exchanging its code. */
  stageSingleUseCode?: () => Promise<IssuanceAttempt | null>;
  /**
   * The owner's ordinary approval of a fresh authorization, stopping before the code is exchanged: the grant the approval
   * created and the exchange that would redeem its code. The grant is live from approval, so the owner can end it before
   * the exchange. The attempt refuses (it is not made) once the code's own lifetime has run out.
   */
  stageAuthorizationCode?: () => Promise<{ readonly grantId: string; readonly attempt: IssuanceAttempt } | null>;
  /** Reopen the old writer's actual records with the current reader. Observations describe the input to that reader. */
  upgradeFamilies?: () => Promise<{
    readonly writerVersion: string;
    readonly readerVersion: string;
    readonly families: readonly { readonly grantId: string; readonly persistedBearerLink: boolean }[];
  } | null>;
  /**
   * Sanitized records the operator already holds: ordinary valid lifecycle
   * requests, AS decisions, credential configuration, revocation records and
   * earlier refusal audit entries. Reading them sends nothing. Digests only.
   */
  wireTrace?: () => Promise<LifecycleWireTrace | null>;
}

export interface LifecycleDeployment extends DeploymentObservation {
  readonly capabilities?: Readonly<
    Partial<
      Record<
        "packages"
        | "device-code"
        | "token-redelivery"
        | "introspection-cache"
        | "signed-blobs"
        | "lifecycle-replica"
        | "lifecycle-compaction"
        | "advance-erasure"
        | "lifecycle-query-limit",
        {
          readonly supported: boolean;
          readonly source: string;
        }
      >
    >
  >;
  /**
   * The restore paths this AS declares its mechanism detects (Core 1814), named as the `restart` control's
   * `restoreFrom`. A restore case judges a path listed here and ends Not applicable on a path left out; with no list
   * declared the case ends Not run naming this input. Never read from the durability statement's prose.
   */
  readonly detectedRestorePaths?: readonly RestorePath[];
  /**
   * The product's own statement that it keeps one store and runs no replica of it. With an empty list of detected paths,
   * no rule about a replica or about history the AS knows it lacks can bind it. Never inferred from the empty list.
   */
  readonly singleStoreNoReplica?: { readonly source: string };
  /** Present when the run moves the product's own clock forward (the launcher's clock verb): the control a case names on its verdict. */
  readonly movableClock?: { readonly control: string };
  /**
   * A reader's verdicts on prose the product published, keyed by reading name (`recovery-review-statement`,
   * `durability-statement`, `pending-history-statement`). Each names its reader and the sha256 of the prose it read.
   */
  readonly proseReadings?: ProseReadings;
  /**
   * Declare the probe labels for the whole run. The suite asks once and passes nothing, so the product never learns
   * which case is running. A function that still declares a case-id parameter receives none.
   */
  observationFor?: ObservationFor;
  /**
   * The build the run declares it measured for this server (its subject pin: commit and dirty flag), computed by the run
   * from the tree it booted, not from the server. A pass that must describe the product compares it to the build the
   * answering server reports (`LifecycleFixture.healthUrl`).
   */
  readonly declaredBuild?: DeclaredBuild;
  /**
   * Open a disposable fixture. `lifetimes` asks the deployment to start its own server with those short lifetimes (see
   * {@link DeploymentLifetimes}); a case asks for it only when the product runs on its real clock and the case waits a
   * lifetime out.
   */
  open: (time: number, lifetimes?: DeploymentLifetimes) => Promise<LifecycleFixture | null>;
}
