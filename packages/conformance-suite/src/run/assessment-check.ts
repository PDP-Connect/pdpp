// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the run command accepts as measured. The suite executor's command line writes `assessment.json`, and the target
// module it loads is code the product's team supplies, running in that command line. So the file is a claim, not a
// measurement, until the run command has checked it against things only the suite itself holds:
//
//   schema   the file validates against schema/assessment-3.schema.json;
//   digest   the suite identity in it is this checkout's (revision and clean/dirty), the Core text digest in it is the one
//            this suite pins and the shipped text still hashes to it, its counts equal the counts of its own rows, and its
//            exit code is one the command line that wrote it can exit with (its exit also counts the diagnostic report);
//   origin   the rows are exactly the suite's own record catalogue (each record once, with its own text, level and role),
//            every case named in a row is a case this suite has, and a row that says Pass, Warning or Fail names one.
//
// A file that fails any of these is refused, and the refusal is a failed run, never a "not run" record. What this does not
// prove: that a case named in a Pass row ran against the product and saw what the row says. A target module that writes a
// complete, consistent file of its own passes these checks. The contract asks for the suite to build the target from the
// contract's files (so no product code runs in the suite's process); docs/run-command.md states this limit.

import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { requirementRecordKey, suiteCaseIds } from "./catalog-view.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import { SPEC_SOURCE } from "../requirements/catalog.ts";
import { readSpecText } from "../report/requirements.ts";
import { combineExitCodes, countRecords, type RecordResult } from "../report/result.ts";
import type { SuiteRevision } from "../suite-revision.ts";
import { type RecordRow, rowsFromAssessment } from "./result-folder.ts";

const SCHEMA = new URL("../../schema/assessment-3.schema.json", import.meta.url);
const SUITE_NAME = "pdpp-conformance-suite";
const DECIDING = new Set(["pass", "warning", "fail"]);

export interface AssessmentExpectations {
  /** The exit of the command line that wrote the file. */
  readonly exit: number;
  readonly revision: SuiteRevision;
  /**
   * The run measured only the cases it selected (a partial run, as each shard of a sharded run is). Its assessment then
   * has rows only for the records those cases touch; a record with no row is not measured by this run, never passed.
   * Every row it does have is checked as strictly as in a full run.
   */
  readonly partial?: boolean;
}

export interface Checked {
  /** What the run command checked, in words, for the manifest. */
  readonly checks: readonly string[];
  readonly rows: RecordRow[];
}

/** Every problem found, or the rows. Never partial: one problem refuses the whole file. */
export async function checkAssessment(raw: unknown, expect: AssessmentExpectations): Promise<{ readonly problems: string[] } | Checked> {
  const problems: string[] = [];
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(JSON.parse(readFileSync(SCHEMA, "utf8")) as object);
  if (!validate(raw)) {
    const first = (validate.errors ?? []).slice(0, 3).map((error) => `${error.instancePath || "/"} ${error.message ?? "is wrong"}`);
    return { problems: [`the assessment does not match schema/assessment-3.schema.json: ${first.join("; ")}`] };
  }
  const assessment = raw as {
    counts: unknown;
    exitCode: number;
    records: { caseIds?: string[]; record: { id: string; role: string }; state: string; verdict?: string }[];
    spec: { sha256?: string };
    suite?: { dirty?: boolean | null; name?: string; revision?: string | null };
  };

  // digest: the suite that ran, the text it ran against.
  if (assessment.suite?.name !== SUITE_NAME) {
    problems.push(`the assessment names the suite ${JSON.stringify(assessment.suite?.name)}, not ${SUITE_NAME}`);
  }
  if (assessment.suite?.revision !== expect.revision.revision || assessment.suite?.dirty !== expect.revision.dirty) {
    problems.push(
      `the assessment was written by suite revision ${assessment.suite?.revision} (changed: ${assessment.suite?.dirty}), but this run uses ${expect.revision.revision} (changed: ${expect.revision.dirty})`
    );
  }
  try {
    readSpecText();
  } catch (error) {
    problems.push(`the Core text shipped with this suite does not match its pinned digest: ${(error as Error).message}`);
  }
  if (assessment.spec?.sha256 !== SPEC_SOURCE.sha256) {
    problems.push("the assessment's Core text digest is not the one this suite pins");
  }
  // The command line's exit also counts its diagnostic report (combineExitCodes): a case outside every Core record can fail
  // it while the assessment says 2. Refused: an exit no diagnostic result could produce from this assessment's.
  if (![0, 1, 2].some((legacy) => combineExitCodes(legacy, assessment.exitCode) === expect.exit)) {
    problems.push(`the assessment says exit ${assessment.exitCode}, but the command line that wrote it exited ${expect.exit}`);
  }

  // origin: the rows are the suite's own catalogue.
  const catalogue = new Map(CORE_RECORDS.map((record) => [requirementRecordKey(record.role, record.id), record]));
  const seen = new Set<string>();
  for (const [index, row] of assessment.records.entries()) {
    const key = requirementRecordKey(row.record.role, row.record.id);
    const own = catalogue.get(key);
    if (!own) {
      problems.push(`row ${index} is for ${row.record.role} ${row.record.id}, which is not a record of this suite's catalogue`);
      continue;
    }
    if (seen.has(key)) {
      problems.push(`the record ${row.record.role} ${row.record.id} appears twice`);
    }
    seen.add(key);
    if (!sameRecord(row.record, own)) {
      problems.push(`the record ${row.record.role} ${row.record.id} is not worded as in this suite's catalogue`);
    }
  }
  if (!expect.partial) {
    for (const [key, own] of catalogue) {
      if (!seen.has(key)) {
        problems.push(`the catalogue record ${own.role} ${own.id} has no row`);
      }
    }
  }
  const known = await suiteCaseIds();
  for (const row of assessment.records) {
    for (const caseId of row.caseIds ?? []) {
      const at = caseId.lastIndexOf("@");
      if (!(known.has(caseId) || known.has(at >= 0 ? caseId.slice(0, at) : caseId))) {
        problems.push(`the record ${row.record.id} names the case ${caseId}, which this suite does not have`);
      }
    }
    if (row.state === "selected" && DECIDING.has(row.verdict ?? "") && (row.caseIds ?? []).length === 0) {
      problems.push(`the record ${row.record.id} says ${row.verdict} and names no case that decided it`);
    }
  }
  if (JSON.stringify(countRecords(assessment.records as unknown as RecordResult[])) !== JSON.stringify(assessment.counts)) {
    problems.push("the counts in the assessment are not the counts of its own rows");
  }
  if (problems.length > 0) {
    return { problems: problems.slice(0, 12).concat(problems.length > 12 ? [`and ${problems.length - 12} more`] : []) };
  }
  return {
    rows: rowsFromAssessment(assessment as never),
    checks: [
      "schema: schema/assessment-3.schema.json",
      `digest: suite revision ${expect.revision.revision}, Core text ${SPEC_SOURCE.sha256.slice(0, 12)}, counts recomputed from the rows, exit one the command line can produce from it`,
      `origin: ${CORE_RECORDS.length} catalogue records, each once and as worded here; every named case is a case of this suite`,
    ],
  };
}

/** The same record text, whatever the key order of the file. */
function sameRecord(given: object, own: object): boolean {
  const norm = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(norm)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value as Record<string, unknown>)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, item]) => [key, norm(item)])
          )
        : value;
  return JSON.stringify(norm(given)) === JSON.stringify(norm(own));
}
