// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { compareConsentTimes } from "../../source/consent-time.ts";
import { plainObject } from "../kit/reply-reading.ts";
import type { OwnerSelection } from "../selection-fixture.ts";

/** Below zero when `left` is earlier. Undefined when the two bounds are not written in the same form, so nothing is concluded. */
const compared = (left: unknown, right: unknown): number | undefined =>
  compareConsentTimes(left, right, "date") ?? compareConsentTimes(left, right, "date-time");

const later = (left: unknown, right: unknown): boolean => (compared(left, right) ?? 0) > 0;

/**
 * True when an owner's choice cannot become a grant for this request, so the only decision left is to decline (Core 1183,
 * 1266): it keeps no stream, leaves out a required one, or gives a required one less than the request's own minimum. An
 * unmet minimum of an optional stream is not that: the grant omits the stream.
 */
export function choiceFallsShort(selection: OwnerSelection, details: readonly unknown[]): boolean {
  if (selection.streams.length === 0) return true;
  const kept = new Map(selection.streams.map((stream) => [stream.name, stream]));
  const requested = details.flatMap((entry) => {
    const rows = plainObject(entry).streams;
    return Array.isArray(rows) ? rows.map(plainObject) : [];
  });
  return requested.some((row) => {
    if (row.necessity !== "required" || typeof row.name !== "string") return false;
    const choice = kept.get(row.name);
    if (choice === undefined) return true;
    const minimum = plainObject(row.minimum);
    const fields = Array.isArray(minimum.fields) ? minimum.fields : [];
    if (choice.fields !== undefined && fields.some((field) => !choice.fields?.includes(field))) return true;
    const range = plainObject(minimum.time_range);
    return later(choice.timeRange?.since, range.since) || later(range.until, choice.timeRange?.until);
  });
}
