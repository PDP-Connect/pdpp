// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { AdmissionsOptions, IntakeFacts } from "../report/admissions.ts";
import { assessAdmissions } from "../report/admissions.ts";
import { buildAttestationContext, readStatements } from "../report/publish.ts";
import type { AssessmentReport } from "../report/result.ts";
import type { SubjectPins } from "../report/subject.ts";

const usage =
  "admissions --report FILE --intake FILE [--statements FILE --trust-root FILE --subject FILE --revocations FILE] [--disallow-reviewed-residual]";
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
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(`${usage}\n`);
    return 0;
  }
  const { report, intake, statements, subject, revocations } = values;
  const trustRoot = values["trust-root"];
  if (
    !(report && intake) ||
    ([statements, trustRoot, subject, revocations].some(Boolean) &&
      !(statements && trustRoot && subject && revocations))
  ) {
    throw new Error(usage);
  }
  const options: AdmissionsOptions = {
    allowReviewedResidualForRegistered: !values["disallow-reviewed-residual"],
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
  process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
  return decision.roles.every(({ registered }) => registered.eligible) ? 0 : 2;
}
