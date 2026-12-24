// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The review-choice tasks selected by planOwnerPageChoice, and a plain approval on a product whose terms are complete
// only on a page that follows the first. An approval makes no choice, so it may also be played without the pause.
const MARKED_TASKS = new Set(["approve", "narrow", "set-expiry", "set-language"]);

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
  if (typeof task !== "string" || !MARKED_TASKS.has(task)) {
    return "final-review is only allowed in an approve, narrow, set-expiry, or set-language owner-choice task";
  }
  return undefined;
}

/** A plain approval played from the first page to the last: the pause for the final review is left out. */
export function withoutFinalReviewMarker<T>(commands: readonly T[]): readonly T[] {
  return commands.filter((command) => !marker(command));
}
