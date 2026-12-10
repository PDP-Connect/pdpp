// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

const VERDICT_NAMES = new Set(["stale", "is_stale", "isstale", "staleness", "staleness_verdict", "freshness_status", "verdict"]);
const VERDICT_VALUES = new Set(["fresh", "stale"]);

/** Recognize actual freshness decisions without treating a new metadata member as a verdict. */
export function freshnessVerdictMembers(value: Readonly<Record<string, unknown>>): readonly string[] {
  return Object.entries(value).flatMap(([name, member]) => {
    const key = name.toLowerCase().replaceAll("-", "_");
    const explicit = VERDICT_NAMES.has(key) && member !== null && member !== undefined;
    const statusVerdict = key === "status" && typeof member === "string" && VERDICT_VALUES.has(member.toLowerCase());
    return explicit || statusVerdict ? [name] : [];
  });
}
