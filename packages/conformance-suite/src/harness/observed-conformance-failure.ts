// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Evidence } from "../report/result.ts";

/** A decoded protocol response contradicted a Core requirement. */
export class ObservedConformanceFailure extends Error {
  readonly evidence: readonly Evidence[];
  /** The exact Core record the observer evaluated, when the case owns more than one. */
  readonly recordId?: string;

  constructor(message: string, evidence: readonly Evidence[], recordId?: string) {
    super(message);
    this.evidence = evidence;
    if (recordId !== undefined) {
      this.recordId = recordId;
    }
  }
}
