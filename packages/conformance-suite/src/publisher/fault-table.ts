// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fault table of the publisher and runtime reference targets: for each seeded twin, the one duty it was written to
// break and every record it turns to a failure. A check decides several records together (the runtime envelope check
// reads one document for four rules), so a twin can fail more than the duty it targets; the table records the exact set,
// and a twin that fails one record more or fewer than declared shows up as a mismatch.

import { declaredRecords, referenceVerdicts, type PublisherRecordRow } from "./records.ts";
import type { ExpectedDocument } from "./run.ts";

export interface PublisherFaultRow {
  /** The records the twin declares it breaks (`referenceBreaks`), as record ids. */
  readonly declared: readonly string[];
  /** The one duty the twin targets: the first declared record. */
  readonly duty: string;
  /** Every record some check of the twin fails. */
  readonly fails: readonly string[];
  readonly fault: string;
  readonly role: string;
}

const roleOf = (key: string): string => {
  const target = key.split("/")[0] ?? key;
  if (target.startsWith("runtime-")) {
    return "collection-runtime";
  }
  if (target.startsWith("report-")) {
    return "conformance-report-publisher";
  }
  if (target === "registry-entry") {
    return "registry-maintainer";
  }
  return "profile-publisher";
};

export function publisherFaultRows(
  observations: Readonly<Record<string, ExpectedDocument>>,
  breaks: Readonly<Record<string, readonly string[]>>
): PublisherFaultRow[] {
  const verdicts = referenceVerdicts(observations);
  const rows: PublisherFaultRow[] = [];
  for (const [fault, records] of verdicts) {
    if (fault.endsWith("/conforming")) {
      continue;
    }
    const declared = declaredRecords(fault, breaks[fault] ?? []);
    rows.push({
      fault,
      role: roleOf(fault),
      duty: declared[0] ?? "",
      declared,
      fails: [...records].filter(([, status]) => status === "fail").map(([id]) => id).sort(),
    });
  }
  return rows.sort((a, b) => a.fault.localeCompare(b.fault));
}

/** A twin whose failing set differs from what it declares. The tables are published only when this is empty. */
export function faultMismatches(rows: readonly PublisherFaultRow[]): string[] {
  return rows
    .filter((row) => row.declared.join(" ") !== row.fails.join(" "))
    .map((row) => `${row.fault}: declares [${row.declared.join(", ")}], fails [${row.fails.join(", ")}]`);
}

export const PUBLISHER_FAULT_COLUMNS = ["fault", "role", "duty", "fails_count", "fails"] as const;

export function publisherFaultsTsv(rows: readonly PublisherFaultRow[]): string {
  const lines = rows.map((row) =>
    [row.fault, row.role, row.duty || "(declares nothing)", String(row.fails.length), row.fails.join(" ")].join("\t")
  );
  return `${[PUBLISHER_FAULT_COLUMNS.join("\t"), ...lines].join("\n")}\n`;
}

/** One line per record a conforming reference passes or a twin fails: the twins that fail it. */
export function publisherCoverageTsv(rows: readonly PublisherFaultRow[], records: readonly PublisherRecordRow[]): string {
  const lines = ["record\tbucket\tfault_count\tfaults"];
  for (const record of records) {
    if (record.verdict !== "pass" && !record.faults.length) {
      continue;
    }
    lines.push(
      [
        record.id,
        record.bucket,
        String(record.faults.length),
        record.faults.join(" ") || "(no fault)",
      ].join("\t")
    );
  }
  return `${lines.join("\n")}\n`;
}

export interface FaultCounts {
  readonly exactlyOne: number;
  readonly failNothing: number;
  readonly faults: number;
  readonly moreThanOne: number;
}

export function countFaults(rows: readonly PublisherFaultRow[]): FaultCounts {
  return {
    faults: rows.length,
    exactlyOne: rows.filter((row) => row.fails.length === 1).length,
    moreThanOne: rows.filter((row) => row.fails.length > 1).length,
    failNothing: rows.filter((row) => row.fails.length === 0).length,
  };
}
