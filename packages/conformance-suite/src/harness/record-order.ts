// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";

export function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a, (character) => character.codePointAt(0) ?? 0);
  const right = Array.from(b, (character) => character.codePointAt(0) ?? 0);
  const firstDifference = left.findIndex((value, index) => index < right.length && value !== right[index]);
  return firstDifference === -1
    ? left.length - right.length
    : (left[firstDifference] ?? 0) - (right[firstDifference] ?? 0);
}

function asDateTime(value: unknown): unknown {
  // Midnight UTC preserves calendar-date order and lets one parser validate both forms.
  return typeof value === "string" && value.length === 10 ? `${value}T00:00:00Z` : value;
}

export function compareRecordSortValues(left: unknown, right: unknown, direction: 1 | -1): number {
  const a = asDateTime(left);
  const b = asDateTime(right);
  const order = compareConsentTimes(a, b, "date-time");
  if (order !== undefined) {
    return direction * order;
  }
  // Core §8.12 keeps missing, null and invalid values after valid values in either direction.
  return Number(isConsentTimeValue(b, "date-time")) - Number(isConsentTimeValue(a, "date-time"));
}
