// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** Disposable in-memory provider binding used to exercise Core §8.2. These names are fixture protocol, not Core wire fields. */
export type StampResult = "receipt" | "record" | "title-length" | "private-note" | "post-effect-failure";

export interface StampPermissions {
  readonly action: boolean;
  /** An independent PDPP grant for the title field of the fixture row. */
  readonly data: boolean;
}

export interface ProviderActionFixture {
  /** The provider profile's ordinary paths and separately provisioned caller.
   * The suite sends the reads and action requests and records the complete replies. */
  readonly exchange?: {
    readonly token: string;
    readonly providerReadUrl: string;
    readonly governedReadUrl: string;
    readonly stampUrl: string;
    /** Frozen disclosure fields independently read from the issued grant, or null without a grant. */
    readonly grantedFields: readonly string[] | null;
  };
  /** Independent ordered recorder of disclosure resolution, in-memory appends and injected failures.
   * The sink generates a fresh opaque ID at append time, independently of the source data and response. */
  journal: () => Promise<readonly StampEvent[]>;
  /** Independent readback of the provider permission and issued terms for this fixture identity. */
  readonly permissions: StampPermissions;
  /** Return the complete application result: {title} or {status:"denied"}. */
  readData: () => Promise<unknown>;
  /** Read the same row through the existing broad provider read surface. */
  readProvider: () => Promise<unknown>;
  /** Use only the issued receipt on the fixture's data retrieval path. */
  readWithReceipt: (operationId: string) => Promise<unknown>;
  /** The independently seeded row. The legacy read permission includes both distinct, populated fields. */
  readonly row: { readonly title: string; readonly privateNote: string };
  /**
   * Run a single ordinary stamp on a disposable in-memory journal. Record and title-length require both
   * permissions. Receipt needs only action permission. For private-note the protocol permits refusal or
   * pre-effect redaction to a receipt. Post-effect-failure injects one response failure after the append.
   * Capture the complete caller-visible value, including errors. Use an in-memory sink for every write.
   * A success carries {status:"stamped", operation_id}, plus record:{title} or title_length when requested.
   * Refusal and recovery use {status:"denied"} and {status:"unavailable"}, respectively.
   */
  stamp: (result: StampResult) => Promise<unknown>;
}

export type StampEvent =
  | { readonly kind: "redacted" | "post-effect-failure" }
  | { readonly kind: "append"; readonly operationId: string };

/** Each call starts a fresh journal, broad legacy read rights, and separately approved action and data rights. */
export type OpenProviderAction = (rights: StampPermissions) => Promise<ProviderActionFixture | null>;
