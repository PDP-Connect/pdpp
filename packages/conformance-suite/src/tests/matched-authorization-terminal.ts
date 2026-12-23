// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** An owner response alone does not establish what a client saw at the end of a transaction. */
export function matchedAuthorizationTerminal(
  control: unknown,
  variant: unknown,
  compare: () => boolean
): "unobserved" | "same" | "changed" {
  if (!control || !variant) {
    return "unobserved";
  }
  return compare() ? "same" : "changed";
}
