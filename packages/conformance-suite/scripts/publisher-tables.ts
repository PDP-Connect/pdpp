// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Run every publisher and runtime reference and its twins, and write the three tables.
//
//   node --import tsx scripts/publisher-tables.ts
//
// Writes targets/publisher-reference.{results,faults,fault-coverage}.tsv. Every reference is a few milliseconds of
// in-process work, so the whole table is one run. Refuses to write when a twin fails a different set than it declares.
import { writeFileSync } from "node:fs";
import {
  countFaults,
  faultMismatches,
  publisherCoverageTsv,
  publisherFaultRows,
  publisherFaultsTsv,
} from "../src/publisher/fault-table.ts";
import {
  classifyPublisherRecords,
  countPublisherBuckets,
  publisherResultsTsv,
  statementListRemovals,
} from "../src/publisher/records.ts";
import { observeAll, referenceBreaks } from "../src/publisher/run.ts";

const observations = await observeAll();
const faults = publisherFaultRows(observations, referenceBreaks());
const mismatches = faultMismatches(faults);
if (mismatches.length) {
  throw new Error(`Twins fail a different set than they declare:\n${mismatches.join("\n")}`);
}
const rows = classifyPublisherRecords(observations);
const out = (name: string) => new URL(`../targets/publisher-reference.${name}.tsv`, import.meta.url);
writeFileSync(out("results"), publisherResultsTsv(rows));
writeFileSync(out("faults"), publisherFaultsTsv(faults));
writeFileSync(out("fault-coverage"), publisherCoverageTsv(faults, rows));
console.error(
  JSON.stringify({
    records: rows.length,
    ...countPublisherBuckets(rows),
    ...countFaults(faults),
    statementListRemovals: statementListRemovals(rows),
  })
);
