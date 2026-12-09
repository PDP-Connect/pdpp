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
export interface EvidenceProfileSubmission<Proof = SourceEvidenceProof> {
  readonly audience: EvidenceProfileAudience;
  readonly item: EvidenceProfileItem<Proof>;
}

/**
 * A disposable stream with string id, title and body. Its mutable rows accept
 * producer writes, evidence replacements and deletes. Use the same rows
 * through normal client and owner detail and sync routes. The client grant
 * includes id and title. A second grant for the same client and subject also
 * includes body.
 */
interface EvidenceProfileReadFixture<Proof> {
  readonly client: EvidenceProfileReader;
  readonly clientWithBody: EvidenceProfileReader;
  readonly owner: EvidenceProfileReader;
  readonly records: { readonly probe: string; readonly sibling: string };
  /** Publish the suite-owned source key at the profile's normal trust boundary. */
  readonly registerAttester: (publicKey: string) => Promise<boolean>;
  readonly stream: string;
  /**
   * Send these exact items to the profile's evidence input and replace earlier inputs
   * for this record. Do not fix or filter items in the adapter. True confirms receipt
   * of the batch before validation, not its admissibility for a particular read.
   */
  readonly submitEvidence: (id: string, items: readonly EvidenceProfileSubmission<Proof>[]) => Promise<boolean>;
  /** Use the actual producer path. True requires an observed acknowledgement. */
  readonly writeRecord: (
    id: string,
    data: { readonly title: string; readonly body: string } | null
  ) => Promise<boolean>;
}

/** The pinned conformance profile remains available to existing family adapters. */
export interface EvidenceProfileFixture extends EvidenceProfileReadFixture<SourceEvidenceProof> {
  readonly mappingPublicKey: string;
  readonly profileSha256: string;
}

type EvidenceJson = Readonly<Record<string, unknown>>;

export interface EvidenceProfileContext {
  readonly audience: EvidenceProfileAudience;
  readonly data: EvidenceJson;
  readonly recordId: string;
  readonly stream: string;
}

export interface EvidenceProfileSourceInput extends EvidenceProfileContext {
  readonly item: Omit<EvidenceProfileItem<unknown>, "proof">;
  /** Independently reissue a proof over the same visible record with this revision. */
  readonly revision?: string;
  /** Sign using an unpublished fixture key. */
  readonly unpublishedKey?: true;
  /** Include this otherwise withheld value in the proof while keeping the covered value valid. */
  readonly withheldValue?: string;
}

export interface EvidenceProfileVerificationInput extends EvidenceProfileContext {
  readonly item: EvidenceJson;
  readonly mapping?: EvidenceJson;
  readonly mappingPublicKey?: string;
  readonly sourcePublicKey: string;
}

export interface EvidenceProfileVerification {
  readonly identifier?: boolean;
  readonly identifierSignature?: boolean;
  readonly reference?: boolean;
  readonly source: boolean;
}

/**
 * Independent profile tooling runs locally. Only submitEvidence, registerAttester
 * and writeRecord talk to the deployment. Signers generate throwaway keys and
 * retain the private halves. Public keys are opaque profile encodings.
 */
export interface TargetEvidenceProfileFixture extends EvidenceProfileReadFixture<unknown> {
  readonly profile: {
    readonly name: string;
    /** The fixture's ordinary client witness type. Keys of types are absolute type URIs. */
    readonly clientType: string;
    /** A witness type the fixture can produce on owner reads, when supported. */
    readonly ownerType?: string;
    readonly types: Readonly<Record<string, { readonly ownerReads: boolean }>>;
    readonly createAttester: () => {
      readonly publicKey: string;
      readonly attester?: EvidenceProfileItem<unknown>["attester"];
      /** Return undefined when the requested challenge cannot be encoded in this profile. */
      readonly sign: (input: EvidenceProfileSourceInput) => unknown;
    };
    readonly verifier: {
      readonly name: string;
      readonly verify: (input: EvidenceProfileVerificationInput) => Promise<EvidenceProfileVerification>;
    };
    /** For composed binding, independently qualify the same verifier with a disposable mapping key. */
    readonly composition?: {
      /** Target's real mapping key, pinned before any read under test. */
      readonly mappingPublicKey: string;
      readonly createMapper: () => {
        readonly publicKey: string;
        readonly sign: (context: EvidenceProfileContext, item: EvidenceProfileItem<unknown>) => EvidenceJson;
      };
      /** Locate the expected mapping even when its tested refs or proof are wrong. */
      readonly findMapping: (items: readonly EvidenceJson[], sourceId: string) => EvidenceJson | undefined;
      /** Edit only the claimed attester record identifier, retaining the original signatures. */
      readonly replaceIdentifier: (mapping: EvidenceJson, identifier: string) => EvidenceJson;
    };
  };
}
