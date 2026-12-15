// `compare` on result folders written by hand: what counts as a difference, and when two runs are not comparable.
// A folder that is empty, malformed or unlike the other in what it measured is never "the same": it is refused (exit 2).

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { COMPARE_EXIT, compareFolders } from "../src/run/compare.ts";
import { countVerdicts, coverage, RECORDS_FORMAT, RUN_FORMAT } from "../src/run/result-folder.ts";

const scratch = mkdtempSync(join(process.env.TMPDIR ?? "/var/tmp", "run-compare-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

type Row = [string, string, string?, string[]?];

function folder(rows: Row[], manifest: Record<string, unknown> = {}, records: Record<string, unknown> = {}): string {
  const dir = join(scratch, `f${++count}`);
  mkdirSync(dir);
  const full = rows.map(([id, verdict, role, reasons]) => ({ role: role ?? "server", id, verdict, reasons: reasons ?? [], cases: [] }));
  writeFileSync(
    join(dir, "run.json"),
    JSON.stringify({
      format: RUN_FORMAT,
      status: "complete",
      contract: "c/2",
      subject: { id: "product", pins: {} },
      digests: { declaration: "sha256:d", parameters: "sha256:p" },
      executor: "suite",
      select: [],
      skip: [],
      suite: { revision: "r1", dirty: false },
      coverage: coverage(full, new Set()),
      ...manifest,
    })
  );
  writeFileSync(join(dir, "records.json"), JSON.stringify({ format: RECORDS_FORMAT, counts: countVerdicts(full), rows: full, ...records }));
  return dir;
}

test("equal records are no difference", () => {
  const result = compareFolders(folder([["A", "pass"], ["B", "fail"]]), folder([["B", "fail"], ["A", "pass"]]));
  assert.equal(result.exit, COMPARE_EXIT.same);
});

test("the same id under another role is another record", () => {
  const result = compareFolders(folder([["A", "pass", "server"]]), folder([["A", "pass", "client"]]));
  assert.equal(result.exit, COMPARE_EXIT.differs);
  assert.equal(result.onlyInA.length, 1);
  assert.equal(result.onlyInB.length, 1);
});

test("a pass that is no longer a pass is a regression; the reverse is a change but not a regression", () => {
  const worse = compareFolders(folder([["A", "pass"]]), folder([["A", "fail"]]), { regressionsOnly: true });
  assert.equal(worse.exit, COMPARE_EXIT.differs);
  assert.equal(worse.changes[0]?.regression, true);
  const better = compareFolders(folder([["A", "fail"]]), folder([["A", "pass"]]), { regressionsOnly: true });
  assert.equal(better.exit, COMPARE_EXIT.same);
  assert.equal(compareFolders(folder([["A", "fail"]]), folder([["A", "pass"]])).exit, COMPARE_EXIT.differs);
});

test("a passing record that vanished is a regression; a new record is not", () => {
  assert.equal(compareFolders(folder([["A", "pass"], ["B", "pass"]]), folder([["B", "pass"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.differs);
  assert.equal(compareFolders(folder([["B", "pass"]]), folder([["A", "pass"], ["B", "pass"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.same);
});

test("a run that did not finish, or another contract, is not comparable", () => {
  const killed = compareFolders(folder([["A", "pass"]], { status: "killed" }), folder([["A", "pass"]]));
  assert.equal(killed.exit, COMPARE_EXIT.notComparable);
  assert.match(killed.notComparable.join(" "), /did not finish \(status killed\)/u);
  assert.equal(compareFolders(folder([["A", "pass"]], { contract: "c/3" }), folder([["A", "pass"]])).exit, COMPARE_EXIT.notComparable);
});

// ---- red on the first version of this command: these were exit 0 or 1 there ----

test("runs with another declaration, executor or selection are never comparable, also with --regressions-only and every allowance", () => {
  const cases: Record<string, Record<string, unknown>> = {
    declaration: { digests: { declaration: "sha256:x", parameters: "sha256:p" } },
    executor: { executor: "session" },
    selection: { select: ["A"] },
    contract: { contract: "c/3" },
  };
  for (const [what, change] of Object.entries(cases)) {
    for (const regressionsOnly of [false, true]) {
      const result = compareFolders(folder([["A", "pass"]]), folder([["A", "pass"]], change), { regressionsOnly, allowSuiteChange: true, allowProductChange: true });
      assert.equal(result.exit, COMPARE_EXIT.notComparable, `${what} (regressionsOnly ${regressionsOnly})`);
    }
  }
});

test("a different product, parameters file or product pins are not comparable unless the product change is allowed", () => {
  const changes: Record<string, Record<string, unknown>> = {
    product: { subject: { id: "other", pins: {} } },
    parameters: { digests: { declaration: "sha256:d", parameters: "sha256:x" } },
    pins: { subject: { id: "product", pins: { build: "2" } } },
  };
  for (const [what, change] of Object.entries(changes)) {
    for (const regressionsOnly of [false, true]) {
      const result = compareFolders(folder([["A", "pass"]]), folder([["A", "pass"]], change), { regressionsOnly, allowSuiteChange: true });
      assert.equal(result.exit, COMPARE_EXIT.notComparable, `${what} (regressionsOnly ${regressionsOnly})`);
      assert.ok(result.provenance.length > 0, `${what} is listed`);
    }
    assert.equal(compareFolders(folder([["A", "pass"]]), folder([["A", "pass"]], change), { allowProductChange: true }).exit, COMPARE_EXIT.same, what);
  }
});

test("a different suite revision or a changed working tree is not comparable unless allowed", () => {
  const other = () => folder([["A", "pass"]], { suite: { revision: "r2", dirty: false } });
  assert.equal(compareFolders(folder([["A", "pass"]]), other()).exit, COMPARE_EXIT.notComparable);
  assert.equal(compareFolders(folder([["A", "pass"]]), other(), { allowSuiteChange: true }).exit, COMPARE_EXIT.same);
  const dirty = folder([["A", "pass"]], { suite: { revision: "r1", dirty: true } });
  assert.equal(compareFolders(dirty, folder([["A", "pass"]], { suite: { revision: "r1", dirty: true } })).exit, COMPARE_EXIT.notComparable);
});

test("an empty, duplicated, malformed or inconsistent folder is not comparable", () => {
  const good = () => folder([["A", "pass"]]);
  const empty = folder([]);
  assert.equal(compareFolders(empty, folder([])).exit, COMPARE_EXIT.notComparable, "two empty runs say nothing");
  assert.equal(compareFolders(good(), empty).exit, COMPARE_EXIT.notComparable);
  assert.equal(compareFolders(good(), folder([["A", "pass"], ["A", "fail"]])).exit, COMPARE_EXIT.notComparable, "one record twice");
  const broken = folder([["A", "pass"]]);
  writeFileSync(join(broken, "records.json"), "{not json");
  const result = compareFolders(good(), broken);
  assert.equal(result.exit, COMPARE_EXIT.notComparable, "invalid JSON is 2, not a crash");
  assert.match(result.notComparable.join(" "), /not valid JSON/u);
  assert.equal(compareFolders(good(), folder([["A", "pass"]], {}, { counts: { pass: 9 } })).exit, COMPARE_EXIT.notComparable, "counts that do not match the rows");
  assert.equal(compareFolders(good(), folder([["A", "pass"]], {}, { format: "something/9" })).exit, COMPARE_EXIT.notComparable);
  assert.equal(compareFolders(good(), folder([["A", "pass"]], { coverage: undefined })).exit, COMPARE_EXIT.notComparable, "a manifest with no coverage");
});

test("a change of reasons alone is a difference", () => {
  const result = compareFolders(folder([["A", "fail", "server", ["x:one"]]]), folder([["A", "fail", "server", ["x:two"]]]));
  assert.equal(result.exit, COMPARE_EXIT.differs);
});

test("a record that was not applicable and now fails or is not run is a regression; to pass it is not", () => {
  assert.equal(compareFolders(folder([["A", "not-applicable"]]), folder([["A", "not-run"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.differs);
  assert.equal(compareFolders(folder([["A", "not-applicable"]]), folder([["A", "fail"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.differs);
  assert.equal(compareFolders(folder([["A", "not-applicable"]]), folder([["A", "pass"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.same);
});

test("less coverage is a difference even when no row changed, also with --regressions-only", () => {
  const withCoverage = (rows: Row[], notRun: number) => folder(rows, { coverage: { ...coverage([], new Set()), notRun, everyRecordRan: notRun === 0, everyOfferedRecordRan: notRun === 0, uncovered: 0 } });
  const result = compareFolders(withCoverage([["A", "pass"]], 0), withCoverage([["A", "pass"]], 3), { regressionsOnly: true });
  assert.equal(result.exit, COMPARE_EXIT.differs);
  assert.ok(result.coverageRegression.length > 0);
});
