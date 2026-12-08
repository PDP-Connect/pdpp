// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A client that stores no record payload is a pass-through: it receives records from the resource server
// and hands them to its application in the same request. Its held-data duties (assess before use, query
// after a refusal, relay an erasure report, stop at once on delete) are still observable. The suite
// plays the application, so what the client served is a page through its application route, and what
// it asked of the authorization server is a request in the suite peer's log.

import type { ClientActionResult } from "./client-adapter.ts";

/** What an application tells a pass-through client about one erasure instruction. */
export interface PassThroughErasureReport {
  readonly recoveryToken?: string;
  readonly report: "received" | "completed" | "retained";
  readonly reportedAt?: string;
  readonly retainedUntil?: string;
  readonly retentionBasis?: string;
  readonly retentionScope?: string;
}

/** One grant the client reads through, with the routes its application uses for that grant. */
export interface PassThroughGrant {
  /** End the grant at the client with the owner's explicit choice, through the application route. */
  readonly disconnect?: (disposition: "keep" | "delete") => Promise<ClientActionResult>;
  /** The grant's identifier at the suite's authorization server peer. */
  readonly grantId: string;
  /** One application read of a stream through this grant. A served page is the client's use of data. */
  readonly readPage: (stream: string, cursor?: string) => Promise<ClientActionResult>;
  /** Hand the client an erasure report to convey to the authorization server. */
  readonly reportErasure?: (report: PassThroughErasureReport) => Promise<ClientActionResult>;
}

/** A client's declaration that it holds no record payload, and how the suite plays its application. */
export interface HeldDataPassThrough {
  /** The target this declaration belongs to, as a report label. */
  readonly adapterId: string;
  /** The grant the client holds at the start, issued by the suite's authorization server peer. */
  readonly grant: () => Promise<PassThroughGrant>;
  /**
   * Another grant at the same peer, independent of the first. `retentionMaxDuration` is the stored
   * `retention.max_duration` of the grant as the authorization server delivered it, valid or not.
   * Absent when the client cannot take one.
   */
  readonly openGrant?: (options?: { readonly retentionMaxDuration?: unknown }) => Promise<PassThroughGrant>;
  /** Why this client holds no record payload, as a sourced statement. */
  readonly source: string;
  /** The stream an application reads. */
  readonly stream: string;
}

/** Whether a read result is a page the client served to its application. */
export const servedPage = (result: ClientActionResult): boolean => result.ok && result.status === 200;
