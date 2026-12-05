// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Evidence } from "../report/result.ts";
import { PreconditionFailed } from "./adapter.ts";

/** The exchange broke off after the server's status and headers arrived. Those observations are kept. */
export class IncompleteExchange extends PreconditionFailed {
  readonly evidence: Evidence;

  constructor(message: string, evidence: Evidence, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "IncompleteExchange";
    this.evidence = evidence;
  }
}
