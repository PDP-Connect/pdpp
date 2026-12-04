// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which inventory records each held-data family case cites. The records themselves live in
// the Core inventory (`CORE_RECORDS`); nothing here restates Core text. A client item (`CL-`)
// is its own record. A Section 9 case row (`HD-`) is a table row whose required-outcome cell the
// inventory splits into one record per sentence; a row case cites the client's sentences.

import type { CaseRecords } from "../harness/runner.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { requirementRecord, requirementRecords } from "../requirements/records/index.ts";

/** Case row → the client-role records of its required-outcome cell. The first keys the row's fault. */
export const HELD_DATA_ROWS = {
  "HD-P2": ["P2-3"],
  "HD-P3": ["P3-3"],
  "HD-P4": ["P4-1"],
  "HD-C1": ["C1-1", "C1-2", "C1-3", "C1-4", "C1-5"],
  "HD-C1a": ["C1a-1", "C1a-2", "C1a-4", "C1a-5"],
  "HD-C2": ["C2-1", "C2-4", "C2-5", "C2-6"],
  "HD-C4": ["C4-1", "C4-2", "C4-3"],
  "HD-C5a": ["C5a-1", "C5a-2"],
  "HD-C6": ["C6-1", "C6-2", "C6-3", "C6-4"],
  "HD-C8": ["C8-1", "C8-2", "C8-3"],
  "HD-C9": ["C9-1", "C9-2", "C9-3", "C9-7"],
  "HD-O1": ["O1-1"],
  "HD-O2": ["O2-1"],
  "HD-O3": ["O3-1"],
  "HD-O4": ["O4-1"],
  "HD-O5": ["O5-1", "O5-2", "O5-3"],
  "HD-O8": ["O8-1", "O8-2"],
  "HD-O9": ["O9-1"],
  "HD-O9a": ["O9a-2"],
  "HD-O10": ["O10-1", "O10-2"],
  // Legacy client cases that observe one Core sentence the inventory splits per member.
  "4.11-3": ["4.11-3a", "4.11-3b"],
} as const satisfies Record<string, readonly [string, ...string[]]>;

export type HeldDataRow = keyof typeof HELD_DATA_ROWS;

/** A binding label: a Section 9 client item id, `A+B` for the cells one case observes, or a case row. */
export type HeldDataLabel = HeldDataRow | (string & {});

export function heldDataRecords(label: HeldDataLabel): CaseRecords {
  const row = (HELD_DATA_ROWS as Record<string, readonly [string, ...string[]]>)[label];
  return requirementRecords(row ?? (label.split("+") as [string, ...string[]]));
}

/**
 * Client items that no held-data case observes: internal practice, or an owner-facing display the
 * suite cannot reach. The inventory still holds each, so the report lists it Not verified and
 * names the missing input. A case never scores one, and no signed statement is implied here.
 */
export const HELD_DATA_UNOBSERVED_ITEMS: Readonly<Record<string, RequirementRecord>> = Object.fromEntries(
  ["CL-10c", "CL-17a", "CL-17b", "CL-17c", "CL-19a", "CL-19b", "CL-25a"].map((id) => [id, requirementRecord(id)])
);
