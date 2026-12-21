// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A version 3 `up` stays in the foreground until the suite stops it (contract section 4.1). How it ends is recorded as
// the suite caused it: ended by the suite's SIGTERM is `stopped`, ended by the suite's SIGKILL (a crash, or a stop that
// SIGTERM did not finish) is `killed`. A lifecycle verb that fails is an `error`, and a run with one is never `complete`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Executor } from "../src/run/executor.ts";
import { EXIT } from "../src/run/lifecycle.ts";
import { fixtureProduct3, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

const passes: Executor = { name: "passes", run: async () => ({ exit: 0, notes: [], rows: [passRow()] }) };
const ups = (out: string) =>
  (JSON.parse(readFileSync(join(out, "run.json"), "utf8")) as { steps: { verb: string; status: string }[] }).steps.filter((step) => step.verb === "up").map((step) => step.status);

test("an `up` that ends on the suite's SIGTERM is recorded as stopped, and the run is complete", async () => {
  const captured = await runCaptured(fixtureProduct3(), passes);
  assert.equal(captured.exit, 0, captured.stderr.slice(0, 800));
  assert.equal(captured.manifest.status, "complete");
  assert.deepEqual(ups(captured.outDir), ["stopped"]);
  // One summary line, so a person who ran it sees the outcome without opening the folder.
  assert.match(captured.stderr, /^run complete: decided 1 of \d+ records \(pass 1, fail 0, not-run 0\); exit 0; result folder \S+$/mu);
});

test("broken twin: an `up` that exits 1 after the suite's SIGTERM is an error, and the run is failed, naming the step", async () => {
  const captured = await runCaptured(fixtureProduct3({ flags: ["--fail-on-stop"] }), passes);
  assert.equal(captured.manifest.status, "failed");
  assert.equal(captured.exit, EXIT.refused);
  assert.deepEqual(ups(captured.outDir), ["error"]);
  assert.match(captured.stderr, /^run failed: decided 1 of \d+ records \(pass 1, fail 0, not-run 0\); exit 70; cause lifecycle-finalization\/failed-lifecycle-verb; result folder \S+$/mu);
  assert.ok((captured.manifest.notes as string[]).some((note) => /`up`.*exit 1/u.test(note)), JSON.stringify(captured.manifest.notes));
});

test("an `up` the suite crashes is recorded as killed, which does not fail the run", async () => {
  const crashes: Executor = {
    name: "crashes",
    run: async (context) => {
      await context.crash();
      return { exit: 0, notes: [], rows: [passRow()] };
    },
  };
  const captured = await runCaptured(fixtureProduct3(), crashes);
  assert.equal(captured.manifest.status, "complete", captured.stderr.slice(0, 800));
  assert.deepEqual(ups(captured.outDir), ["killed"]);
});

test("a version 3 launcher is given each port as PDPP_LISTEN_<NAME> only; the old PDPP_PORT_<NAME> name is gone", async () => {
  let names: string[] = [];
  const reads: Executor = {
    name: "reads-env",
    run: async (context) => {
      names = readFileSync(join(context.instance().stateDir, "launcher-env-names.txt"), "utf8").split("\n");
      return { exit: 0, notes: [], rows: [passRow()] };
    },
  };
  const captured = await runCaptured(fixtureProduct3(), reads);
  assert.equal(captured.exit, 0, captured.stderr.slice(0, 800));
  assert.ok(names.includes("PDPP_LISTEN_APP"));
  assert.ok(!names.some((name) => name.startsWith("PDPP_PORT_")), names.join(","));
});
