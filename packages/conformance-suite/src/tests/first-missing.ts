// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The name of the first probe or control the adapter lacks, in the order the case needs them. The last name stands
 * in when every check passes, so a caller that already stopped on a missing value always gets a name.
 */
export function firstMissing(checks: readonly (readonly [name: string, present: unknown])[]): string {
  return (checks.find(([, present]) => !present) ?? checks.at(-1))?.[0] ?? "";
}
