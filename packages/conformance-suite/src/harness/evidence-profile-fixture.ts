// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** Immutable revision of spec/evidence-profile-fixture-v1.md. */
export const EVIDENCE_PROFILE_V1 = {
  sha256: "5a256c447fe2f56e11f9cc24249fe7e78eedc66d9e76f955632acc1f465cfa3c",
  client: "urn:pdpp:conformance:evidence:v1:client",
  owner: "urn:pdpp:conformance:evidence:v1:owner",
} as const;

export type EvidenceProfileAudience = {
  readonly issuer: string;
  readonly source: string;
  readonly subject: string;
  readonly instance: string;
} & ({ readonly kind: "client"; readonly client: string } | { readonly kind: "owner" });

export interface EvidenceProfileReader {
  /** Actual authorized context, independently established from issuance/provisioning. */
  readonly audience: EvidenceProfileAudience;
  readonly token: string;
}

export interface EvidenceProfileItem<Proof = Readonly<Record<string, unknown>>> {
  readonly attester: { readonly role: string; readonly id: string };
  readonly covers: readonly string[];
  readonly id: string;
  readonly proof: Proof;
  readonly refs?: readonly string[];
  readonly type: string;
}

export interface SourceEvidenceProof {
  readonly claims: string;
  readonly edition: string;
  readonly key: string;
  readonly note?: string;
  readonly record: string;
  readonly values: string;
}

/** The producer sends the audience beside the item, outside the served envelope. */
export interface EvidenceProfileSubmission {
  readonly audience: EvidenceProfileAudience;
  readonly item: EvidenceProfileItem<SourceEvidenceProof>;
}

/**
 * A disposable stream with string id, title and body. Its mutable rows accept
 * producer writes, evidence replacements and deletes. The same rows and two
 * installed profile types are reachable through normal client and owner
 * detail and sync routes. The client grant includes id and title. A second grant
 * for the same client and subject also includes body.
 */
export interface EvidenceProfileFixture {
  readonly client: EvidenceProfileReader;
  readonly clientWithBody: EvidenceProfileReader;
  /** Target's mapping verification key from setup, independently of any read under test. */
  readonly mappingPublicKey: string;
  readonly owner: EvidenceProfileReader;
  readonly profileSha256: string;
  readonly records: { readonly probe: string; readonly sibling: string };
  /** Publish the suite-owned source key at the profile's normal trust boundary. */
  readonly registerAttester: (publicKey: string) => Promise<boolean>;
  readonly stream: string;
  /**
   * Send these exact items to the profile's evidence input and replace earlier inputs
   * for this record. Do not fix or filter items in the adapter. True confirms receipt
   * of the batch before validation, not its admissibility for a particular read.
   */
  readonly submitEvidence: (id: string, items: readonly EvidenceProfileSubmission[]) => Promise<boolean>;
  /** Use the actual producer path. True requires an observed acknowledgement. */
  readonly writeRecord: (
    id: string,
    data: { readonly title: string; readonly body: string } | null
  ) => Promise<boolean>;
}
