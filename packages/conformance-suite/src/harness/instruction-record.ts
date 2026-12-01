// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Observation contract for the record Core's Erasure section requires of a client for each
// erasure instruction (§9 client item 26). The adapter reads the client's own durable record from
// its storage, independently of any lifecycle report. Times are UTC epoch milliseconds on the
// declared test clock. A time the client never recorded is `null`, never a reconstruction.

export interface InstructionRecordException {
  readonly basis: string;
  /** The end of the obligation as recorded: a date-time, `event: <text>`, or `unknown`. */
  readonly end: string;
  readonly scope: readonly string[];
}

export interface InformedParty {
  readonly holder: string;
  readonly informedAt: number;
}

export interface InstructionRecord {
  /** Time the client recorded that disposal of the covered data finished. */
  readonly completedAt: number | null;
  /** Synthetic markers found anywhere in the record. The record holds identifiers, not the deleted data. */
  readonly dataMarkers: readonly string[];
  readonly exceptions: readonly InstructionRecordException[];
  readonly informed: readonly InformedParty[];
  /** Time of the first authenticated receipt the client recorded. */
  readonly receivedAt: number | null;
  /** Time the client recorded that covered use had stopped. */
  readonly stopUseAt: number | null;
}

export interface InstructionRecordProbe {
  /**
   * Read the durable record for one instruction. Null when the client keeps none for it.
   * Omit the probe if the adapter cannot read its timestamps at millisecond precision.
   */
  readonly read: (instructionId: string) => Promise<InstructionRecord | null>;
}
