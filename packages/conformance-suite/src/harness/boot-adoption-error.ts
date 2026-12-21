// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The transition (start-again, clock move, fault) already happened server-side, but adopting the new boot's
 * credentials failed. Distinct from a transition failure: a runner failure (the exit-70 path), and no caller may
 * retry the transition, which would move the clock twice or re-apply the fault.
 */
export class BootCredentialAdoptionError extends Error {
  readonly runnerFailure = true;
  readonly exitCode = 70;
  readonly transitionApplied = true;
  constructor(cause: unknown) {
    super("the product booted again but the case did not adopt its new boot credentials; the transition already happened and must not be retried", { cause });
    this.name = "BootCredentialAdoptionError";
  }
}

export function isBootCredentialAdoptionError(error: unknown): error is BootCredentialAdoptionError {
  return error instanceof BootCredentialAdoptionError;
}
