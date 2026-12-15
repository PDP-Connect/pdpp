// `compare` on result folders written by hand: what counts as a difference, and when two runs are not comparable.

import assert from "node:assert/strict";
import { rmSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { COMPARE_EXIT, compareFolders } from "../src/run/compare.ts";

const scratch = mkdtempSync(join(process.env.TMPDIR ?? "/var/tmp", "run-compare-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

function folder(rows: [string, string, string?][], manifest: Record<string, unknown> = {}): string {
  const dir = join(scratch, `f${++count}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "run.json"), JSON.stringify({ format: "pdpp-run/1", status: "complete", contract: "c/2", ...manifest }));
  writeFileSync(
    join(dir, "records.json"),
    JSON.stringify({ rows: rows.map(([id, verdict, role]) => ({ role: role ?? "server", id, verdict, reasons: [], cases: [] })) })
  );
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
  const worse = compareFolders(folder([["A", "pass"]]), folder([["A", "not-run"]]), { regressionsOnly: true });
  assert.equal(worse.exit, COMPARE_EXIT.differs);
  assert.equal(worse.changes[0]?.regression, true);
  const better = compareFolders(folder([["A", "not-run"]]), folder([["A", "pass"]]), { regressionsOnly: true });
  assert.equal(better.exit, COMPARE_EXIT.same);
  assert.equal(compareFolders(folder([["A", "not-run"]]), folder([["A", "pass"]])).exit, COMPARE_EXIT.differs);
});

test("a passing record that vanished is a regression; a new record is not", () => {
  assert.equal(compareFolders(folder([["A", "pass"]]), folder([]), { regressionsOnly: true }).exit, COMPARE_EXIT.differs);
  assert.equal(compareFolders(folder([]), folder([["A", "pass"]]), { regressionsOnly: true }).exit, COMPARE_EXIT.same);
});

test("a run that did not finish, or another contract, is not comparable", () => {
  const killed = compareFolders(folder([["A", "pass"]], { status: "killed" }), folder([["A", "pass"]]));
  assert.equal(killed.exit, COMPARE_EXIT.notComparable);
  assert.match(killed.notComparable.join(" "), /did not finish \(status killed\)/u);
  assert.equal(compareFolders(folder([], { contract: "c/3" }), folder([])).exit, COMPARE_EXIT.notComparable);
});

test("provenance differences are listed", () => {
  const result = compareFolders(folder([["A", "pass"]], { suite: { revision: "1" } }), folder([["A", "pass"]], { suite: { revision: "2" } }));
  assert.equal(result.exit, COMPARE_EXIT.same);
  assert.deepEqual(result.provenance.map((item) => item.field), ["suite revision"]);
});
