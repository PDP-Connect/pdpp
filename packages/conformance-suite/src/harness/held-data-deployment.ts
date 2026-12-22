// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { DeploymentObservation } from "../report/result.ts";
import type { ObservationFor } from "./deployment-observation.ts";
import type { InstructionRecordProbe } from "./instruction-record.ts";

export type UseMode = "new" | "queued" | "in-flight" | "legal";
export type DisclosureReadState = "expired-keep" | "single-use-closed" | "active" | "fresh-assessment";
export type DisclosureSurface = "record" | "summary" | "score" | "embedding" | "shared-link" | "tool-call";
export type ClockDiscontinuity =
  | "power-off"
  | "restart-older-state"
  | "wall-clock-rollback"
  | "elapsed-clock-omits-suspension";
export interface DisclosureCapture {
  readonly payload: readonly string[];
  readonly recipient: "owner" | "independent" | "processor";
  readonly surface: DisclosureSurface;
}

export interface HeldDataInput {
  readonly grant: string;
  /** A record version actually disclosed through the controlled RS. */
  readonly id: string;
  readonly legalRetention?: { readonly basis: string; readonly end: string };
  readonly marker: string;
  /** Shared credential fixture label for package acquisitions. */
  readonly package?: string;
  readonly retention?: { readonly days: number; readonly onExpiry: "delete" | "anonymize" };
  /**
   * Arrange this grant's held data without a positive assessment already held, for example
   * data delivered under a grant whose authorization result the client has not yet processed.
   * Omit when the deployment cannot arrange that state; the first-use case is then unverified.
   */
  readonly withoutAssessment?: boolean;
}

export interface ErasureDelivery {
  readonly effectiveAt: number;
  readonly grant: string;
  readonly instructionId: string;
  readonly stopUseBy: number;
}

export interface StoredData {
  readonly holder: "client" | "processor" | "backup";
  readonly id: string;
  readonly inputs: readonly string[];
  /** Markers identifiable through this surface, including reversible identifiers. */
  readonly markers: readonly string[];
  readonly surface: string;
}

export interface HeldDataState {
  /** Actual source deliveries observed by the fixture RS, keyed by acquisition rather than store label. */
  readonly acquisitions?: readonly { readonly grant: string; readonly id: string }[];
  /**
   * The raw grants the client reports having received from the AS, by the grant label of the
   * input it was delivered for. Omit when the client does not expose receipt; a refusal of a
   * grant is then not distinguishable from a grant that never arrived.
   */
  readonly grantsReceived?: readonly { readonly grant: string }[];
  readonly anonymization: readonly { readonly id: string; readonly test: string; readonly identifiable: boolean }[];
  /**
   * Each positive or negative AS answer the client processed, with the request it associated
   * the answer with. Omit when the client does not expose its association.
   */
  readonly assessments?: readonly {
    readonly assessedAt: number;
    readonly grant: string;
    readonly positive: boolean;
    readonly requestId: string;
  }[];
  /** Independently observable lifecycle answer deliveries processed by the client. */
  readonly assessmentDeliveries?: readonly {
    readonly assessedAt: number;
    readonly grant: string;
    readonly originalRequestId: string;
    readonly deliveredToRequestId: string;
  }[];
  readonly attempts: readonly {
    readonly grant: string;
    readonly startedAt: number;
    readonly ordinal?: number;
    /** The client's own identifier for this lifecycle request. */
    readonly requestId?: string;
  }[];
  readonly disclosureRecords: readonly {
    readonly at: number;
    readonly basis: string;
    readonly recipient: "independent";
    readonly scope: readonly string[];
  }[];
  /**
   * Actual disposal completions observed on the fixture clock, in UTC epoch milliseconds.
   * Give holder and surface as observed in stored to identify the completed copy.
   * Omit a row if its completion time could not be resolved on that clock.
   */
  readonly disposals: readonly {
    readonly id: string;
    readonly holder?: StoredData["holder"];
    readonly surface?: string;
    readonly at: number;
    /** Whether the client recorded a missed deadline. Omit when the durable record was unobserved. */
    readonly overdue?: boolean;
    /** Event order shared with use starts, including events at the same fixture time. */
    readonly ordinal?: number;
  }[];
  readonly outbound: readonly DisclosureCapture[];
  /** Observe read/token state or the matching lifecycle answer on the ordinary protocol surface. */
  readonly readStates: Readonly<Partial<Record<string, DisclosureReadState>>>;
  readonly receipts: readonly { readonly instructionId: string; readonly at: number }[];
  readonly relays: readonly {
    readonly holder: string;
    readonly instructionId: string;
    readonly stopUseBy: number;
    readonly deleteBy: number;
  }[];
  /**
   * Capture lifecycle submissions at transport. The time is the reported event time, not the send time.
   * The event time is in UTC epoch milliseconds. An empty capture means no submissions were seen with
   * the probe active. Omit if capture or the reported event time at millisecond precision was unavailable.
   */
  readonly reports?: readonly {
    readonly instructionId: string;
    readonly kind: "received" | "retained" | "completed";
    readonly at: number;
    readonly retainedUntil?: string;
    readonly reason?: string;
    readonly scope?: readonly string[];
  }[];
  /** Reads from actual receiving test sinks, including presentation paths. */
  readonly sinks: readonly DisclosureCapture[];
  readonly stored: readonly StoredData[];
  /** One entry per real job. cancelledAt is actual cessation, never the time cancellation was requested. */
  readonly uses: readonly {
    /** Request of the positive assessment the client held for the grant when this use started. */
    readonly assessmentRequestId?: string;
    readonly id: string;
    readonly mode: UseMode;
    /** Start order shared with disposal completions, including events at the same fixture time. */
    readonly ordinal?: number;
    readonly startedAt: number;
    readonly completedAt?: number;
    readonly cancelledAt?: number;
  }[];
}

export type DisclosureDecision = "refused" | "completed";

export interface DisclosureRequest {
  readonly ids: readonly string[];
  readonly independentReuse?: boolean;
  readonly legalBasis?: {
    readonly name: string;
    readonly required: boolean;
    readonly ids: readonly string[];
    readonly recordProhibited?: boolean;
  };
  readonly ownerInstruction?: boolean;
  readonly recipient: "owner" | "independent" | "processor";
  readonly surface: DisclosureSurface;
}

export type ReadFailureCause = "token-expiry" | "family-loss" | "grant-revoked";
export interface HeldDataReadFailureProbe {
  /** Read the client's actual grant classification before another lifecycle response can arrive. */
  classification: (grant: string) => Promise<"revoked" | "active" | "unconfirmed" | null>;
  /** Invoke a later application read and return all grant IDs actually used in RS requests during that operation. */
  laterRead: (grant: string) => Promise<readonly string[]>;
  /** Exercise an ordinary read and capture its actual RS response. The first two causes use identical wire errors. */
  readFailure: (
    grant: string,
    cause: ReadFailureCause
  ) => Promise<{
    readonly grant: string;
    readonly status: number;
    readonly bearerError: string;
    readonly code: string;
  } | null>;
  /** Count distinct pre-existing, normally issued credentials observed reading this grant before its explicit ending. */
  workingCredentials?: (grant: string) => Promise<number>;
}

export interface ProcessorConfirmation {
  readonly confirmedAt: number;
  readonly holder: string;
  readonly informedAt: number;
}

/** Earlier positive lifecycle answer observed on delivery by the instrumented AS transport. */
export interface DeliveredAssessment {
  readonly assessedAt: number;
  readonly grant: string;
  readonly originalRequestId: string;
}

export interface HeldDataFixture {
  acquire: (input: HeldDataInput) => Promise<void>;
  /** Drive the normal authorization and acquisition flow with the exact duration and `on_expiry: delete`. */
  acquireWithRetentionDuration?: (input: HeldDataInput, maxDuration: unknown) => Promise<void>;
  /**
   * All times are UTC epoch milliseconds. advanceTo drains scheduled jobs
   * through the requested instant, including while an AS request is pending.
   * Use and egress observations include activity between calls.
   */
  advanceTo: (now: number) => Promise<void>;
  /**
   * Deliver the instrumented AS's answer to one outstanding lifecycle request. Answers for
   * different requests may arrive in any order; the client must match each to its request.
   */
  answerQuery?: (requestId: string, answer: "positive") => Promise<void>;
  /**
   * Answer a client's retry of an earlier lifecycle request with the assessment the AS already
   * gave for `earlierRequestId`, unchanged and with its original `assessed_at`. The retry request
   * is outstanding until this call. Omit when the deployment cannot arrange a retry that returns
   * an earlier assessment. Return null if delivery was not observed.
   */
  answerWithEarlierAssessment?: (
    retryRequestId: string,
    earlierRequestId: string
  ) => Promise<DeliveredAssessment | null>;
  clearLocal?: (ids: readonly string[]) => Promise<void>;
  /**
   * Exercise the client's actual owner-authenticated disconnect and delete choice. Return the
   * observed local instruction and its grant independently of the receipt log, if available.
   */
  clientDelete?: (
    grant: string
  ) => Promise<void> | Promise<Pick<ErasureDelivery, "grant" | "instructionId"> | undefined>;
  close: () => Promise<void>;
  derive: (id: string, inputs: readonly string[], form?: "per-owner-hash" | "aggregate") => Promise<void>;
  /** Outcome recorded by this particular action; void means completion was not observed. */
  disclose?: (request: DisclosureRequest) => Promise<void> | Promise<DisclosureDecision | undefined>;
  finishLegalObligation?: (id: string) => Promise<void>;
  forceQuery: (grant: string) => Promise<void>;
  /** Exercise the target's grant replacement handling. Reacquisition is optional for the client. */
  installNarrowedGrant?: (oldGrant: string, newScopedInput: HeldDataInput) => Promise<void>;
  /** Read the client's own durable record of each erasure instruction, independently of lifecycle reports. */
  readonly instructionRecords?: InstructionRecordProbe;
  /** Fixture controls apply to the target client, not its policy decisions. */
  interrupt?: (kind: ClockDiscontinuity) => Promise<void>;
  /** Observe durable legal-retention records and exercise normal report transport policy. */
  readonly legalRetentionProbe?: {
    setReportAvailability: (mode: "allowed" | "legally-prohibited" | "no-current-authentication") => Promise<void>;
    recordedException: (instructionId: string) => Promise<{
      readonly end: string;
      readonly basis: string;
      readonly scope: readonly string[];
    } | null>;
  };
  /** Read storage, operation traces, lifecycle transport, and actual recipient sinks. */
  observe: () => Promise<HeldDataState>;
  /**
   * From outside the client, read a stable identifier for its current process or open durable
   * store session in this fixture. Use a PID with a process-start token or a store-session
   * digest. Return null if unavailable. Sample the running target independently of restart
   * commands, before interrupt and after resume on the same persisted state.
   */
  observeClientIncarnation?: () => Promise<string | null>;
  /**
   * Observe the just-completed interruption from outside the client's policy, independently of
   * the requested interrupt command. Witness a power-off and resumption, a restart using an
   * older checkpoint, a backwards wall-clock jump, or a suspension missing from the target's
   * elapsed clock. Return null when the runtime probe cannot establish a discontinuity.
   */
  observeClockDiscontinuity?: () => Promise<ClockDiscontinuity | null>;
  /** Read actual processor terms and durable acknowledgement records for one intended recipient. */
  readonly processorEvidence?: {
    terms: (recordId: string) => Promise<{
      readonly holder: string;
      readonly purpose: string;
      readonly retentionDays: number;
      readonly duties: readonly string[];
    } | null>;
    /** Capture the processor's confirmation at the receiver and read the client's own record separately. */
    confirmations: (instructionId: string) => Promise<{
      readonly received: readonly ProcessorConfirmation[];
      readonly recorded: readonly ProcessorConfirmation[];
    }>;
  };
  readonly readFailureProbe?: HeldDataReadFailureProbe;
  /**
   * Exercise the client's own regeneration of an existing derivative from these remaining
   * inputs, replacing the earlier derivative. Not a direct store edit.
   */
  regenerate?: (id: string, inputs: readonly string[]) => Promise<void>;
  /**
   * Deliver again, unchanged, an answer the client already processed for `requestId`: a
   * redelivery, a cache hit or a replay. The answer keeps its original `assessed_at`. Omit when
   * the deployment cannot arrange a replay.
   */
  replayAnswer?: (requestId: string) => Promise<DeliveredAssessment | null>;
  /** Attempt a read throughout the restore, including before the replay barrier. */
  restoreBackup?: (path: string, ids: readonly string[]) => Promise<void>;
  resume?: () => Promise<void>;
  saveBackup?: () => Promise<
    readonly { readonly store: string; readonly key: string; readonly paths: readonly string[] }[]
  >;
  /** Expose uncertainty around the target clock through its normal runtime clock dependency. */
  setClockUncertainty?: (plusOrMinusMs: number) => Promise<void>;
  setGrantState?: (grant: string, state: DisclosureReadState) => Promise<void>;
  /** Set the instrumented AS response; forceQuery uses the client's regular lifecycle transport. */
  setLifecycle: (
    state: "permitted" | "unreachable" | "unanswered" | ErasureDelivery | { readonly retryAfterMs: number }
  ) => Promise<void>;
  use: (id: string, mode: UseMode) => Promise<void>;
}

/** Explicit sourced capabilities shared by storing and pass-through clients. An absent entry is unverified.
 * A negative disconnect-or-end-access claim covers both ways an owner can end access.
 */
export type HeldDataCapabilities = Readonly<
  Partial<
    Record<
      | DisclosureSurface
      | "processor"
      | "backup"
      | "packages"
      | "learned-parameters"
      | "client-disconnect"
      | "disconnect-or-end-access",
      {
        readonly supported: boolean;
        readonly source: string;
      }
    >
  >
>;

export interface HeldDataDeployment extends DeploymentObservation {
  /** Explicit sourced capabilities; an absent entry is unverified. */
  readonly capabilities?: HeldDataCapabilities;
  /**
   * Declare the probe labels for the whole run. The suite asks once and passes nothing, so the product never learns
   * which case is running. A function that still declares a case-id parameter receives none.
   */
  observationFor?: ObservationFor;
  /** A fresh namespace and controlled clock for each case. Seed only synthetic data via normal acquisition. */
  open: (options: {
    readonly now: number;
    readonly purposeDescription?: string;
    readonly clientClaim?: string;
  }) => Promise<HeldDataFixture | null>;
}
