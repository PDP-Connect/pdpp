// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The attestation flags shared by `assess-report` and the suite run. Both screen signed
// statements the same way, so the flags, their pairing rules and the screening live here once.

import { readFileSync } from "node:fs";
import { instant } from "../report/attestation.ts";
import { buildAttestationContext, readStatements, screenAssessment } from "../report/publish.ts";
import type { AssessmentReport } from "../report/result.ts";

export class AssessmentOptionError extends Error {}

/** `parseArgs` option table for the flags that carry signed statements. */
export const ATTESTATION_OPTIONS = {
  statements: { type: "string" },
  "trust-root": { type: "string" },
  revocations: { type: "string" },
  subject: { type: "string" },
  now: { type: "string" },
} as const;

export const ATTESTATION_USAGE =
  "[--statements <file> --trust-root <file> --subject <pins.json> [--revocations <file>] [--now <iso>]]";

export interface AttestationFlags {
  readonly now?: string | undefined;
  readonly revocations?: string | undefined;
  readonly statements?: string | undefined;
  readonly subject?: string | undefined;
  readonly "trust-root"?: string | undefined;
}

const json = (path: string, what: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new AssessmentOptionError(`${what} must be a readable JSON file.`, { cause });
  }
};

/**
 * Check the flags and return the screening they ask for, or `undefined` when none was asked.
 * Statements need a trust root and a subject; those two mean nothing without statements.
 */
export function attestationScreening(
  flags: AttestationFlags,
  usage: string
): ((report: AssessmentReport) => AssessmentReport) | undefined {
  const screening = flags.statements !== undefined;
  if (screening) {
    if (flags["trust-root"] === undefined || flags.subject === undefined) {
      throw new AssessmentOptionError(usage);
    }
  } else if (flags["trust-root"] !== undefined || flags.revocations !== undefined || flags.subject !== undefined) {
    throw new AssessmentOptionError(usage);
  }
  if (!screening) {
    return;
  }
  const now = flags.now === undefined ? new Date() : new Date(instant(flags.now));
  if (Number.isNaN(now.getTime())) {
    throw new AssessmentOptionError("--now must be a UTC timestamp like 2026-12-01T00:00:00Z");
  }
  const context = buildAttestationContext({
    now,
    subject: json(flags.subject as string, "The subject pins file") as never,
    trustRoot: json(flags["trust-root"] as string, "The trust root file"),
    ...(flags.revocations === undefined ? {} : { revocations: json(flags.revocations, "The revocation list") }),
  });
  const statements = readStatements(json(flags.statements as string, "The statements file"));
  return (report) => screenAssessment(report, statements, context);
}
