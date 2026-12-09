// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Evidence } from "../report/result.ts";

/** A decoded protocol response contradicted a Core requirement. */
export class ObservedConformanceFailure extends Error {
  readonly evidence: readonly Evidence[];

  constructor(message: string, evidence: readonly Evidence[]) {
    super(message);
    this.evidence = evidence;
  }
}
