// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Which client passes of the conforming self-test an actual fault turns into a failure.
//
// Run from the package directory. The supplied directory holds the generated assessments.
//   node --import tsx scripts/client-fault-table.ts <runs-dir> [jobs] > targets/self-test-client.faults.tsv
//
// For every clean pass, list the individual defects that make it fail. A verdict that stops being
// a pass without failing (for example a control that no longer completes) goes in unrun_on.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AssessmentReport } from "../src/report/result.ts";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestClientAdapter } from "../src/targets/self-test-client.ts";
import { CLIENT_SINGLE_DEFECTS } from "../src/targets/self-test-client-faults.ts";

const [runsDir, jobsText = "1"] = process.argv.slice(2);
const jobs = Number(jobsText);
if (!runsDir || !Number.isSafeInteger(jobs) || jobs < 1) {
  throw new Error("usage: client-fault-table.ts <runs-dir> [jobs]");
}

async function run(dir: string, defect?: string) {
  const createClientTarget = () => new SelfTestClientAdapter(defect === undefined ? [] : [defect], defect);
  const { assessment } = await runAssessedSuite(createClientTarget(), ALL_CASES, { createClientTarget }, true);
  if (!assessment) {
    throw new Error(`The client self-test did not produce an assessment for ${dir}.`);
  }
  const work = join(runsDir, dir);
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "assessment.json"), `${JSON.stringify(assessment, null, 2)}\n`, { mode: 0o600 });
  return records(assessment);
}

interface Row {
  readonly cases: readonly string[];
  readonly verdict: string;
}
function records(assessment: AssessmentReport): Map<string, Row> {
  const rows = new Map<string, Row>();
  for (const row of assessment.records) {
    if (row.state === "selected") {
      rows.set(row.record.id, {
        verdict: row.verdict,
        cases: [...new Set(row.caseIds.map((id) => id.split("@")[0] ?? id))],
      });
    }
  }
  return rows;
}

const conforming = await run("conforming");
const defects = CLIENT_SINGLE_DEFECTS;
const faulty = new Map<string, ReturnType<typeof records>>();
async function recordFault(defect: string) {
  try {
    faulty.set(defect, await run(defect, defect));
  } catch (error) {
    console.error(`Unable to assess ${defect}:`, error);
  }
}
for (let start = 0; start < defects.length; start += jobs) {
  // biome-ignore lint/performance/noAwaitInLoops: bound the number of simultaneous client targets.
  await Promise.all(defects.slice(start, start + jobs).map(recordFault));
}
if (faulty.size !== defects.length) {
  throw new Error(`${defects.length - faulty.size} single-defect runs did not produce an assessment.`);
}

const lines = ["record\tcases\tfails_on_a_fault\tfails_on\tunrun_on"];
for (const [id, row] of [...conforming].toSorted(([a], [b]) => a.localeCompare(b, "en"))) {
  if (row.verdict !== "pass") {
    continue;
  }
  const failing = defects.filter((defect) => faulty.get(defect)?.get(id)?.verdict === "fail");
  const unrun = defects.filter((defect) => {
    const verdict = faulty.get(defect)?.get(id)?.verdict;
    return verdict !== undefined && verdict !== "pass" && verdict !== "fail";
  });
  lines.push(
    [id, row.cases.join(";"), failing.length ? "yes" : "cannot fail", failing.join(";"), unrun.join(";")].join("\t")
  );
}
process.stdout.write(`${lines.join("\n")}\n`);
