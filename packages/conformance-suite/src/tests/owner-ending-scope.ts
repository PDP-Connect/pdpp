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
 * The setup error for grants in a client-wide ending's scope that the case itself did not issue, naming each
 * extra grant and the step that issued it (when the run recorded one). Undefined when the scope is exactly
 * the case's own grants.
 */
export function extraGrantsSetupError(
  rows: readonly EndingScopeRow[],
  own: readonly string[],
  issuingStepOf: (grantId: string) => string | undefined = () => undefined
): string | undefined {
  const extras = rows.filter(
    (row): row is EndingScopeRow & { grantId: string } =>
      typeof row.grantId === "string" && !own.includes(row.grantId)
  );
  if (extras.length === 0) return undefined;
  const named = extras
    .map((row) => {
      const step = issuingStepOf(row.grantId);
      const state = [row.readState, row.effect].filter((part) => typeof part === "string").join("/");
      return `${row.grantId}${state ? ` (${state})` : ""} issued by ${step ?? "a step this case did not run (no issuing step recorded for it in this run)"}`;
    })
    .join("; ");
  return `A client-wide owner ending whose scope holds only the grants this case issued (${own.join(", ")}); the scope also holds ${extras.length} grant(s) the case never issued: ${named}. Confirming over them would judge grants left by an earlier case, so this is a setup error, not a product verdict.`;
}
