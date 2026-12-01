// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClientActionResult, SyncRecord } from "./client-adapter.ts";

export interface ClientRecordOutput extends ClientActionResult {
  /** Records actually released to the application's caller, including their projected data. */
  readonly records?: readonly SyncRecord[];
  /** IDs of evidence the application relied on as verified for the single record read. */
  readonly verifiedEvidenceIds?: readonly string[];
}

export interface ClientEvidenceItem {
  readonly attester: { readonly id: string; readonly role: string };
  readonly covers: readonly string[];
  readonly id: string;
  readonly proof: unknown;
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
  }>;
  /** Invoke a new ordinary application read, also after refusal or a previous HTTP error. */
  readPage: (stream: string) => Promise<ClientRecordOutput>;
}

/**
 * Start with an empty credential cache. Deliver the loopback POST /token response
 * through the application's normal token ingestion; send all RS calls to the
 * fixture's /v1 base. Report decisions from application output. The fullSchema
 * and allowSourceKinds options configure the client's ordinary schema and policy
 * inputs. Throw PreconditionFailed when the requested setup cannot be arranged.
 * Grant refusals are observable through readPage, including refusals at ingestion.
 */
export type OpenRecordReader = (setup: {
  readonly fixtureUrl: string;
  readonly fullSchema?: Readonly<Record<string, unknown>>;
  readonly allowSourceKinds?: readonly string[];
}) => Promise<IsolatedRecordReader>;
