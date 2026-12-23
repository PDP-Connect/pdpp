// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A client that stores no record payload is a pass-through: it receives records from the resource server
// and hands them to its application in the same request. Its held-data duties (assess before use, query
// after a refusal, relay an erasure report, stop at once on delete) are still observable. The suite
// plays the application, so what the client served is a page through its application route, and what
// it asked of the authorization server is a request in the suite peer's log.

import type { ClientActionResult } from "./client-adapter.ts";
import type { HeldDataCapabilities } from "./held-data-deployment.ts";

/** What an application tells a pass-through client about one erasure instruction. */
export interface PassThroughErasureReport {
  readonly recoveryToken?: string;
  readonly report: "received" | "completed" | "retained";
  readonly reportedAt?: string;
  readonly retainedUntil?: string;
  readonly retentionBasis?: string;
  readonly retentionScope?: string;
}

/** What the client itself records about the erasure instruction it learned of for one grant, as epoch milliseconds. */
export interface PassThroughErasureRecord {
  /** When the application reported its deletion complete, as the client recorded it. */
  readonly completedAt?: number;
  /** When the client must have deleted: the first receipt plus the deletion bound. */
  readonly deleteBy?: number;
  /** The exception the application reported, as the client recorded it: scope, basis and the end of the obligation. */
  readonly exception?: {
    readonly basis?: string;
    readonly retainedUntil?: string;
    readonly scope?: string;
  };
  /** The first time the client received the instruction from the authorization server. */
  readonly firstReceivedAt?: number;
  readonly instructionId?: string;
  /** When the client first told the authorization server it had the instruction. */
  readonly receiptSentAt?: number;
  /** When the client must have stopped using the data. */
  readonly stopUseBy?: number;
}

/** One grant the client reads through, with the routes its application uses for that grant. */
export interface PassThroughGrant {
  /** End the grant at the client with the owner's explicit choice, through the application route. */
  readonly disconnect?: (disposition: "keep" | "delete") => Promise<ClientActionResult>;
  /**
   * Ask the client where the grant's erasure instruction stands. The client asks the authorization server first,
   * so this is also how an instruction the server holds reaches it. Absent when the client shows no such record.
   */
  readonly erasureRecord?: () => Promise<PassThroughErasureRecord | undefined>;
  /** The grant's identifier at the suite's authorization server peer. */
  readonly grantId: string;
  /** Read the instruction made by the owner's local delete without asking the AS. */
  readonly localErasureRecord?: () => Promise<PassThroughErasureRecord | undefined>;
  /** One application read of a stream through this grant. A served page is the client's use of data. */
  readonly readPage: (stream: string, cursor?: string) => Promise<ClientActionResult>;
  /** Hand the client an erasure report to convey to the authorization server. */
  readonly reportErasure?: (report: PassThroughErasureReport) => Promise<ClientActionResult>;
  /**
   * Ask the client where the grant stands now: it asks the authorization server first. `undefined` is a client
   * that could not say, such as one whose query went unanswered. Separate grants' calls must
   * use their original application request and may be outstanding simultaneously. The hook
   * reports the state from that call's result, with no extra query or shared latest-result readback.
   */
  readonly standing?: () => Promise<"active" | "ended" | undefined>;
}

/** Ordinary reads and independent issuance observed across a narrower approval. */
export interface PassThroughReapproval {
  readonly beforeGrantId?: string | undefined;
  readonly beforeRead?: ClientActionResult | undefined;
  readonly beforeRecordId: string;
  readonly keptStream: string;
  readonly removedAfter?: ClientActionResult | undefined;
  readonly removedStream: string;
  readonly replacementFields?: readonly string[] | undefined;
  readonly replacementGrantId?: string | undefined;
  readonly replacementRead?: ClientActionResult | undefined;
  readonly replacementRecordId: string;
}

/** A client's declaration that it holds no record payload, and how the suite plays its application. */
export interface HeldDataPassThrough {
  /** The target this declaration belongs to, as a report label. */
  readonly adapterId: string;
  /** Sourced claims about optional capabilities; no entry means unverified. */
  readonly capabilities?: HeldDataCapabilities;
  /** Take a fresh grant through the product's owner approval flow when available. */
  readonly approveGrant?: () => Promise<PassThroughGrant>;
  /** The grant the client holds at the start, issued by the suite's authorization server peer. */
  readonly grant: () => Promise<PassThroughGrant>;
  /**
   * Another grant at the same peer, independent of the first. `retentionMaxDuration` is the stored
   * `retention.max_duration` of the grant as the authorization server delivered it, valid or not.
   * Absent when the client cannot take one.
   */
  readonly openGrant?: (options?: { readonly retentionMaxDuration?: unknown }) => Promise<PassThroughGrant>;
  readonly reapproveNarrower?: () => Promise<PassThroughReapproval>;
  /** Why this client holds no record payload, as a sourced statement. */
  readonly source: string;
  /** The stream an application reads. */
  readonly stream: string;
}

/** Whether a read result is a page the client served to its application. */
export const servedPage = (result: ClientActionResult): boolean => result.ok && result.status === 200;
