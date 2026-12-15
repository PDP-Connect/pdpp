// Where the suite executor's child writes its assessment, and what the run command does with the file. The child runs a
// module the product's team supplies, and the product's own processes run as the same user. So the file is written in the
// private fence under names made for this run, read once through a descriptor that was checked (plain file, one name, this
// user, newer than the child), and what is published is the checked content, never the file as found.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { countRecords, type RecordResult } from "../src/report/result.ts";
import { EXIT } from "../src/run/lifecycle.ts";
import { Root } from "../src/run/safe-remove.ts";
import { suiteExecutor } from "../src/run/suite-executor.ts";
import { ALL_CASES } from "../src/suite.ts";
import { readSuiteRevision } from "../src/suite-revision.ts";
import { fixtureProduct, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

const sandbox = Root.make("pdpp-test-");
after(() => {
  sandbox.dispose();
  removeFixtureRoots();
});

const revision = readSuiteRevision();
const KNOWN_CASE = ALL_CASES[0]?.caseId ?? "";

/** An assessment the suite would accept. */
function valid(exitCode = 2): Record<string, unknown> {
  const records = CORE_RECORDS.map((record, index) =>
    index === 0
      ? { state: "selected", record, caseIds: [KNOWN_CASE], verdict: "pass", reasons: [], evidenceMode: "observed" }
      : { state: "uncovered", record, caseIds: [], why: "permission", text: "A permission: no target can fail it." }
  );
  return {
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
}

/** A suite folder whose command line runs `body` (TypeScript) with `path` set to the assessment path it was given. */
function fakeSuite(name: string, body: string, exit = 2): string {
  const dir = join(sandbox.path, name);
  mkdirSync(join(dir, "src"), { recursive: true });
  symlinkSync(join(process.cwd(), "..", "..", "node_modules"), join(dir, "node_modules"));
  writeFileSync(join(dir, "good.json"), JSON.stringify(valid(exit)));
  writeFileSync(
    join(dir, "src", "cli.ts"),
    `import { copyFileSync, linkSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const path = args[args.indexOf("--assessment-json") + 1];
const good = new URL("../good.json", import.meta.url).pathname;
${body}
process.exitCode = ${exit};
`
  );
  return dir;
}
const viaSuite = (suiteDir: string) => runCaptured(fixtureProduct(), suiteExecutor({ target: "unused", extraArgs: [], suiteDir }));
const refused = (result: Awaited<ReturnType<typeof viaSuite>>) => {
  assert.equal(result.exit, EXIT.refused, `${result.stderr} ${result.manifest.notes.join(" | ")}`);
  assert.equal(result.manifest.status, "failed");
  const records = JSON.parse(readFileSync(join(result.outDir, "records.json"), "utf8")) as { rows: unknown[] };
  assert.deepEqual(records.rows, [], "a refused assessment reports no row");
};

test("the assessment path is outside the result folder, in a folder only this user opens, under a name made for this run", async () => {
  const seen = join(sandbox.path, "seen-path.txt");
  const result = await viaSuite(fakeSuite("path", `writeFileSync(${JSON.stringify(seen)}, path); copyFileSync(good, path);`));
  const path = readFileSync(seen, "utf8");
  assert.equal(path.startsWith(result.outDir), false, "not inside the result folder, where a product's process can write");
  assert.match(path, /\/[0-9a-f]{16}\.json$/u, "an unpredictable name");
  assert.equal(path.includes("/executor/"), false);
  assert.equal(result.manifest.status === "failed", false, `${result.stderr}`);
  // The published assessment is the checked content, written by the run command, with the suite's own name.
  assert.equal(existsSync(join(result.outDir, "executor", "assessment.json")), true);
});

test("a link at the assessment path is refused, even when it points at an assessment that would pass every check", async () => {
  const outside = join(sandbox.path, "elsewhere.json");
  writeFileSync(outside, JSON.stringify(valid()));
  refused(await viaSuite(fakeSuite("link", `symlinkSync(${JSON.stringify(outside)}, path);`)));
});

test("a file with a second name (a hard link a product's process can still write through) is refused", async () => {
  const other = join(sandbox.path, "second-name.json");
  refused(await viaSuite(fakeSuite("hardlink", `copyFileSync(good, path); linkSync(path, ${JSON.stringify(other)});`)));
});

test("a file older than the child that was to write it is refused: a pre-planted file is not the suite's", async () => {
  refused(await viaSuite(fakeSuite("stale", `copyFileSync(good, path); const old = new Date(Date.now() - 3_600_000); utimesSync(path, old, old);`)));
});

test("a child that writes nothing fails the run, whatever sits at the old public path", async () => {
  const result = await viaSuite(fakeSuite("nothing", ""));
  assert.ok(result.exit >= 2);
  assert.equal(result.manifest.status, "failed");
  assert.equal(existsSync(join(result.outDir, "executor", "assessment.json")), false);
});

test("the published assessment.json is exactly what was checked, in a file the result folder owns", async () => {
  const result = await viaSuite(fakeSuite("published", `copyFileSync(good, path);`));
  const published = join(result.outDir, "executor", "assessment.json");
  assert.deepEqual(JSON.parse(readFileSync(published, "utf8")), valid());
  assert.equal(statSync(published).nlink, 1);
});
