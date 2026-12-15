// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The result for every client record on the conforming reference client, one row each.
//
//   Needs targets/self-test-client.fault-coverage.tsv (scripts/client-fault-table.ts writes it first).
//   node --import tsx scripts/client-record-results.ts > targets/self-test-client.results.tsv
//
// Prints the TSV on stdout and the bucket counts on stderr.
import { readFileSync } from "node:fs";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestClientAdapter } from "../src/targets/self-test-client.ts";
import {
  classifyClientRecords,
  clientResultsTsv,
  countClientBuckets,
  faultCoveredIds,
} from "../src/targets/self-test-client-results.ts";

const createClientTarget = () => new SelfTestClientAdapter();
const { assessment } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget }, true);
if (!assessment) {
  throw new Error("The client self-test did not produce an assessment.");
}
const rows = classifyClientRecords(
  assessment,
  faultCoveredIds(readFileSync(new URL("../targets/self-test-client.fault-coverage.tsv", import.meta.url), "utf8"))
);
process.stdout.write(clientResultsTsv(rows));
console.error(JSON.stringify({ records: rows.length, ...countClientBuckets(rows) }));
