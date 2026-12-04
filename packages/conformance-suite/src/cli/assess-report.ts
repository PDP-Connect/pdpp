#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from "node:fs";
import { renderAssessmentMarkdown } from "../report/assessment-markdown.ts";
import { renderAssessmentText } from "../report/assessment-text.ts";
import type { AssessmentReport } from "../report/result.ts";

try {
  const args = process.argv.slice(2);
  const paths = args.filter((arg) => arg !== "--markdown" && arg !== "--text");
  if (
    paths.length !== 1 ||
    args.some((arg) => arg.startsWith("--") && arg !== "--markdown" && arg !== "--text") ||
    (args.includes("--text") && args.includes("--markdown"))
  )
    throw new Error("Usage: assess-report <report.json> [--text | --markdown]");
  const report = JSON.parse(readFileSync(paths[0]!, "utf8")) as AssessmentReport;
  if (![0, 1, 2].includes(report.exitCode)) throw new Error("Invalid assessment exit code");
  process.stdout.write(args.includes("--markdown") ? renderAssessmentMarkdown(report) : renderAssessmentText(report));
  process.exitCode = report.exitCode;
} catch (error) {
  process.stderr.write(`Could not render assessment: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exitCode = 2;
}
