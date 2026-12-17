// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export interface ReadingSlot {
  readonly requirementId: string;
  readonly requirementIds: readonly string[];
  readonly readings: readonly string[];
  readonly kind: string;
  readonly asks: string;
  readonly text: string;
  readonly statement: string;
  readonly coreLines: readonly { readonly id: string; readonly line: unknown; readonly text: unknown }[];
  readonly evidence: string;
}

export declare const readingSha256: (kind: string, text: string) => string;
export declare function readingSlots(report: unknown): {
  readonly slots: readonly ReadingSlot[];
  readonly refused: readonly { readonly requirementId: string; readonly kind?: string; readonly reason: string }[];
};
