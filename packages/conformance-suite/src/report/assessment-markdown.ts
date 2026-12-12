// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { renderAssessmentText } from "./assessment-text.ts";
import type { AssessmentReport } from "./result.ts";

const BLOCK_START = /^(?<syntax>-{3,}$|[-+>] |={3,}$|\d+\. |#{1,6} |\s*\|)/u;
const AMPERSAND = /&(?!amp;|lt;|gt;|#\d+;|#x[\da-f]+;|[a-z][a-z\d]+;)/giu;

/** Escape plain text as a Markdown document so nothing in it is interpreted. */
export function markdownFromText(text: string): string {
  return text
    .split("\n")
    .map((line, index) => {
      const escaped = line
        .replace(AMPERSAND, "&amp;")
        .replace(/[<>\\`*_[\]|!~#]/gu, (char) => ({ "<": "&lt;", ">": "&gt;" })[char] ?? `\\${char}`);
      const safeLine = escaped.replace(BLOCK_START, "\\$<syntax>");
      if (index === 0) {
        return `# ${safeLine}`;
      }
      return safeLine ? `${safeLine}  ` : "";
    })
    .join("\n");
}

/** Render escaped text as a Markdown document without interpreting target input. */
export function renderAssessmentMarkdown(
  report: AssessmentReport,
  options: { readonly public?: boolean } = {}
): string {
  return markdownFromText(renderAssessmentText(report, options));
}
