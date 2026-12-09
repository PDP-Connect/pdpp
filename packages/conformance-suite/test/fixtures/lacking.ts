// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Test helper (not a test file): what an undecided outcome says it lacks, in the typed reason or the old missing input.

export function lacking(result: object | undefined): string {
  if (
    result &&
    "reason" in result &&
    typeof result.reason === "object" &&
    result.reason !== null &&
    "text" in result.reason
  ) {
    return String(result.reason.text);
  }
  if (result && "missingInput" in result) {
    return String(result.missingInput);
  }
  return "";
}
