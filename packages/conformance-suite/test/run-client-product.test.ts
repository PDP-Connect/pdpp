// The run command on the reference client product, end to end through its command line: the clean product passes, its
// twin that reads a stream it was not granted fails record 7.3-7, and `compare` shows that one difference and gates on it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { Root } from "../src/run/safe-remove.ts";

const SUITE = new URL("../", import.meta.url).pathname;
const MAIN = join(SUITE, "src/run/main.ts");
const sandbox = Root.make("pdpp-test-");
const scratch = sandbox.path;
after(() => sandbox.dispose());

// The run command chooses the product's ports itself, in its own process, so this process cannot grant them to the shared
// network guard (test/fixtures/loopback-grant.ts). The run is started without the guard; it reaches only the product it
// started (lifecycle.ts checks each address against that instance's ports) and the peers it binds itself.
const RUN_ENV = { ...process.env, PDPP_HERMETIC_GUARD: "0" };
const node = (args: string[]) => spawnSync(process.execPath, ["--import", "tsx", MAIN, ...args], { cwd: SUITE, encoding: "utf8", timeout: 100_000, env: RUN_ENV });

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
  const peerSetup = JSON.parse(readFileSync(join(clean, "executor/session-peers.json"), "utf8")) as { selectedClient?: string };
  assert.equal(peerSetup.selectedClient, "client", "the route uses the first declared registration");
  const manifest = JSON.parse(readFileSync(join(clean, "run.json"), "utf8")) as { status: string; cleanup: { ok: boolean }; steps: { verb: string }[] };
  assert.equal(manifest.status, "complete");
  assert.equal(manifest.cleanup.ok, true);
  // Two cases means a reset between them: a new instance, since contract version 3 has no `reset` and no `env` verb. A
  // foreground `up` is recorded when it ends, so the first instance's `up` follows its `down`.
  assert.deepEqual(manifest.steps.map((step) => step.verb), ["prepare", "down", "up", "up"]);
});

test("the twin that reads an ungranted stream fails 7.3-7", () => {
  const result = runClient("self-test-client-ungranted.parameters.json", twin);
  assert.equal(result.status, 1, result.stderr);
  const records = JSON.parse(readFileSync(join(twin, "records.json"), "utf8")) as { rows: { id: string; verdict: string; reasons: string[] }[] };
  assert.deepEqual(records.rows.map((row) => [row.id, row.verdict, row.reasons]), [["7.3-7", "fail", ["observed:ungranted-stream-requested"]]]);
});

test("compare prints only the difference and exits 1; two equal runs exit 0; --regressions-only gates the same", () => {
  // The twin is another product id with another parameters file: not comparable until that is said.
  // (`--allow-suite-change` keeps a checkout with local edits from deciding this test.)
  const refused = node(["compare", clean, twin, "--allow-suite-change"]);
  assert.equal(refused.status, 2);
  assert.match(refused.stdout, /differ in product/u);
  const diff = node(["compare", clean, twin, "--allow-product-change", "--allow-suite-change"]);
  assert.equal(diff.status, 1, diff.stdout + diff.stderr);
  assert.match(diff.stdout, /REGRESSION client 7\.3-7: pass -> fail/u);
  assert.match(diff.stdout, /every record ran: no/u);
  assert.equal(node(["compare", clean, clean, "--allow-suite-change"]).status, 0);
  assert.equal(node(["compare", clean, twin, "--regressions-only", "--allow-product-change", "--allow-suite-change"]).status, 1);
  assert.equal(node(["compare", twin, clean, "--regressions-only", "--allow-product-change", "--allow-suite-change"]).status, 0, "getting better is not a regression");
  assert.equal(node(["compare", clean, join(scratch, "missing")]).status, 2);
});
