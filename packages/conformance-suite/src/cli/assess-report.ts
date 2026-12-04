#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { renderAssessmentMarkdown } from "../report/assessment-markdown.ts";
import { renderAssessmentText } from "../report/assessment-text.ts";
import { buildAttestationContext, readStatements, screenAssessment } from "../report/publish.ts";
import type { AssessmentReport } from "../report/result.ts";

const USAGE =
  "Usage: assess-report <report.json> [--text | --markdown] [--statements <file> --trust-root <file> --subject <pins.json> [--revocations <file>] [--now <iso>]]";

const json = (path: string) => JSON.parse(readFileSync(path, "utf8")) as unknown;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      markdown: { type: "boolean" },
      text: { type: "boolean" },
      statements: { type: "string" },
      "trust-root": { type: "string" },
      revocations: { type: "string" },
      subject: { type: "string" },
      now: { type: "string" },
    },
  });
  const screening = values.statements !== undefined;
  if (
    positionals.length !== 1 ||
    (values.text && values.markdown) ||
    (screening && (values["trust-root"] === undefined || values.subject === undefined)) ||
    (!screening &&
      (values["trust-root"] !== undefined || values.revocations !== undefined || values.subject !== undefined))
  ) {
    throw new Error(USAGE);
  }
  let report = json(positionals[0]!) as AssessmentReport;
  if (![0, 1, 2].includes(report.exitCode)) {
    throw new Error("Invalid assessment exit code");
  }
  if (screening) {
    const now = values.now === undefined ? new Date() : new Date(values.now);
    if (Number.isNaN(now.getTime())) {
      throw new Error("--now must be an ISO timestamp");
    }
    const context = buildAttestationContext({
      now,
      subject: json(values.subject!) as never,
      trustRoot: json(values["trust-root"]!),
      ...(values.revocations === undefined ? {} : { revocations: json(values.revocations) }),
    });
    report = screenAssessment(report, readStatements(json(values.statements!)), context);
  }
  process.stdout.write(values.markdown ? renderAssessmentMarkdown(report) : renderAssessmentText(report));
  process.exitCode = report.exitCode;
} catch (error) {
  process.stderr.write(`Could not render assessment: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exitCode = 2;
}
