// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The attestation flags shared by `assess-report` and the suite run. Both screen signed
// statements the same way, so the flags, their pairing rules and the screening live here once.

import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { instant } from "../report/attestation.ts";
import type { DeclaredFactsInput } from "../report/declared-deployment.ts";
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
  const context = readAttestationContext(flags, usage);
  const statements = readStatements(json(flags.statements as string, "The statements file"));
  return (report) => screenAssessment(report, statements, context);
}

function readAttestationContext(flags: AttestationFlags, usage: string) {
  if (flags["trust-root"] === undefined || flags.subject === undefined) {
    throw new AssessmentOptionError(usage);
  }
  const now = flags.now === undefined ? new Date() : new Date(instant(flags.now));
  if (Number.isNaN(now.getTime())) {
    throw new AssessmentOptionError("--now must be a UTC timestamp like 2026-12-01T00:00:00Z");
  }
  return buildAttestationContext({
    now,
    subject: json(flags.subject, "The subject pins file"),
    trustRoot: json(flags["trust-root"], "The trust root file"),
    ...(flags.revocations === undefined ? {} : { revocations: json(flags.revocations, "The revocation list") }),
  });
}

function inside(directory: string, path: string): boolean {
  const name = relative(directory, path);
  return name !== "" && !isAbsolute(name) && name !== ".." && !name.startsWith(`..${sep}`);
}

export function readDeclaredFacts(path: string, flags: AttestationFlags): DeclaredFactsInput {
  const document = json(path, "The declared deployment file");
  const directory = realpathSync(dirname(resolve(path)));
  return {
    file: basename(path),
    document,
    context: readAttestationContext(flags, "Use --declared-facts <file> --trust-root <file> --subject <pins.json>."),
    readArtifact(name) {
      const candidate = resolve(directory, name);
      if (isAbsolute(name) || !inside(directory, candidate)) {
        throw new AssessmentOptionError("Corroboration artifact names must stay beside the declared facts file.");
      }
      try {
        const actual = realpathSync(candidate);
        if (!(inside(directory, actual) && statSync(actual).isFile())) {
          throw new AssessmentOptionError("Corroboration must be an artifact beside the declared facts file.");
        }
        return readFileSync(actual);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
          return;
        }
        throw error;
      }
    },
  };
}
