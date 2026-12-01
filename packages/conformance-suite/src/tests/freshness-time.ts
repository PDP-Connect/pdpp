// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { parseRfc3339Instant } from "../source/consent-time.ts";
import { object } from "./record-wire.ts";

const NONZERO_DIGIT = /[1-9]/u;

export function advertisedGranularity(metadata: unknown): number | undefined {
  const value = object(metadata)?.pdpp_freshness_granularity_seconds;
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

export function wholeUnixSecond(value: unknown): number | undefined {
  const instant = typeof value === "string" ? parseRfc3339Instant(value) : undefined;
  if (instant && !instant.leap && !NONZERO_DIGIT.test(instant.fraction)) {
    return instant.unixMillis / 1000;
  }
  return undefined;
}
