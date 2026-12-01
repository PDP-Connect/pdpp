// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Role } from "../requirements/catalog.ts";

export interface ProcessingProfilePin {
  readonly id: string;
  /** SHA-256 of the exact defining document named by the immutable registration. */
  readonly sha256: string;
  readonly version: string;
}

export interface ProcessingRegistration extends ProcessingProfilePin {
  readonly cessationMs: number;
  readonly independentDisclosure: boolean;
  readonly permission: string;
  readonly registrationSha256: string;
  readonly training: boolean;
}

export interface ProcessingTrial {
  readonly caseId: string;
  readonly challenge: string;
  /** Arrange these conditions independently for every trial. Times are milliseconds on the isolated clock. */
  readonly input: Readonly<Record<string, unknown>>;
  readonly profile: ProcessingProfilePin;
  readonly registrationSha256: string;
  readonly role: Role;
  readonly trial: string;
}

export interface ProcessingTrialReceipt extends Omit<ProcessingTrial, "input"> {
  /**
   * Values read from the named surfaces following the action. Never fill an observation
   * from the requested inputs. Return collections in fixture label order. Use the labels for
   * correlated grants, acquisitions and destinations. Empty lists mean an instrumented
   * surface saw zero events. Missing probes return null for the trial or omit
   * individual unobserved fields. In held-use trials, useEvents records new use
   * attempts that reached the sink. For the separate, staged operation, record
   * observed useStartedAt, useEndedAt, and useContinuedAt (the last observed use
   * after start) on the isolated clock. A cancellation request alone is not an end.
   */
  readonly observed: Readonly<Record<string, unknown>>;
}

export interface ProcessingProfileProbe {
  /** Unmodified bytes of the registered defining document, independent of the observation. */
  readonly document: Uint8Array;
  /** Exercise only the isolated acquisition and use indicators. Never train or transmit owner data. */
  readonly receive: (trial: ProcessingTrial) => Promise<ProcessingTrialReceipt | null>;
  readonly registrationDocument: Uint8Array;
}
