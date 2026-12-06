// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { AdmissionsOptions, IntakeFacts } from "../report/admissions.ts";
import { assessAdmissions, malformedAdmissionInput } from "../report/admissions.ts";
import { buildAttestationContext, readStatements } from "../report/publish.ts";
import type { AssessmentReport } from "../report/result.ts";
import type { SubjectPins } from "../report/subject.ts";

const usage =
  "admissions --report FILE --intake FILE [--statements FILE --trust-root FILE --subject FILE --revocations FILE] [--level registered|verified] [--allow-reviewed-residual]";
const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

export function runAdmissions(args: string[]): number {
  const { values } = parseArgs({
    args,
    options: {
      report: { type: "string" },
      intake: { type: "string" },
      statements: { type: "string" },
      "trust-root": { type: "string" },
      subject: { type: "string" },
      revocations: { type: "string" },
      "disallow-reviewed-residual": { type: "boolean" },
      "allow-reviewed-residual": { type: "boolean" },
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
    (level !== "registered" && level !== "verified") ||
    (values["allow-reviewed-residual"] && values["disallow-reviewed-residual"]) ||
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
      useReviewedResidual: values["allow-reviewed-residual"] === true,
    });
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    printDecision(malformedAdmissionInput("The submitted JSON evidence could not be parsed."));
    return 2;
  }
}

interface InputPaths {
  intake: string;
  level: "registered" | "verified";
  report: string;
  revocations: string | undefined;
  statements: string | undefined;
  subject: string | undefined;
  trustRoot: string | undefined;
  useReviewedResidual: boolean;
}

const printDecision = (decision: ReturnType<typeof assessAdmissions>) =>
  process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);

export function admissionExitCode(decision: ReturnType<typeof assessAdmissions>, level: "registered" | "verified") {
  return decision.roles.length > 0 && decision.roles.every((role) => role[level].eligible) ? 0 : 2;
}

function assessSubmittedFiles({
  report,
  intake,
  statements,
  trustRoot,
  subject,
  revocations,
  level,
  useReviewedResidual,
}: InputPaths): number {
  const options: AdmissionsOptions = {
    allowReviewedResidualForRegistered: useReviewedResidual,
    ...(statements && trustRoot && subject && revocations
      ? {
          statements: readStatements(read(statements)),
          context: buildAttestationContext({
            now: new Date(),
            trustRoot: read(trustRoot),
            subject: read(subject) as SubjectPins,
            revocations: read(revocations),
          }),
        }
      : {}),
  };
  const decision = assessAdmissions(read(report) as AssessmentReport, read(intake) as IntakeFacts, options);
  printDecision(decision);
  return admissionExitCode(decision, level);
}
