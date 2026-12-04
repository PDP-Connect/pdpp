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
  "HD-O1": ["O1-1"],
  "HD-O2": ["O2-1"],
  "HD-O3": ["O3-1"],
  "HD-O4": ["O4-1"],
  "HD-O9": ["O9-1"],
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
export const HELD_DATA_UNOBSERVED_CELLS: Readonly<Record<string, string>> = {
  "C4-3":
    "A client `received` lifecycle report carrying the first receipt time q: the held-data deployment's report transport carries `retained` and `completed` reports only, so no case reads a `received` report.",
  "O5-1":
    "A client that classifies a processor arrangement as independent disclosure: the O5 case reports Not verified, not Fail, when its processor control delivery is refused, so a misclassifying client is never scored.",
  "O5-2":
    "The erasure deadlines a client relays to a party acting for it in the O5 arrangement: the O5 case delivers no erasure instruction (the C8 relay cases observe the relay under C8-1).",
};

/**
 * Client items that no held-data case observes: internal practice, or an owner-facing display the
 * suite cannot reach. The inventory still holds each, so the report lists it Not verified and
 * names the missing input. A case never scores one, and no signed statement is implied here.
 */
export const HELD_DATA_UNOBSERVED_ITEMS: Readonly<Record<string, RequirementRecord>> = Object.fromEntries(
  ["CL-10c", "CL-17a", "CL-17b", "CL-17c", "CL-19a", "CL-19b", "CL-25a"].map((id) => [id, requirementRecord(id)])
);

/**
 * Core retention sentences (Section 7, lines 1847 and 1849) whose records name a signed statement
 * as their evidence method, so no case can score them. Held-data cases already observe the same
 * behavior under CL-6a, CL-6b and C6-4 (the case named for each); a records owner decides whether
 * these records become isolated-control, after which each case cites its record. Until then the
 * report lists each Not verified and asks for the statement.
 */
export const HELD_DATA_SIGNED_STATEMENT_RECORDS: Readonly<
  Record<string, { readonly input: string; readonly observedBy: string }>
> = {
  "7.24-4": {
    input: "A signed statement that the client treats a `max_duration` other than `PnD` as an already-reached ceiling.",
    observedBy: "CL-23/invalid-retention-duration-is-already-due",
  },
  "7.24-5": {
    input: "A signed statement that the client completes `on_expiry` at each record's ceiling with no grace period.",
    observedBy: "CL-6/C6-retention-from-first-acquisition",
  },
  "7.24-6": {
    input: "A signed statement that the client deletes by the ceiling any data it cannot qualifyingly anonymize.",
    observedBy: "CL-23/C6-owner-hash-is-identifiable",
  },
};
