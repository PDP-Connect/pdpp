// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `--cases`: the list of tests one group run executes, named as the evidence pack's receipts name them.

import { readFileSync } from "node:fs";
import type { GroupSelection } from "../suite.ts";

export interface ParsedGroup extends GroupSelection {
  /** The requested ids as given, without duplicates. */
  readonly ids: readonly string[];
}

/** A comma separated list, or `@path` to a file with one id per line (blank lines and `#` comments ignored). */
export function readGroupIds(value: string): readonly string[] {
  const raw = value.startsWith("@")
    ? readFileSync(value.slice(1), "utf8")
        .split("\n")
        .map((line) => line.replace(/#.*$/, ""))
    : value.split(",");
  return [...new Set(raw.map((id) => id.trim()).filter((id) => id !== ""))];
}

/** Sort ids into legacy and family tests. Unknown ids are returned for the usage error. */
export function selectGroup(
  ids: readonly string[],
  known: { readonly legacy: ReadonlySet<string>; readonly family: ReadonlySet<string> }
): { readonly group: ParsedGroup; readonly unknown: readonly string[] } {
  const legacy = new Set<string>();
  const family = new Set<string>();
  const unknown: string[] = [];
  for (const id of ids) {
    const kind = id.startsWith("legacy:") ? "legacy" : id.startsWith("family:") ? "family" : undefined;
    const caseId = kind ? id.slice(kind.length + 1) : "";
    if (kind && known[kind].has(caseId)) {
      (kind === "legacy" ? legacy : family).add(caseId);
    } else {
      unknown.push(id);
    }
  }
  return { group: { ids, legacy, family }, unknown };
}
