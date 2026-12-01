// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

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
  readonly instanceId: string;
  readonly ownerQuery?: Readonly<Record<string, string>>;
  readonly ownerToken: string;
  /** Remove the old horizon's record history through a controlled fixture operation without changing the token or grant. */
  readonly removeHistory?: (checkpoint: string) => Promise<boolean>;
  readonly stream: string;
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

/** The adopted meaning of amount depends on its unit, which one grant withholds. */
export interface ProjectionMeaningFixture {
  readonly recordId: string;
  readonly restricted: { readonly accessToken: string; readonly instanceId: string };
  readonly stream: string;
  readonly whole: { readonly accessToken: string; readonly instanceId: string };
}
