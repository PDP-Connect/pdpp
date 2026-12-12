// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CoreCondition } from "./catalog.ts";

export interface PendingErratum {
  readonly recordId: string;
  /** A real programme issue key, not a suite-generated exemption. */
  readonly issue: string;
  readonly citation: CoreCondition;
}

/** Empty until the programme has verified a particular erratum and its exact Core citation. */
export const PENDING_ERRATA: readonly PendingErratum[] = [];

export function pendingErratumFor(recordId: string): PendingErratum | undefined {
  return PENDING_ERRATA.find((entry) => entry.recordId === recordId);
}
