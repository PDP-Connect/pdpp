// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Which client passes of the conforming self-test an actual fault turns into a failure.
//
//   node --import tsx scripts/client-fault-table.ts <runs-dir> > targets/self-test-client.faults.tsv
//
// `<runs-dir>` holds one directory per run, each with the assessment.json the suite wrote: `conforming`
// (`--target self-test-client`) and one directory per fault family (`--target self-test-client-faulty:<family>`).
// For every client record that passes on the conforming run, the table says whether any family makes that
// record FAIL, and which. A pass that no family turns into a failure reads "cannot fail": the suite has not
// shown that check can catch a defect, so it goes to review. `unrun-on` lists families under which the record
// stops being a pass without failing (a control no longer completes); that is not a catch.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AssessmentReport } from "../src/report/result.ts";

const runsDir = process.argv[2] ?? "";
if (!runsDir) {
  throw new Error("usage: client-fault-table.ts <runs-dir>");
}

interface Row {
  readonly cases: readonly string[];
  readonly verdict: string;
}
function records(dir: string): Map<string, Row> {
  const assessment: AssessmentReport = JSON.parse(readFileSync(join(runsDir, dir, "assessment.json"), "utf8"));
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

const conforming = records("conforming");
const families = readdirSync(runsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "conforming" && entry.name !== "all-faults")
  .map((entry) => entry.name)
  .toSorted();
const faulty = new Map(families.map((family) => [family, records(family)]));

const lines = ["record\tcases\tfails_on_a_fault\tfails_on\tunrun_on"];
for (const [id, row] of [...conforming].toSorted(([a], [b]) => a.localeCompare(b, "en"))) {
  if (row.verdict !== "pass") {
    continue;
  }
  const failing = families.filter((family) => faulty.get(family)?.get(id)?.verdict === "fail");
  const unrun = families.filter((family) => {
    const verdict = faulty.get(family)?.get(id)?.verdict;
    return verdict !== undefined && verdict !== "pass" && verdict !== "fail";
  });
  lines.push(
    [id, row.cases.join(";"), failing.length ? "yes" : "cannot fail", failing.join(";"), unrun.join(";")].join("\t")
  );
}
process.stdout.write(`${lines.join("\n")}\n`);
