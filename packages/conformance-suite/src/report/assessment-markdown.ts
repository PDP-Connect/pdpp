// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { renderAssessmentText } from "./assessment-text.ts";
import type { AssessmentReport } from "./result.ts";

const BLOCK_START = /^(?<syntax>-{3,}$|[-+>] |={3,}$|\d+\. |#{1,6} |\s*\|)/u;

/** Escape plain text as a Markdown document so nothing in it is interpreted. */
export function markdownFromText(text: string): string {
  return text
    .split("\n")
    .map((line, index) => {
      const escaped = line.replace(
        /[&<>\\`*_[\]|!~#]/gu,
        (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char] ?? `\\${char}`
      );
      const safeLine = escaped.replace(BLOCK_START, "\\$<syntax>");
      if (index === 0) {
        return `# ${safeLine}`;
      }
      return safeLine ? `${safeLine}  ` : "";
    })
    .join("\n");
}

/** Render escaped text as a Markdown document without interpreting target input. */
export function renderAssessmentMarkdown(report: AssessmentReport): string {
  return markdownFromText(renderAssessmentText(report));
}
