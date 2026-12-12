// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { AdmissionsOptions, IntakeFacts } from "../report/admissions.ts";
import { assessAdmissions, malformedAdmissionInput } from "../report/admissions.ts";
import { buildAttestationContext, PublishInputError, readStatements } from "../report/publish.ts";
import type { AttestedStatement } from "../report/attestation.ts";
import type { AssessmentReport } from "../report/result.ts";
import { readSubjectPins, SubjectPinError } from "../report/subject.ts";

const usage =
  "admissions --report FILE --intake FILE [--statements FILE --trust-root FILE --subject FILE --revocations FILE] [--programme-key FILE --intake-signature FILE] [--level registered|verified]";
const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

export function runAdmissions(args: string[]): number {
  const { values } = parseArgs({
    args,
    options: {
      report: { type: "string" },
      intake: { type: "string" },
      statements: { type: "string" },
      "trust-root": { type: "string" },
      "programme-key": { type: "string" },
      "intake-signature": { type: "string" },
      subject: { type: "string" },
      revocations: { type: "string" },
      level: { type: "string", default: "registered" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(`${usage}\n`);
    return 0;
  }
  const { report, intake, statements, subject, revocations, level } = values;
  const trustRoot = values["trust-root"];
  if (
    !(report && intake) ||
    Boolean(values["programme-key"]) !== Boolean(values["intake-signature"]) ||
    (level !== "registered" && level !== "verified") ||
    ([statements, trustRoot, subject, revocations].some(Boolean) &&
      !(statements && trustRoot && subject && revocations))
  ) {
    throw new Error(usage);
  }
  try {
    return assessSubmittedFiles({
      report,
      intake,
      statements,
      trustRoot,
      subject,
      revocations,
      level,
      programmeKey: values["programme-key"],
      intakeSignature: values["intake-signature"],
    });
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof PublishInputError || error instanceof SubjectPinError)) {
      throw error;
    }
    printDecision(malformedAdmissionInput("The submitted report, intake or attestation inputs are malformed."));
    return 2;
  }
}

interface InputPaths {
  intake: string;
  intakeSignature: string | undefined;
  level: "registered" | "verified";
  programmeKey: string | undefined;
  report: string;
  revocations: string | undefined;
  statements: string | undefined;
  subject: string | undefined;
  trustRoot: string | undefined;
}

const printDecision = (decision: ReturnType<typeof assessAdmissions>) =>
  process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);

/** One line per role: how many required records the plan lists as stating no duty, and which. Never left out of the output. */
export function excludedSummary(decision: ReturnType<typeof assessAdmissions>): string[] {
  return decision.roles.map(({ role, excluded }) =>
    `excluded: ${excluded.count} (${role}) ${excluded.records.map(({ id }) => id).join(", ")}`.trimEnd()
  );
}

export function admissionExitCode(decision: ReturnType<typeof assessAdmissions>, level: "registered" | "verified") {
  return decision.roles.length > 0 && decision.roles.every((role) => role[level].eligible) ? 0 : 2;
}

function checkedStatements(value: unknown): AttestedStatement[] {
  const statements = readStatements(value) as Array<Record<string, unknown> | null>;
  if (
    statements.some(
      (row) =>
        !row ||
        typeof row !== "object" ||
        (row.kind !== "self-signed" && row.kind !== "reviewed") ||
        typeof row.signer !== "string" ||
        !row.signer.trim() ||
        typeof row.statement !== "string" ||
        !row.statement.trim() ||
        typeof row.signature !== "string" ||
        typeof row.subjectSha256 !== "string" ||
        typeof row.issuedAt !== "string" ||
        typeof row.expiresAt !== "string" ||
        !Array.isArray(row.requirementIds) ||
        row.requirementIds.length === 0 ||
        row.requirementIds.some((id) => typeof id !== "string" || !id.trim()) ||
        (row.kind === "reviewed" && (typeof row.reviewer !== "string" || typeof row.reviewSignature !== "string"))
    )
  ) {
    throw new PublishInputError("Malformed admission statement.");
  }
  return statements as unknown as AttestedStatement[];
}

function assessSubmittedFiles({
  report,
  intake,
  statements,
  trustRoot,
  subject,
  revocations,
  level,
  programmeKey,
  intakeSignature,
}: InputPaths): number {
  const options: AdmissionsOptions = {
    ...(programmeKey && intakeSignature
      ? {
          programmeIntake: {
            maintainerKey: readFileSync(programmeKey, "utf8"),
            signature: readFileSync(intakeSignature, "utf8").trim(),
          },
        }
      : {}),
    ...(statements && trustRoot && subject && revocations
      ? {
          statements: checkedStatements(read(statements)),
          context: buildAttestationContext({
            now: new Date(),
            trustRoot: read(trustRoot),
            subject: readSubjectPins(read(subject)),
            revocations: read(revocations),
          }),
        }
      : {}),
  };
  const reportBytes = readFileSync(report);
  const decision = assessAdmissions(
    JSON.parse(reportBytes.toString("utf8")) as AssessmentReport,
    read(intake) as IntakeFacts,
    {
      ...options,
      actualReportSha256: createHash("sha256").update(reportBytes).digest("hex"),
    }
  );
  printDecision(decision);
  for (const line of excludedSummary(decision)) {
    process.stderr.write(`${line}\n`);
  }
  return admissionExitCode(decision, level);
}
