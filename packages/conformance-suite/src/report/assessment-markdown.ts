// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import type { AssessmentReport } from "./result.ts";
import { renderAssessmentText } from "./assessment-text.ts";

/** Render escaped text as a Markdown document without interpreting target input. */
export function renderAssessmentMarkdown(report: AssessmentReport): string {
  return renderAssessmentText(report)
    .split("\n")
    .map((line, index) => {
      const escaped = line.replace(/[\\`*_[\]|!~#]/gu, "\\$&");
      return index === 0 ? `# ${escaped}` : escaped ? `${escaped}  ` : "";
    })
    .join("\n");
}
