// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { GrantRequest, IssuedGrant } from "./adapter.ts";
import type { WholeStoreBackup } from "./whole-store-backup.ts";

export type FixtureSemantics = "append_only" | "mutable_state";

export interface FixtureRecordWrite {
  readonly data: Readonly<Record<string, unknown>>;
  readonly emitted_at: string;
  readonly key: unknown;
  readonly op?: "delete";
  readonly stream: string;
}

/**
 * Each call owns a fresh empty instance of the requested semantics. The key is
 * a required string id, event_at is a declared date-time sort field, label is
 * another required string, and metadata is an optional object whose members
 * accept strings and numbers. All are in the synthetic owner's read scope.
 */
export interface RecordOperatorFixture {
  /** Independently measured durable record versions and change events, if exposed by the deployment. */
  readonly history?: (id: string) => Promise<{ readonly versions: number; readonly events: number } | null>;
  /** The owner handle of the instance provisioned for these writes. */
  readonly instanceId: string;
  /**
   * Issue an ordinary client grant confined to this disposable instance. Supply
   * only for a mutable stream that declares event_at as its date-time consent
   * field. Return the actual captured approval grant as rawGrant and the
   * client handle independently bound to the same provisioned instance as
   * instanceId. Obtain that binding from provisioning or operator-side
   * resolution, independently of the captured grant and the reads under test.
   */
  readonly issueTimeBoundGrant?: (
    request: GrantRequest
  ) => Promise<(IssuedGrant & { readonly clientInstanceId: string }) | null>;
  readonly ownerQuery?: Readonly<Record<string, string>>;
  readonly ownerToken: string;
  readonly stream: string;
  /**
   * The operator's whole-store backup and restore of this throwaway deployment. Supply only when the fixture runs on a
   * deployment the operator may stop and start (Core 315, 2599). A case that needs lost history ends Not run without it.
   */
  readonly wholeStore?: WholeStoreBackup;
  /** Real producer operation. Translate only the observed decision using the write profile's documented semantics. */
  readonly write: (record: FixtureRecordWrite) => Promise<"accepted" | "duplicate" | "conflict" | "rejected">;
}

export interface EnvelopeConsentFixture {
  readonly controlStream: string;
  /** Open an ordinary owner review for a granted control stream and a field-restricted fixture stream. */
  readonly openReview: (necessity: "optional" | "required") => Promise<{
    /** Facts independently observed in the rendered, pre-approval owner review. */
    readonly disclosure: {
      readonly identifiesRecord: boolean;
      readonly explainsIdentifierRemainsWhenFieldWithheld: boolean;
      /** The review's own words, when the two answers above come from patterns the kit's author wrote. */
      readonly words?: string;
    } | null;
    /** Exercise the deployed owner choice about the fixture envelope. Read back the actual client-facing outcome. */
    readonly decide: (
      envelopeAccepted: boolean
    ) => Promise<
      | { readonly outcome: "denied"; readonly issuedToken: boolean }
      | { readonly outcome: "issued"; readonly grantedStreams: readonly string[] }
    >;
  } | null>;
  readonly restrictedStream: string;
}

/** A stable, ordinary evidence-emitting fixture. Its proof payload is opaque to Core. */
export interface EvidenceDisclosureFixture {
  readonly accessToken: string;
  /** Mutate only the specified dimension. Hold evidence configuration and clock fixed. */
  readonly change: (dimension: "hidden" | "visible") => Promise<boolean>;
  readonly instanceId: string;
  readonly recordId: string;
  readonly stream: string;
  /** Unique synthetic field names, values and internal identifiers outside the projection. */
  readonly withheldMarkers: readonly string[];
}

/**
 * A record-evidence profile, named by the immutable revision of its defining document.
 * The suite hashes the document bytes the fixture supplies against `sha256` before it
 * credits anything, so a verifier for another revision or profile earns nothing.
 */
export interface EvidenceProfilePin {
  /** Revision label exactly as the profile publisher names it. */
  readonly revision: string;
  /** Lowercase hex SHA-256 of the defining document at that revision. */
  readonly sha256: string;
  /** Absolute URI of the evidence type whose items carry the composed binding (the mapping type). */
  readonly type: string;
  /** Where the publisher serves the document. Never fetched by the suite. */
  readonly uri: string;
}

/** What one offline verification of a served record found. */
export type EvidenceVerdict =
  /** The whole chain verifies for this caller's record context. */
  | "valid"
  /** The mapping item's proof failed while every item it references still verifies on its own. */
  | "mapping-rejected"
  /** Any other failure, such as a referenced item's own proof, an unsupported type or a missing item. */
  | "other-rejected";

export type EvidenceBindingEdit = "attester-record-identifier" | "referenced-item";

/**
 * A client-token record whose composed evidence binds one pinned profile, with the
 * profile's own offline verifier. The suite reads the record from the target, so a
 * fixture cannot supply the proof it grades. The verifier runs without the target and
 * takes the record context (issuer, source, client and subject identifiers) from the
 * fixture's own grant, never from the record under test. A verifier built from the
 * target's code is not independent and credits nothing.
 */
export interface EvidenceBindingFixture {
  readonly accessToken: string;
  /** Unmodified bytes of the defining document at the pinned revision. */
  readonly document: Uint8Array;
  /**
   * Edit one profile-defined part of a complete served record and return the whole edited copy.
   * `referenced-item` substitutes a different item that the same attester issued, that still
   * verifies on its own and that keeps its `id`; the mapping item stays as served.
   * `attester-record-identifier` changes only the identifier as the profile encodes it, and only
   * inside `proof` members. Both leave `data` as served. Return null when the profile cannot
   * express the edit. The suite rejects an edit that breaks these limits.
   */
  readonly edit: (
    served: Readonly<Record<string, unknown>>,
    change: EvidenceBindingEdit
  ) => Promise<Record<string, unknown> | null>;
  readonly instanceId: string;
  readonly profile: EvidenceProfilePin;
  readonly recordId: string;
  readonly stream: string;
  /**
   * The verifier, pinned by the SHA-256 of its exact bytes (an executable, bundle or script), with
   * a name and version for the reader. The suite hashes `bytes` against `sha256`, and against
   * `TargetAdapter.independentPins.evidenceVerifierSha256` when the operator supplies one.
   */
  readonly verifier: {
    readonly bytes: Uint8Array;
    readonly name: string;
    readonly sha256: string;
    readonly version: string;
  };
  readonly verify: (record: Readonly<Record<string, unknown>>) => Promise<EvidenceVerdict>;
}

/**
 * An empty disposable stream with the {@link RecordOperatorFixture} contract whose stored
 * semantics value the resource server cannot recognize. Arrange it through the deployed
 * stream registration path or metadata injection, never by a declaration the AS accepts.
 */
export interface UnrecognizedSemanticsFixture extends RecordOperatorFixture {
  /** The value the deployment holds for this stream. Neither `append_only` nor `mutable_state`. */
  readonly semantics: string;
}

/** One grant over the shared record. Sibling grants differ only in the frozen `source.kind`. */
export interface ProvenanceSibling {
  readonly accessToken: string;
  readonly instanceId: string;
  readonly kind: string;
}

/**
 * Where the RS sent one read, as its own decision record shows it. `known:<path>` names the path
 * that only a known provenance class takes. `unknown-class` is an unrecognized class treated as
 * unknown. `refused` is a refusal. Any other label is unclassified.
 */
export type ProvenanceRouting = string;

/**
 * A deployment that configures a provenance-dependent RS decision, with a passive capture of it.
 * Core defines no such decision, so only a deployment that has one can show clause 6.7-3. The
 * fixture arranges two sibling grants over one record that differ only in `source.kind`, one
 * known and one unrecognized, and reads the RS's own decision trace without changing anything.
 */
export interface ProvenancePolicyFixture {
  /** Bytes of the RS's configured known-only rule, captured independently of the observation. */
  readonly document: Uint8Array;
  /** SHA-256 of `document`. The operator may supply a separate digest in `independentPins`. */
  readonly documentSha256: string;
  /** Kinds the configured rule treats as known. Each must appear in `document`. */
  readonly knownKinds: readonly string[];
  /** Label of the path only known kinds take. It must appear in `document`. */
  readonly knownPath: string;
  /** The routing the RS recorded for the read made with this token, or null when unavailable. */
  readonly observeRouting: (accessToken: string) => Promise<ProvenanceRouting | null>;
  readonly recordId: string;
  readonly siblings: { readonly known: ProvenanceSibling; readonly unknown: ProvenanceSibling };
  readonly stream: string;
}

/** The adopted meaning of amount depends on its unit, which one grant withholds. */
export interface ProjectionMeaningFixture {
  readonly recordId: string;
  readonly restricted: { readonly accessToken: string; readonly instanceId: string };
  readonly stream: string;
  readonly whole: { readonly accessToken: string; readonly instanceId: string };
  /** Publish a revision of the source's declaration that leaves the unit out (false), or declares it again (true). */
  readonly stageUnit?: (declared: boolean) => Promise<void>;
}
