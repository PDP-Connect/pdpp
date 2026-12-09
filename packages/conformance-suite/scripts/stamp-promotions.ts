// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Adds reviewerFamily, makerFamily, sourceHash and sourceHashScope to every promotion row missing them.
//   node --import tsx scripts/stamp-promotions.ts <promoted.json> <rid-worker.json> [--suite DIR]
// reviewerFamily comes from the review job id at the end of "reviewer", looked up in the rid-worker map
// ({jobId: "muse"|"dot"}). makerFamily is "claude" (every test touched by this program's lanes). The hash is
// computed against the suite tree (default: this package) by test-source-hash.ts. Rows already complete are
// left alone; a row whose job id is not in the map is reported and left without reviewerFamily.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { hashCases } from "./test-source-hash.ts";

type Row = Record<string, unknown> & { test: string; reviewer: string };

const args = process.argv.slice(2);
const suiteAt = args.indexOf("--suite");
const suite = suiteAt === -1 ? join(import.meta.dirname, "..") : resolve(args[suiteAt + 1] ?? ".");
const [promotedPath, mapPath] = args.filter((a, i) => a !== "--suite" && args[i - 1] !== "--suite");
if (promotedPath === undefined || mapPath === undefined) {
  process.stderr.write("usage: node --import tsx scripts/stamp-promotions.ts <promoted.json> <rid-worker.json> [--suite DIR]\n");
  process.exit(2);
}
const rows = JSON.parse(readFileSync(promotedPath, "utf8")) as Row[];
const workers = JSON.parse(readFileSync(mapPath, "utf8")) as Record<string, string>;

const needHash = rows.filter((r) => typeof r.sourceHash !== "string" || typeof r.sourceHashScope !== "string");
const hashes = hashCases(suite, needHash.map((r) => r.test));
const problems: string[] = [];
for (const row of rows) {
  if (typeof row.makerFamily !== "string") {
    row.makerFamily = "claude";
  }
  if (typeof row.reviewerFamily !== "string") {
    const job = row.reviewer.trim().split(/\s+/u).at(-1) ?? "";
    const family = workers[job];
    if (family === "muse" || family === "dot") {
      row.reviewerFamily = family;
    } else {
      problems.push(`${row.test}: review job "${job}" is not in the map`);
    }
  }
  const h = hashes[row.test];
  if (h !== undefined) {
    if (h.hash === null) {
      problems.push(`${row.test}: no source found in the suite`);
    } else {
      row.sourceHash = h.hash;
      row.sourceHashScope = h.scope;
    }
  }
}
writeFileSync(promotedPath, `${JSON.stringify(rows, null, 2)}\n`);
console.log(`stamped ${rows.length} rows (${needHash.length} hashed); ${problems.length} problems`);
for (const p of problems) {
  console.log(`  ${p}`);
}
process.exitCode = problems.length > 0 ? 1 : 0;
