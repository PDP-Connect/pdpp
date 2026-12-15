// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fault table of the client self-test: for each seeded defect, the one duty it breaks and every record it turns to a
// failure. A case decides a rule and its checklist companion together (7.3-8 and CL-13a read the same exchange), so a
// defect fails the whole set a case decides. The duty is the Core rule of that set, or the first record when the set holds
// no Core rule. The expected set is recorded, so a defect that fails one record more or fewer than before shows up.

import { CLIENT_FAULT_FAMILIES, CLIENT_SINGLE_DEFECTS } from "./self-test-client-faults.ts";

/** Verdict of each client record that has one, by record id. */
export type ClientVerdicts = ReadonlyMap<string, string>;

export interface FaultRow {
  readonly defect: string;
  readonly family: string;
  /** The one duty the defect breaks; empty when the defect fails no record. */
  readonly duty: string;
  readonly fails: readonly string[];
  /** Records that were a pass on the conforming client and are neither pass nor fail under this defect. */
  readonly unrun: readonly string[];
}

const CHECKLIST_ID = /^(CL|C\d|O\d|P\d|S\d+-)/;

export function dutyOf(fails: readonly string[]): string {
  const sorted = fails.toSorted((a, b) => a.localeCompare(b, "en"));
  return sorted.find((id) => !CHECKLIST_ID.test(id)) ?? sorted[0] ?? "";
}

function familyOf(defect: string): string {
  for (const [family, defects] of Object.entries(CLIENT_FAULT_FAMILIES) as [string, readonly string[]][]) {
    if (defects.includes(defect)) {
      return family;
    }
  }
  return "case-calibration";
}

export function faultRow(defect: string, clean: ClientVerdicts, faulty: ClientVerdicts): FaultRow {
  const fails: string[] = [];
  const unrun: string[] = [];
  for (const [id, verdict] of clean) {
    if (verdict !== "pass") {
      continue;
    }
    const under = faulty.get(id);
    if (under === "fail") {
      fails.push(id);
    } else if (under !== undefined && under !== "pass") {
      unrun.push(id);
    }
  }
  const sorted = fails.toSorted((a, b) => a.localeCompare(b, "en"));
  return {
    defect,
    family: familyOf(defect),
    duty: dutyOf(sorted),
    fails: sorted,
    unrun: unrun.toSorted((a, b) => a.localeCompare(b, "en")),
  };
}

export const FAULT_COLUMNS = ["defect", "family", "duty", "fails", "unrun"] as const;

export function faultsTsv(rows: readonly FaultRow[]): string {
  const lines = rows.map((row) =>
    [row.defect, row.family, row.duty || "(fails no record)", row.fails.join(" "), row.unrun.join(" ")].join("\t")
  );
  return `${[FAULT_COLUMNS.join("\t"), ...lines].join("\n")}\n`;
}

/** One line per record that passes on the conforming client: the defects that turn it to a failure. */
export function coverageTsv(rows: readonly FaultRow[], clean: ClientVerdicts): string {
  const lines = ["record\tfault_count\tfaults"];
  for (const [id, verdict] of [...clean].toSorted(([a], [b]) => a.localeCompare(b, "en"))) {
    if (verdict !== "pass") {
      continue;
    }
    const defects = rows.filter((row) => row.fails.includes(id)).map((row) => row.defect);
    lines.push([id, String(defects.length), defects.join(" ") || "(no fault)"].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

export function parseFaultsTsv(text: string): FaultRow[] {
  const [, ...lines] = text.trimEnd().split("\n");
  return lines.map((line) => {
    const [defect = "", family = "", duty = "", fails = "", unrun = ""] = line.split("\t");
    const split = (cell: string) => (cell ? cell.split(" ") : []);
    return { defect, family, duty: duty === "(fails no record)" ? "" : duty, fails: split(fails), unrun: split(unrun) };
  });
}

export const FAULT_DEFECTS: readonly string[] = CLIENT_SINGLE_DEFECTS;
