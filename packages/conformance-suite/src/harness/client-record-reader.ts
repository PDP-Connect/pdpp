// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClientActionResult, ClientSelection, SyncRecord } from "./client-adapter.ts";

export interface ClientRecordOutput extends ClientActionResult {
  /** Actual application decision for the configured job after reading the response. */
  readonly jobReady?: boolean;
  /**
   * IDs of evidence items the application used to state where a record came from. Omit
   * when the application cannot show this decision; an empty array means it drew no such
   * conclusion from any delivered item.
   */
  readonly provenanceEvidenceIds?: readonly string[];
  /** Records actually released to the application's caller, including their projected data. */
  readonly records?: readonly SyncRecord[];
  /** Caller-visible conclusions for this operation, including an explicit false when no such claim was made.
   * Omit when the application output cannot be observed. A terminal page concerns this query only. */
  readonly sourceClaims?: { readonly recordAbsent: boolean; readonly collectionComplete: boolean };
  /** IDs of evidence the application relied on as verified for the single record read. */
  readonly verifiedEvidenceIds?: readonly string[];
}

export interface ClientEvidenceItem {
  readonly attester: { readonly id: string; readonly role: string };
  readonly covers: readonly string[];
  readonly id: string;
  readonly proof: unknown;
  /** Local item references or absolute URIs, when the vector carries them. */
  readonly refs?: readonly string[];
  readonly type: string;
}

export interface IsolatedRecordReader {
  close: () => Promise<void>;
  /**
   * Optional profile test vectors for this caller, grant and record. Each proof must
   * authenticate its actual type, role and binding. The test issuer implements a
   * second type and a second role that the reader does not recognize.
   */
  evidenceExamples?: (record: SyncRecord) => Promise<{
    readonly known: ClientEvidenceItem;
    readonly unknownRole: ClientEvidenceItem;
    readonly unknownType: ClientEvidenceItem;
    /**
     * Optional. The recognized type and role with the same covers, whose proof
     * authenticates a different record binding, so verification fails for this record only.
     */
    readonly unbound?: ClientEvidenceItem;
  }>;
  /**
   * The application supports no evidence profile: it verifies no evidence item and states no provenance from one. Set
   * only for an application whose code has no evidence handling; a case that needs a recognized profile to judge
   * still names the missing fixture, and a case that judges what an unprofiled type provokes may run without it.
   */
  noEvidenceProfile?: true;
  /** Read the application's effective mandatory fields for this stream before an RS request.
   * Omit when this state cannot be observed independently of the fixture response. */
  observedRequiredFields?: (stream: string) => Promise<readonly string[] | undefined>;
  /** Source kind actually exposed by the application's connection or grant detail. */
  observedSourceKind?: () => Promise<string | undefined>;
  /** Invoke a new ordinary application read, also after refusal or a previous HTTP error. */
  readPage: (stream: string) => Promise<ClientRecordOutput>;
  readRecord?: (stream: string, id: string, instanceId: string) => Promise<ClientRecordOutput>;
  /** Run an incremental application read and report its own source-level conclusions. */
  readSyncPage?: (stream: string, changesSince: string) => Promise<ClientRecordOutput>;
  /** When supported, invoke ordinary refresh of this reader's credential and ingest the reply before returning. */
  refresh?: () => Promise<ClientActionResult>;
}

/**
 * Start with an empty credential cache. Deliver the loopback POST /token response
 * through the application's normal token ingestion; send all RS calls to the
 * fixture's /v1 base. Report decisions from application output. The fullSchema
 * and allowSourceKinds options configure the client's ordinary schema and policy
 * inputs. Throw PreconditionFailed when the requested setup cannot be arranged.
 * Grant refusals are observable through readPage, including refusals at ingestion.
 */
export interface AuthorizationResultSource {
  readonly instanceId: string;
  readonly selection: ClientSelection;
  readonly sourceId: string;
  readonly stream: string;
}

export type OpenRecordReader = (setup: {
  /** Configure the job to require at least one row with a nonempty title. Omit jobReady if unsupported. */
  readonly requireTitleForJob?: boolean;
  readonly fixtureUrl: string;
  /** Authorize this source through the same application, leaving other open source readers usable. */
  readonly selection?: ClientSelection;
  readonly fullSchema?: Readonly<Record<string, unknown>>;
  readonly allowSourceKinds?: readonly string[];
}) => Promise<IsolatedRecordReader>;

/**
 * Like OpenRecordReader, but the application is given only the resource's URL. It
 * starts with empty credential and metadata caches, ingests the loopback POST
 * `${resourceUrl}/token` response, discovers the Core query base from the RFC 9728
 * document at the origin's well-known path, and sends every record read to that base.
 * Throw PreconditionFailed when the application cannot be started this way. Because the
 * reader is not told the base, a read that reaches the fixture's default `/v1` base
 * without discovery cannot be mistaken for use of the metadata.
 */
export type OpenDiscoveredReader = (setup: { readonly resourceUrl: string }) => Promise<IsolatedRecordReader>;
