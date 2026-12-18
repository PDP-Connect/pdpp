// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Release gate (Rule 9): list every record a suite release leaves undecided for a reason the suite owns.
// Report only: exit 0 whatever the list holds. Pass --enforce to exit 1 when the list is not empty.
//
//   node --import tsx scripts/release-gate.ts <assessment.json> [--self-test] [--enforce] [--json]
import { readFileSync } from "node:fs";
import { releaseGatePasses, suiteOwnedGaps } from "../src/report/release-gate.ts";
import type { AssessmentReport } from "../src/report/result.ts";

const args = process.argv.slice(2);
const path = args.find((arg) => !arg.startsWith("--"));
if (!path) {
  throw new Error("usage: release-gate.ts <assessment.json> [--self-test] [--enforce] [--json]");
}
const assessment: AssessmentReport = JSON.parse(readFileSync(path, "utf8"));
const gaps = suiteOwnedGaps(assessment, { selfTest: args.includes("--self-test") });

if (args.includes("--json")) {
  process.stdout.write(`${JSON.stringify(gaps, null, 2)}\n`);
} else {
  const byReason = new Map<string, number>();
  for (const { reason } of gaps) {
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
  }
  process.stdout.write(
    `Release gate: ${gaps.length} in-scope records are undecided for a reason the suite owns (${[...byReason].map(([reason, count]) => `${reason} ${count}`).join(", ") || "none"}).\n`
  );
  for (const { recordId, level, outcome, reason, detail } of gaps) {
    process.stdout.write(
      `${reason}\t${recordId}\t${level}\t${outcome}\t${detail.replace(/\s+/gu, " ").slice(0, 200)}\n`
    );
  }
}
process.exitCode = args.includes("--enforce") && !releaseGatePasses(gaps) ? 1 : 0;
