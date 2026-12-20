// The run command against a version 3 launcher (contract section 4.1): `up` stays in the foreground in its own process group
// and writes $PDPP_ENV_FILE once ready; the suite stops it (SIGTERM to the group) and crashes it (SIGKILL) itself.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Executor, InstanceView } from "../src/run/executor.ts";
import { EXIT } from "../src/run/lifecycle.ts";
import { fixtureProduct3, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

/** An executor that runs `body` against the instance and passes one row, so the run's own handling is what the test reads. */
const acting = (body: (context: Parameters<Executor["run"]>[0], view: InstanceView) => Promise<void>): Executor => ({
  name: "acting",
  async run(context) {
    await body(context, context.instance());
    return { rows: [passRow()], notes: [], exit: 0 };
  },
});

test("a version 3 `up` is ready when it writes $PDPP_ENV_FILE: its values fill placeholders, `--config` is passed, and a stop is clean", async () => {
  let view: InstanceView | undefined;
  let config = "";
  let stopped: { readonly clean: boolean } | undefined;
  let events = "";
  const result = await runCaptured(
    fixtureProduct3(),
    acting(async (context, instance) => {
      view = instance;
      config = readFileSync(join(instance.stateDir, "config.json"), "utf8");
      stopped = await context.stopProduct();
      events = instance.operatorEvents ? readFileSync(instance.operatorEvents, "utf8") : "";
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.equal(view?.env.FIXTURE_SECRET, "s3cret-value-not-for-logs");
  assert.match(String(view?.values.as), /^http:\/\/127\.0\.0\.1:\d+$/u);
  assert.equal(view?.values.rs, view?.values.as);
  assert.deepEqual(JSON.parse(config), {});
  assert.deepEqual(stopped, { clean: true });
  assert.match(events, /"kind":"stopping"/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("a version 3 product that ignores SIGTERM is killed, and the stop says it was not clean", async () => {
  let stopped: { readonly clean: boolean } | undefined;
  const result = await runCaptured(
    fixtureProduct3({ flags: ["--ignore-term"] }),
    acting(async (context) => {
      stopped = await context.stopProduct();
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.deepEqual(stopped, { clean: false });
  assert.equal(result.manifest.cleanup.ok, true);
});

test("a version 3 crash and start again: the same state folder, a fresh env file, and the start configuration reaches `up`", async () => {
  let first: InstanceView | undefined;
  let second: InstanceView | undefined;
  let killed = 0;
  let config = "";
  const result = await runCaptured(
    fixtureProduct3(),
    acting(async (context, instance) => {
      first = instance;
      killed = await context.crash();
      second = await context.startAgain({ durable: true });
      config = readFileSync(join(second.stateDir, "config.json"), "utf8");
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  // The crash counts what it killed: the launcher's `up` and the product it started.
  assert.ok(killed >= 2, `the crash reported ${killed} processes killed`);
  assert.equal(second?.stateDir, first?.stateDir);
  assert.equal(second?.env.FIXTURE_SECRET, "s3cret-value-not-for-logs");
  assert.deepEqual(JSON.parse(config), { durable: true });
  assert.equal(result.manifest.cleanup.ok, true);
});

test("a version 3 `up` that ends before it writes the env file is refused with its reason", async () => {
  const result = await runCaptured(fixtureProduct3({ flags: ["--exit-early"] }), acting(async () => undefined));
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.stderr, /`up` ended \(error, exit 1\) before it wrote \$PDPP_ENV_FILE: fixture: cannot start/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("a version 3 `up` that never writes the env file is refused at the start deadline and its group is stopped", async () => {
  const result = await runCaptured(fixtureProduct3({ flags: ["--no-env-file"], startSeconds: 2 }), acting(async () => undefined));
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.stderr, /did not write \$PDPP_ENV_FILE within 2 s/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("a version 3 env file value too short to hide is refused", async () => {
  const result = await runCaptured(fixtureProduct3({ flags: ["--short-secret"] }), acting(async () => undefined));
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.stderr, /\$PDPP_ENV_FILE gave FIXTURE_SECRET as a string of 2 characters/u);
  assert.equal(existsSync(result.outDir), true);
});

test("a version 3 clock move is read back from the product's Date header", async () => {
  let moved: string | undefined;
  const result = await runCaptured(
    fixtureProduct3({ verbs: ["prepare", "up", "down", "release", "clock"] }),
    acting(async (context) => {
      moved = await context.clock("advance", 3600);
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.equal(moved, "moved");
});

test("a version 3 clock move is made, and read back, after the product was killed", async () => {
  let moved: string | undefined;
  const result = await runCaptured(
    fixtureProduct3({ verbs: ["prepare", "up", "down", "release", "clock"] }),
    acting(async (context) => {
      await context.crash();
      moved = await context.clock("advance", 3600);
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.equal(moved, "moved");
});

test("a version 3 clock that moves by another amount than asked refuses the run", async () => {
  const result = await runCaptured(
    fixtureProduct3({ flags: ["--clock-wrong"], verbs: ["prepare", "up", "down", "release", "clock"] }),
    acting(async (context) => {
      await context.clock("set-back", 60);
    }),
  );
  assert.equal(result.exit, EXIT.refused);
  // The Date header counts whole seconds, so the reading is the move within a second.
  assert.match(result.stderr, /`clock --set-back 60` moved the product's Date header by -(69|70|71) s, not -60 s/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("a version 3 kit that binds no clock says so, and nothing is sent", async () => {
  let moved: string | undefined;
  const result = await runCaptured(fixtureProduct3(), acting(async (context) => {
    moved = await context.clock("advance", 60);
  }));
  assert.equal(result.exit, 0, result.stderr);
  assert.equal(moved, "not-offered");
});

test("a version 3 second instance starts from a saved state with PDPP_INSTANCE=2, beside the first, and ends cleanly", async () => {
  let first: InstanceView | undefined;
  let second: InstanceView | undefined;
  let after: InstanceView | undefined;
  let role = "";
  let restored = "";
  let ended: { readonly clean: boolean } | undefined;
  let downRan = false;
  const result = await runCaptured(
    fixtureProduct3(),
    acting(async (context, instance) => {
      first = instance;
      writeFileSync(join(instance.stateDir, "kept.txt"), "from the first instance");
      const copy = context.saveState();
      second = await context.startSecond({ restoreFrom: copy, configuration: { durable: true } });
      role = readFileSync(join(second.stateDir, "instance-role"), "utf8");
      restored = readFileSync(join(second.stateDir, "kept.txt"), "utf8");
      after = context.instance();
      ended = await context.endSecond(second);
      downRan = existsSync(join(second.stateDir, "down-ran"));
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.notEqual(second?.stateDir, first?.stateDir);
  assert.notEqual(second?.values.as, first?.values.as);
  assert.equal(role, "2");
  assert.equal(restored, "from the first instance");
  assert.equal(after?.n, first?.n);
  assert.deepEqual(ended, { clean: true });
  // Ending the second instance is its `down`, not only SIGTERM: what the product keeps across a stop must not outlive it.
  assert.equal(downRan, true);
  assert.equal(result.manifest.cleanup.ok, true);
});
