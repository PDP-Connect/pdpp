// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export const MAX_RECOVERY_STATEMENT_CHARS = 8192;

/** Relay the whole served statement, or no evidence at all. A prefix is not the statement. */
export function recoveryProse(statement: unknown): { prose?: string[] } {
  if (typeof statement !== "string" || statement.length === 0 ||
      statement.length > MAX_RECOVERY_STATEMENT_CHARS) return {};
  return { prose: [statement] };
}
