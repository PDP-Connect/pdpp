// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// These are the review-choice tasks selected by planOwnerPageChoice. A plain approval
// (including one preceded by account picks) is not itself a review-changing choice.
const REVIEW_CHOICES = new Set(["narrow", "set-expiry", "set-language"]);

const marker = (command: unknown): command is readonly ["final-review", ...unknown[]] =>
  Array.isArray(command) && command[0] === "final-review";

function markerInRepeat(command: unknown): boolean {
  if (!Array.isArray(command) || command[0] !== "each" || !Array.isArray(command[3])) return false;
  return command[3].some((child: unknown) => marker(child) || markerInRepeat(child));
}

export function containsFinalReviewMarker(commands: readonly unknown[]): boolean {
  return commands.some((command) => marker(command) || markerInRepeat(command));
}

/** This is a structural cross-check, in addition to the JSON Schema, not a schema exception. */
export function finalReviewMarkerError(task: unknown, commands: readonly unknown[]): string | undefined {
  if (commands.some(markerInRepeat)) return "final-review must be a top-level command, not part of an each repeat";
  const markers = commands.filter(marker);
  if (markers.length === 0) return undefined;
  if (markers.some((command) => command.length !== 1)) return "final-review takes no arguments";
  if (markers.length > 1) return "final-review may appear only once per page task";
  if (typeof task !== "string" || !REVIEW_CHOICES.has(task)) {
    return "final-review is only allowed in a narrow, set-expiry, or set-language owner-choice task";
  }
  return undefined;
}
