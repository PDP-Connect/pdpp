// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Isolation for the owner-ending per-grant-choices case: a client-wide ending's scope is every grant of that
// client, so the case must run on a client no earlier case (or earlier run of this case, e.g. another scope id
// on the same fixture) has issued on, and must say so plainly if one is in scope anyway.

let endingRunSerial = 0;

/** A dedicated-client label no earlier run of the case used: each distinct label registers a fresh private client. */
export function freshEndingClientLabel(): string {
  endingRunSerial += 1;
  return `dedicated-app-ending-run-${endingRunSerial}`;
}

export interface EndingScopeRow {
  readonly grantId?: unknown;
  readonly readState?: unknown;
  readonly effect?: unknown;
}

/**
 * The public setup reason describes the isolation problem, never the underlying
 * grant ids, states, purposes or issuing steps. The actual review is private evidence.
 */
export function extraGrantsSetupError(
  rows: readonly EndingScopeRow[],
  own: readonly string[]
): string | undefined {
  const extra = rows.filter((row) => typeof row.grantId === "string" && !own.includes(row.grantId)).length;
  return extra === 0
    ? undefined
    : `A client-wide owner ending whose scope holds only the grants this case issued; the scope has ${extra} other grant(s). Do not confirm over them: this is a setup error, not a product verdict.`;
}
