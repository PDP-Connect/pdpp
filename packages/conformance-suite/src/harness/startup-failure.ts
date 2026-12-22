// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export const STARTUP_FAILURE_TEXT = {
  "restart-not-ready": "the product did not answer its readiness check before the deadline",
  "restart-env-not-ready": "the launcher did not publish its startup environment before the deadline",
  "restart-exited-before-ready": "the launcher exited before the product was ready",
  "restart-configuration-refused": "the launcher refused the requested configuration",
  "restart-launcher-unavailable": "the suite could not start the launcher program",
} as const;

export type StartupFailureCode = keyof typeof STARTUP_FAILURE_TEXT;

export function startupFailureCode(value: unknown): StartupFailureCode | undefined {
  return typeof value === "string" && Object.hasOwn(STARTUP_FAILURE_TEXT, value) ? value as StartupFailureCode : undefined;
}

/** The product did not start. The message is private; only the code is published. */
export class RunStartupError extends Error {
  readonly code: StartupFailureCode;
  constructor(code: StartupFailureCode, privateDetail: string) {
    super(privateDetail);
    this.code = code;
  }
}
