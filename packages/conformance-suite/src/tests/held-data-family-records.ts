// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which inventory records each held-data family case cites. The records themselves live in
// the Core inventory (`CORE_RECORDS`); nothing here restates Core text. A client item (`CL-`)
// is its own record. A Section 9 case row's required-outcome cell is split into one record per
// sentence (C4-1, C4-2 ...); a case cites exactly the sentences it observes.

import type { CaseRecords } from "../harness/runner.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { requirementRecord, requirementRecords } from "../requirements/records/index.ts";

/**
 * Case row → the client-role record of a table row whose required-outcome cell holds one client
 * sentence. A row with several client sentences has no entry: a case cites the cells it observes,
 * as `A+B`, so no case claims a sentence it does not test.
 */
export const HELD_DATA_ROWS = {
  "HD-P2": ["P2-3"],
  "HD-P3": ["P3-3"],
  "HD-P4": ["P4-1"],
  // CL-29: an independent recipient receives data only under a covering permission and valid authority. Each
  // of these cases attempts a disclosure with none and observes that nothing leaves.
  "HD-O1": ["O1-1", "CL-29"],
  "HD-O2": ["O2-1"],
  // CL-31a: no purpose, owner instruction, claim, positive assessment, erasure exception or read-token activity
  // confers disclosure authority. O3 holds a fresh assessment, an active token and an ended grant; O4 states a
  // purpose, a claim and an owner instruction; O9 cites the non-identifiability exception.
  "HD-O3": ["O3-1", "CL-29", "CL-31a"],
  "HD-O4": ["O4-1", "CL-29", "CL-31a"],
  "HD-O9": ["O9-1", "CL-29", "CL-31a"],
  "HD-O9a": ["O9a-2"],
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
 * Case-row cells of a client duty that no held-data case observes, each with the input the suite
 * lacks. The inventory holds each, so the report lists it Not verified and names this input. No
 * case cites one.
 */
export const HELD_DATA_UNOBSERVED_CELLS: Readonly<Record<string, string>> = {};

/**
 * Client items that no held-data case observes: internal practice, or an owner-facing display the
 * suite cannot reach. The inventory still holds each, so the report lists it Not verified and
 * names the missing input. A case never scores one, and no signed statement is implied here.
 */
export const HELD_DATA_UNOBSERVED_ITEMS: Readonly<Record<string, RequirementRecord>> = Object.fromEntries(
  ["CL-10c", "CL-17a", "CL-17b", "CL-17c", "CL-19a", "CL-19b"].map((id) => [id, requirementRecord(id)])
);
