// What the run command accepts as measured. The suite executor's child writes assessment.json, and the target module it loads
// is the product team's code. So the file is a claim until the run command has checked it against what the suite itself holds:
// its schema, its digests (suite revision, Core text, counts, exit code) and its origin (the rows are the suite's own record
// catalogue and name only cases the suite has). Anything else is refused, and a refusal is a failed run, never "not run".

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { countRecords, type RecordResult } from "../src/report/result.ts";
import { checkAssessment } from "../src/run/assessment-check.ts";
import { CATALOGUE_SIZE } from "../src/run/catalog-view.ts";
import type { Executor } from "../src/run/executor.ts";
import { joinFolders } from "../src/run/flip-runtool-measure.ts";
import { EXIT } from "../src/run/lifecycle.ts";
import { main } from "../src/run/main.ts";
import { recordsDocument, rowsFromAssessment } from "../src/run/result-folder.ts";
import { Root } from "../src/run/safe-remove.ts";
import { suiteExecutor } from "../src/run/suite-executor.ts";
import { ALL_CASES } from "../src/suite.ts";
import { readSuiteRevision } from "../src/suite-revision.ts";
import { fixtureProduct, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

const sandbox = Root.make("pdpp-test-");
after(() => {
  sandbox.dispose();
  removeFixtureRoots();
});

const revision = readSuiteRevision();
const KNOWN_CASE = ALL_CASES[0]?.caseId ?? "";

type Doc = Record<string, any>;

/** An assessment the suite would accept: the whole catalogue, one record passing on a case the suite has, the rest uncovered. */
function valid(edit: (doc: Doc) => void = () => undefined, exitCode = 2): Doc {
  const records = CORE_RECORDS.map((record, index) =>
    index === 0
      ? { state: "selected", record, caseIds: [KNOWN_CASE], verdict: "pass", reasons: [], evidenceMode: "observed" }
      : { state: "uncovered", record, caseIds: [], why: "permission", text: "A permission: no target can fail it." }
  );
  const doc: Doc = {
    assessmentVersion: "3",
    subject: { id: `sha256:${"1".repeat(64)}`, version: `sha256:${"2".repeat(64)}`, limits: [] },
    suite: { name: "pdpp-conformance-suite", version: "0.2.0", revision: revision.revision, dirty: revision.dirty },
    spec: { document: "PDPP Core", version: "locked text", section: "9", path: "spec/spec-core.md", revision: "r", sha256: SPEC_SOURCE.sha256 },
    required: [],
    should: [],
    may: [],
    signedStatements: [],
    records,
    counts: countRecords(records as unknown as RecordResult[]),
    exitCode,
  };
  edit(doc);
  return doc;
}
function joinPart(
  select: string,
  index: number,
  verdict: "pass" | "fail",
  screened = false,
  suite = revision,
  runExit = verdict === "fail" ? 1 : 2
): string {
  const { root } = fixtureProduct();
  const dir = join(root, "out");
  mkdirSync(join(dir, "executor"), { recursive: true });
  const doc = valid((report) => {
    report.suite = { ...report.suite, ...suite };
    const observed = {
      state: "selected", record: CORE_RECORDS[index], caseIds: [KNOWN_CASE], verdict, evidenceMode: "observed",
      reasons: verdict === "fail" ? [{ code: "violation", text: "fixture failure" }] : [],
    };
    report.records[0] = { state: "uncovered", record: CORE_RECORDS[0], caseIds: [], why: "permission", text: "Fixture placeholder." };
    report.records[index] = observed;
    if (screened) {
      const record = CORE_RECORDS[2];
      assert.ok(record);
      report.records[2] = {
        state: "selected", record, caseIds: [], verdict: "not-run", evidenceMode: "attested",
        reasons: [{ code: "input:statement-list", text: "A screened statement fills this slot." }],
      };
      report.slots = [{ requirementId: record.id, caseId: `statement-slot:${record.id}`, label: "Attested — reviewed" }];
    }
    report.counts = countRecords(report.records);
  }, verdict === "fail" ? 1 : 2);
  writeFileSync(join(dir, "executor", "assessment.json"), JSON.stringify(doc));
  writeFileSync(join(dir, "executor", "suite.stderr"), "private fixture log");
  writeFileSync(join(dir, "records.json"), JSON.stringify(recordsDocument(rowsFromAssessment({ records: doc.records }))));
  writeFileSync(join(dir, "run.json"), JSON.stringify({
    format: "pdpp-run/1", status: "complete", executor: "suite", suite, partial: true, select: [select],
    subject: { id: "run-fixture-product" }, digests: { parameters: "p", declaration: "d" }, exit: runExit,
    cleanup: { ok: true }, fence: { kept: ["private fixture path"] },
  }));
  return dir;
}

test("run join folds disjoint assessments, retains a screened slot and writes only the shared results", async () => {
  const a = joinPart("left", 0, "pass", true);
  const b = joinPart("right", 1, "pass");
  const out = join(fixtureProduct().root, "joined");
  assert.equal(await main(["run", "join", "--out", out, a, b]), 2);
  const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
  assert.deepEqual(run.select, ["left", "right"]);
  assert.equal(run.fence, undefined);
  assert.deepEqual(readdirSync(out).sort(), ["assessment.json", "assessment.md", "records.json", "run.json"]);
  const doc = JSON.parse(readFileSync(join(out, "assessment.json"), "utf8"));
  assert.ok("rows" in (await checkAssessment(doc, { exit: run.exit, revision })));
  assert.equal(doc.counts.records, CORE_RECORDS.length);
  assert.equal(doc.counts.selected.pass, 2);
  assert.equal(doc.counts.byEvidenceMode.attested, 1);
  assert.equal(doc.slots.length, 1);
  assert.equal(await main(["run", "join", "--out", out, b]), EXIT.usage);
  assert.deepEqual(JSON.parse(readFileSync(join(out, "run.json"), "utf8")).select, ["left", "right"]);
});

test("a join of partial parts that leave out catalogue tests says partial, so an omitted part cannot look whole", async () => {
  const a = joinPart("left", 0, "pass");
  const out = join(fixtureProduct().root, "joined");
  await main(["run", "join", "--out", out, a]);
  const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
  assert.equal(run.partial, true);
  assert.match(run.notes.join("\n"), /partial result: the parts did not run \d+ test/u);
});

test("joined assessment keeps the worst verdict; a diagnostic failure alone still exits 1", async () => {
  const a = joinPart("left", 0, "pass");
  const b = joinPart("right", 0, "fail");
  const out = join(fixtureProduct().root, "joined");
  mkdirSync(out);
  assert.equal((await joinFolders(out, [a, b], ["left", "right"])).exit, 1);
  const doc = JSON.parse(readFileSync(join(out, "assessment.json"), "utf8"));
  assert.ok("rows" in (await checkAssessment(doc, { exit: 1, revision })));
  assert.equal(doc.counts.selected.fail, 1);
  assert.equal(doc.counts.selected.pass, 0);
  const diagnostic = joinPart("diagnostic", 1, "pass", false, revision, 1);
  const other = join(fixtureProduct().root, "joined");
  mkdirSync(other);
  assert.equal((await joinFolders(other, [a, diagnostic])).exit, 1);
  assert.equal(JSON.parse(readFileSync(join(other, "assessment.json"), "utf8")).exitCode, 0);
});

test("run join refuses differing suite revisions without publishing an assessment", async () => {
  const a = joinPart("left", 0, "pass");
  const changed = { ...revision, revision: revision.revision === "1".repeat(40) ? "2".repeat(40) : "1".repeat(40) };
  const b = joinPart("right", 1, "pass", false, changed);
  const out = join(fixtureProduct().root, "joined");
  assert.equal(await main(["run", "join", "--out", out, a, b]), 70);
  assert.equal(existsSync(join(out, "assessment.json")), false);
  assert.equal(existsSync(join(out, "assessment.md")), false);
  const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
  assert.equal(run.status, "failed");
  assert.match(run.notes.join("\n"), /different suite revisions/u);
});

const check = (doc: Doc, exit = 2) => checkAssessment(doc, { exit, revision });
const refusedFor = async (doc: Doc, pattern: RegExp, exit = 2) => {
  const result = await check(doc, exit);
  assert.ok("problems" in result, "refused");
  assert.match(result.problems.join(" | "), pattern);
};

test("an assessment the suite could have written is accepted, with the checks listed", async () => {
  const result = await check(valid());
  assert.ok("rows" in result);
  assert.equal(result.rows.length, CATALOGUE_SIZE);
  assert.deepEqual(result.checks.map((line) => line.split(":")[0]), ["schema", "digest", "origin"]);
});

test("a run that selected cases may leave untouched records without a row, and its other rows are still checked", async () => {
  const partial = (doc: Doc) => checkAssessment(doc, { exit: 2, revision, partial: true });
  const fewer = valid((doc) => {
    doc.records.splice(1);
    doc.counts = countRecords(doc.records);
  });
  const accepted = await partial(fewer);
  assert.ok("rows" in accepted, "a partial assessment with only the touched records is accepted");
  assert.equal(accepted.rows.length, 1);
  const twice = valid((doc) => {
    doc.records.splice(1);
    doc.records.push(doc.records[0]);
    doc.counts = countRecords(doc.records);
  });
  const refused = await partial(twice);
  assert.ok("problems" in refused && /appears twice/u.test(refused.problems.join(" | ")), "rows of a partial assessment are checked as strictly");
});

test("origin: a record the suite does not have, a record twice, a record missing, or a record with other wording is refused", async () => {
  await refusedFor(
    valid((doc) => {
      doc.records.push({ state: "selected", record: { id: "X-1", role: "resource-server", level: "must", text: "invented", coreLine: 1, evidenceMethod: "exchange", trigger: { kind: "unconditional" } }, caseIds: [KNOWN_CASE], verdict: "pass", reasons: [], evidenceMode: "observed" });
      doc.counts = countRecords(doc.records);
    }),
    /X-1.*not a record of this suite's catalogue/u
  );
  await refusedFor(
    valid((doc) => {
      doc.records.push(doc.records[0]);
      doc.counts = countRecords(doc.records);
    }),
    /appears twice/u
  );
  await refusedFor(
    valid((doc) => {
      doc.records.pop();
      doc.counts = countRecords(doc.records);
    }),
    /has no row/u
  );
  await refusedFor(
    valid((doc) => {
      doc.records[1].record = { ...doc.records[1].record, text: "A weaker sentence of the product team's own." };
    }),
    /not worded as in this suite's catalogue/u
  );
});

test("origin: a case the suite does not have, and a verdict that names no case, are refused", async () => {
  await refusedFor(
    valid((doc) => {
      doc.records[0].caseIds = ["made-up-case"];
    }),
    /names the case made-up-case, which this suite does not have/u
  );
  await refusedFor(
    valid((doc) => {
      doc.records[0].caseIds = [];
    }),
    /says pass and names no case/u
  );
});

test("digest: counts that are not its rows', another suite revision, another Core text, another exit code, another suite name", async () => {
  await refusedFor(
    valid((doc) => {
      doc.counts = { ...doc.counts, selected: { ...doc.counts.selected, pass: 9 } };
    }),
    /counts in the assessment are not the counts of its own rows/u
  );
  await refusedFor(
    valid((doc) => {
      doc.suite.revision = "0".repeat(40);
    }),
    /written by suite revision/u
  );
  await refusedFor(
    valid((doc) => {
      doc.spec.sha256 = "0".repeat(64);
    }),
    /Core text digest is not the one this suite pins/u
  );
  await refusedFor(valid(), /says exit 2, but the command line that wrote it exited 0/u, 0);
  await refusedFor(valid(undefined, 0), /says exit 0, but the command line that wrote it exited 3/u, 3);
  // A failed case outside every Core record fails the command line (exit 1) while the assessment says 2: one run, not a forgery.
  const stricter = await check(valid(), 1);
  assert.ok(!("problems" in stricter), JSON.stringify(stricter));
  await refusedFor(
    valid((doc) => {
      doc.suite.name = "someone-elses-suite";
    }),
    /names the suite/u
  );
});

test("schema: a file that is not an assessment is refused before anything else is read", async () => {
  await refusedFor(
    valid((doc) => {
      delete doc.counts;
    }),
    /does not match schema\/assessment-3\.schema\.json/u
  );
  assert.ok("problems" in (await check({ records: "no" } as Doc)));
});

// ---------------------------------------------------------------------------------------------------------------------
// Through the suite executor and the lifecycle: the refusal is a failed run, with no rows, never "not run" rows

/** A suite folder whose command line writes the given file as the assessment and exits with the given code. */
function fakeSuite(name: string, assessment: unknown, exit: number): string {
  const dir = join(sandbox.path, name);
  mkdirSync(join(dir, "src"), { recursive: true });
  symlinkSync(join(process.cwd(), "..", "..", "node_modules"), join(dir, "node_modules"));
  writeFileSync(join(dir, "assessment-to-write.json"), typeof assessment === "string" ? assessment : JSON.stringify(assessment));
  writeFileSync(
    join(dir, "src", "cli.ts"),
    `import { copyFileSync } from "node:fs";
const args = process.argv.slice(2);
copyFileSync(new URL("../assessment-to-write.json", import.meta.url), args[args.indexOf("--assessment-json") + 1]);
process.exitCode = ${exit};
`
  );
  return dir;
}
const viaSuite = (suiteDir: string) => runCaptured(fixtureProduct(), suiteExecutor({ target: "unused", extraArgs: [], suiteDir }));

test("a product team's target that writes an assessment with an invented record fails the run (exit 70) and reports no row, not one that is not run", async () => {
  const forged = valid((doc) => {
    doc.records.push({ state: "selected", record: { id: "X-1", role: "resource-server", level: "must", text: "invented", coreLine: 1, evidenceMethod: "exchange", trigger: { kind: "unconditional" } }, caseIds: [KNOWN_CASE], verdict: "pass", reasons: [], evidenceMode: "observed" });
    doc.counts = countRecords(doc.records);
  });
  const result = await viaSuite(fakeSuite("forged", forged, 2));
  assert.equal(result.exit, EXIT.refused, `${result.stderr} ${result.manifest.notes.join(" | ")}`);
  assert.equal(result.manifest.status, "failed");
  const records = JSON.parse(readFileSync(join(result.outDir, "records.json"), "utf8")) as { rows: unknown[] };
  assert.deepEqual(records.rows, []);
  assert.match(result.manifest.notes.join(" "), /assessment was refused, so nothing in it is reported as measured/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("a file that is not JSON, or an assessment that does not match the exit of the command line, fails the run in the same way", async () => {
  const notJson = await viaSuite(fakeSuite("not-json", "this is not json", 0));
  assert.equal(notJson.manifest.status, "failed");
  assert.ok(notJson.exit >= 2);
  const wrongExit = await viaSuite(fakeSuite("wrong-exit", valid(undefined, 2), 0));
  assert.equal(wrongExit.exit, EXIT.refused);
  assert.equal(wrongExit.manifest.status, "failed");
  assert.match(wrongExit.manifest.notes.join(" "), /says exit 2, but the command line that wrote it exited 0/u);
});

test("an assessment the checks accept is reported, with what was checked in the manifest", async () => {
  const result = await viaSuite(fakeSuite("accepted", valid(), 2));
  assert.equal(result.exit, 2, result.stderr);
  assert.notEqual(result.manifest.status, "failed");
  assert.equal(result.manifest.coverage.decidedRecords, CATALOGUE_SIZE);
  assert.equal(result.manifest.coverage.catalogueRecords, CATALOGUE_SIZE);
  assert.equal(result.manifest.verified.length, 3);
});

test("a row the executor reports that is not a record of the suite's catalogue fails the run, whatever executor reported it", async () => {
  const stray: Executor = { name: "stray", run: async () => ({ rows: [{ ...passRow(), id: "X-1" }], notes: [], exit: 0 }) };
  const result = await runCaptured(fixtureProduct(), stray);
  assert.equal(result.exit, EXIT.refused);
  assert.equal(result.manifest.status, "failed");
  assert.match(result.manifest.notes.join(" "), /not a record of this suite's catalogue/u);
});

test("an executor that decides only some of the catalogue is a slice: it says so, and does not claim every record ran", async () => {
  const slice: Executor = { name: "slice", run: async () => ({ rows: [passRow()], notes: [], exit: 0 }) };
  const result = await runCaptured(fixtureProduct(), slice);
  assert.equal(result.exit, 0, "the exit still says that what this executor decided passed");
  assert.equal(result.manifest.coverage.everyRecordRan, false);
  assert.equal(result.manifest.coverage.everyOfferedRecordRan, false);
  assert.equal(result.manifest.coverage.decidedRecords, 1);
  assert.equal(result.manifest.coverage.catalogueRecords, CATALOGUE_SIZE);
  assert.match(result.manifest.notes.join(" "), new RegExp(`decided 1 of the ${CATALOGUE_SIZE} records`, "u"));
});
