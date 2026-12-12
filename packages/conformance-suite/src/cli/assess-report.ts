#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { renderAssessmentMarkdown } from "../report/assessment-markdown.ts";
import { renderAssessmentText } from "../report/assessment-text.ts";
import { assessmentView } from "../report/assessment-view.ts";
import type { AssessmentReport } from "../report/result.ts";
import { ATTESTATION_OPTIONS, ATTESTATION_USAGE, attestationScreening } from "./assessment-options.ts";
import { withoutStoredScreening } from "../report/publish.ts";

const USAGE = `Usage: assess-report <report.json> [--text | --markdown] ${ATTESTATION_USAGE}`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { markdown: { type: "boolean" }, text: { type: "boolean" }, ...ATTESTATION_OPTIONS },
  });
  if (positionals.length !== 1 || (values.text && values.markdown)) {
    throw new Error(USAGE);
  }
  const screen = attestationScreening(values, USAGE);
  let report = JSON.parse(readFileSync(positionals[0] as string, "utf8")) as AssessmentReport;
  if (![0, 1, 2].includes(report.exitCode)) {
    throw new Error("Invalid assessment exit code");
  }
  report = screen ? screen(withoutStoredScreening(report)) : withoutStoredScreening(report);
  process.stdout.write(values.markdown ? renderAssessmentMarkdown(report) : renderAssessmentText(report));
  // Required records and their assertions decide; a stored exit code cannot soften the process exit.
  process.exitCode = assessmentView(report).impliedExitCode;
} catch (error) {
  process.stderr.write(`Could not render assessment: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exitCode = 2;
}
