// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Every duty in locked Core, one record per duty atom, in Core order. `text` uses plain-text
// quote normalization: source Markdown emphasis delimiters (`**`) are omitted without changing words.

import type { RequirementRecord } from "../catalog.ts";
import { SEC3TO4_RECORDS } from "./sec3to4.ts";
import { SEC5TO6_RECORDS } from "./sec5to6.ts";
import { SEC7_RECORDS } from "./sec7.ts";
import { SEC8_RECORDS } from "./sec8.ts";
import { SEC9TO13_RECORDS } from "./sec9to13.ts";

export const CORE_RECORDS: readonly RequirementRecord[] = [
  ...SEC3TO4_RECORDS,
  ...SEC5TO6_RECORDS,
  ...SEC7_RECORDS,
  ...SEC8_RECORDS,
  ...SEC9TO13_RECORDS,
];

const RECORDS_BY_ID: ReadonlyMap<string, RequirementRecord> = new Map(
  CORE_RECORDS.map((record) => [record.id, record])
);

/** The inventory's record for an id. A family case takes its requirement from here, never restates it. */
export function requirementRecord(id: string): RequirementRecord {
  const record = RECORDS_BY_ID.get(id);
  if (!record) {
    throw new Error(`No Core record has id "${id}".`);
  }
  return record;
}

const LEGACY_RECORD_GROUPS: ReadonlyMap<string, readonly string[]> = new Map([["4.3-6", ["4.3-6a", "4.3-6b"]]]);

/** The inventory's records for a case's citation list, expanding legacy family slugs. */
export function requirementRecords(
  ids: readonly [string, ...string[]]
): readonly [RequirementRecord, ...RequirementRecord[]] {
  const expandedIds = ids.flatMap((id) => LEGACY_RECORD_GROUPS.get(id) ?? [id]);
  if (new Set(expandedIds).size !== expandedIds.length) {
    throw new Error(`A case cites a record twice: ${expandedIds.join(", ")}.`);
  }
  const [first, ...rest] = expandedIds;
  if (!first) {
    throw new Error("A case must cite at least one Core record.");
  }
  return [requirementRecord(first), ...rest.map(requirementRecord)];
}
