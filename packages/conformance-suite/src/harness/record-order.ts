// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConsentTimeFormat } from "../source/consent-time.ts";
import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";

export function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a, (character) => character.codePointAt(0) ?? 0);
  const right = Array.from(b, (character) => character.codePointAt(0) ?? 0);
  const firstDifference = left.findIndex((value, index) => index < right.length && value !== right[index]);
  return firstDifference === -1
    ? left.length - right.length
    : (left[firstDifference] ?? 0) - (right[firstDifference] ?? 0);
}

export function compareRecordSortValues(
  left: unknown,
  right: unknown,
  direction: 1 | -1,
  format: ConsentTimeFormat
): number {
  const order = compareConsentTimes(left, right, format);
  if (order !== undefined) {
    return direction * order;
  }
  // Core §8.12 keeps missing, null and invalid values after valid values in either direction.
  return Number(isConsentTimeValue(right, format)) - Number(isConsentTimeValue(left, format));
}
