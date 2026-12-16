// `compare` on result folders written by hand: what counts as a difference, and when two runs are not comparable.
// A folder that is empty, malformed or unlike the other in what it measured is never "the same": it is refused (exit 2).

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { Root } from "../src/run/safe-remove.ts";
import { COMPARE_EXIT, compareFolders, renderComparison } from "../src/run/compare.ts";
import { countVerdicts, coverage, RECORDS_FORMAT, RUN_FORMAT } from "../src/run/result-folder.ts";

const sandbox = Root.make("pdpp-test-");
const scratch = sandbox.path;
after(() => sandbox.dispose());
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
      exit: 0,
      cleanup: { ok: true },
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
  const rows: Row[] = [["A", "pass"]];
  const full = rows.map(([id, verdict]) => ({ role: "server", id, verdict, reasons: [] as string[], cases: [] as string[] }));
  // The same rows; the second run was asked for an id that matched nothing, so it did not show everything it was asked for.
  const worse = folder(rows, { coverage: coverage(full, new Set(), ["no-such-record"]) });
  const result = compareFolders(folder(rows), worse, { regressionsOnly: true });
  assert.equal(result.exit, COMPARE_EXIT.differs);
  assert.ok(result.coverageRegression.length > 0);
});

test("coverage that is not what the rows give, an unknown verdict or an unconfirmed cleanup is refused, not compared", () => {
  const good = folder([["A", "pass"]]);
  const lying = folder([["A", "pass"], ["B", "not-run"]], { coverage: { ...coverage([], new Set()), everyRecordRan: true, everyOfferedRecordRan: true } });
  assert.equal(compareFolders(good, lying).exit, COMPARE_EXIT.notComparable);
  assert.match(compareFolders(good, lying).notComparable.join(" "), /coverage in run\.json does not match records\.json/u);
  const invented = compareFolders(good, folder([["A", "passed-with-flying-colours"]]));
  assert.equal(invented.exit, COMPARE_EXIT.notComparable);
  assert.match(invented.notComparable.join(" "), /not a verdict of this suite/u);
  const leftRunning = compareFolders(good, folder([["A", "pass"]], { exit: 75, cleanup: { ok: false } }));
  assert.equal(leftRunning.exit, COMPARE_EXIT.notComparable);
  assert.match(leftRunning.notComparable.join(" "), /confirmed cleanup/u);
});

test("a failure that is no longer shown, a pass that lost its cases, a new failing record and a dropped warning are regressions", () => {
  const withCases = (cases: string[]) => {
    const dir = folder([["A", "pass"]]);
    const file = join(dir, "records.json");
    const doc = JSON.parse(readFileSync(file, "utf8")) as { rows: { cases: string[] }[] };
    doc.rows[0]!.cases = cases;
    writeFileSync(file, JSON.stringify(doc));
    return dir;
  };
  assert.equal(compareFolders(withCases(["q/a", "q/b"]), withCases(["q/a"]), { regressionsOnly: true }).exit, COMPARE_EXIT.differs, "a pass that lost a case");
  assert.equal(compareFolders(withCases(["q/a"]), withCases(["q/a", "q/b"]), { regressionsOnly: true }).exit, COMPARE_EXIT.same, "a pass with more cases is not worse");
  for (const after of ["not-run", "uncovered", "inconclusive", "error"]) {
    assert.equal(compareFolders(folder([["A", "fail"]]), folder([["A", after]]), { regressionsOnly: true }).exit, COMPARE_EXIT.differs, `fail to ${after}`);
  }
  assert.equal(compareFolders(folder([["A", "pass"]]), folder([["A", "pass"], ["B", "fail"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.differs, "only in B, failing");
  assert.equal(compareFolders(folder([["A", "pass"]]), folder([["A", "pass"], ["B", "pass"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.same, "only in B, passing");
  assert.equal(compareFolders(folder([["A", "pass"], ["B", "fail"]]), folder([["A", "pass"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.differs, "a failing record vanished");
});

test("the allowances the caller used are recorded in the result", () => {
  const a = folder([["A", "pass"]], { suite: { revision: "r1", dirty: false } });
  const b = folder([["A", "pass"]], { suite: { revision: "r2", dirty: false } });
  const result = compareFolders(a, b, { allowSuiteChange: true });
  assert.deepEqual(result.allowed, ["--allow-suite-change"]);
  assert.match(renderComparison(a, b, result), /allowed: --allow-suite-change/u);
});

test("a control that stops passing is its own regression class, never \"same\" and never a normative row", () => {
  const rows: Row[] = [["7.3-7", "pass"]];
  const a = folder(rows, {}, { controls: [{ id: "granted", outcome: "pass" }] });
  const b = folder(rows, {}, { controls: [{ id: "granted", outcome: "fail" }] });
  const result = compareFolders(a, b);
  assert.equal(result.exit, COMPARE_EXIT.differs);
  assert.equal(result.changes.length, 0, "controls stay out of normative rows");
  assert.deepEqual(result.controlChanges, [{ id: "granted", before: "pass", after: "fail", regression: true }]);
  assert.equal(compareFolders(a, b, { regressionsOnly: true }).exit, COMPARE_EXIT.differs);
  assert.match(renderComparison(a, b, result), /Controls that changed \(1\):[\s\S]*REGRESSION control granted: pass -> fail/u);
  // The reverse is a change, not a regression; a vanished or newly failing control is a regression.
  assert.equal(compareFolders(b, a, { regressionsOnly: true }).exit, COMPARE_EXIT.same);
  assert.equal(compareFolders(a, folder(rows), { regressionsOnly: true }).exit, COMPARE_EXIT.differs, "control vanished");
  assert.equal(compareFolders(folder(rows), b, { regressionsOnly: true }).exit, COMPARE_EXIT.differs, "new failing control");
  assert.equal(compareFolders(a, folder(rows, {}, { controls: [{ id: "granted", outcome: "pass" }] })).exit, COMPARE_EXIT.same);
});
