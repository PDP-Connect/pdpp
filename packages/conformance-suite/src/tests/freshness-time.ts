// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { parseRfc3339Instant } from "../source/consent-time.ts";
import { object } from "./record-wire.ts";

const NONZERO_DIGIT = /[1-9]/u;

/**
 * The granularity a server advertises, when it can serve as a window: a positive safe integer.
 * Zero, a negative value or a magnitude no exact arithmetic can hold is not a window, so a caller
 * that divides by it or takes a remainder never works from NaN or a negative interval.
 */
export function advertisedGranularity(metadata: unknown): number | undefined {
  const value = object(metadata)?.pdpp_freshness_granularity_seconds;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function wholeUnixSecond(value: unknown): number | undefined {
  const instant = typeof value === "string" ? parseRfc3339Instant(value) : undefined;
  if (instant && !instant.leap && !NONZERO_DIGIT.test(instant.fraction)) {
    return instant.unixMillis / 1000;
  }
  return undefined;
}
