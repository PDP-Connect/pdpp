// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { object } from "./record-wire.ts";

export function matchesFreshnessMembership(freshness: unknown, authorized: readonly string[]): boolean {
  if (!Array.isArray(freshness)) {
    return false;
  }
  const remaining = new Set(authorized);
  for (const item of freshness) {
    const entry = object(item);
    if (
      typeof entry?.instance_id !== "string" ||
      Object.hasOwn(entry, "stream") ||
      !remaining.delete(entry.instance_id)
    ) {
      return false;
    }
  }
  return remaining.size === 0;
}
