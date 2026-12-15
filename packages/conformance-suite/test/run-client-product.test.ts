// The run command on the reference client product, end to end through its command line: the clean product passes, its
// twin that reads a stream it was not granted fails record 7.3-7, and `compare` shows that one difference and gates on it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

const SUITE = new URL("../", import.meta.url).pathname;
const MAIN = join(SUITE, "src/run/main.ts");
const scratch = mkdtempSync(join(process.env.TMPDIR ?? "/var/tmp", "run-client-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const node = (args: string[]) => spawnSync(process.execPath, ["--import", "tsx", MAIN, ...args], { cwd: SUITE, encoding: "utf8", timeout: 100_000 });

function runClient(parameters: string, out: string) {
  return node([
    "run",
    "--declaration", join(SUITE, "targets/self-test-client.declaration.json"),
    "--parameters", join(SUITE, "targets", parameters),
    "--launcher-cwd", join(SUITE, "src/targets/reference-client"),
    "--out", out,
  ]);
}

const clean = join(scratch, "clean");
const twin = join(scratch, "twin");

test("the clean reference client passes through the run command, and nothing is left", () => {
  const result = runClient("self-test-client.parameters.json", clean);
  assert.equal(result.status, 0, result.stderr);
  const records = JSON.parse(readFileSync(join(clean, "records.json"), "utf8")) as { rows: { id: string; verdict: string }[] };
  assert.deepEqual(records.rows.map((row) => [row.id, row.verdict]), [["7.3-7", "pass"]]);
  const manifest = JSON.parse(readFileSync(join(clean, "run.json"), "utf8")) as { status: string; cleanup: { ok: boolean }; steps: { verb: string }[] };
  assert.equal(manifest.status, "complete");
  assert.equal(manifest.cleanup.ok, true);
  // Two cases means a reset between them: `down` then `up`, since this product offers no `reset`.
  assert.deepEqual(manifest.steps.map((step) => step.verb), ["prepare", "up", "env", "down", "up", "env"]);
});

test("the twin that reads an ungranted stream fails 7.3-7", () => {
  const result = runClient("self-test-client-ungranted.parameters.json", twin);
  assert.equal(result.status, 1, result.stderr);
  const records = JSON.parse(readFileSync(join(twin, "records.json"), "utf8")) as { rows: { id: string; verdict: string; reasons: string[] }[] };
  assert.deepEqual(records.rows.map((row) => [row.id, row.verdict, row.reasons]), [["7.3-7", "fail", ["observed:ungranted-stream-requested"]]]);
});

test("compare prints only the difference and exits 1; two equal runs exit 0; --regressions-only gates the same", () => {
  const diff = node(["compare", clean, twin]);
  assert.equal(diff.status, 1);
  assert.match(diff.stdout, /REGRESSION client 7\.3-7: pass -> fail/u);
  assert.match(diff.stdout, /every record ran: yes/u);
  assert.equal(node(["compare", clean, clean]).status, 0);
  assert.equal(node(["compare", clean, twin, "--regressions-only"]).status, 1);
  assert.equal(node(["compare", twin, clean, "--regressions-only"]).status, 0, "getting better is not a regression");
  assert.equal(node(["compare", clean, join(scratch, "missing")]).status, 2);
});
