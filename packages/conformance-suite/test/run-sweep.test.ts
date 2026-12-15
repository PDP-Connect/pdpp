// What the cleanup may stop. This machine runs other people's servers, so a process is stopped only when the run itself
// made the link to it: it carries the run's token, it started while a launcher call of this run was in progress, or it was
// started by one of those. A process that merely holds a run port or a run folder is reported, not signalled.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import type { Executor } from "../src/run/executor.ts";
import { cleanup, signalIfSame } from "../src/run/fence.ts";
import { fixtureProduct, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

const DRIVER = new URL("./fixtures/run-hold-driver.ts", import.meta.url).pathname;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const spawned: number[] = [];
const folders: string[] = [];
after(() => {
  for (const pid of spawned) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
  removeFixtureRoots();
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return !readFileSync(`/proc/${pid}/stat`, "utf8").includes(") Z ");
  } catch {
    return false;
  }
};
async function until(what: string, check: () => boolean, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await sleep(100);
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** A process the suite did not start for this run: no token, started on its own. */
function bystander(script: string, cwd: string): number {
  const child = spawn(process.execPath, ["-e", script], { cwd, env: { PATH: process.env.PATH ?? "" }, detached: true, stdio: "ignore" });
  child.unref();
  const pid = child.pid as number;
  spawned.push(pid);
  return pid;
}
const IDLE = "setInterval(() => {}, 1000)";
// A process is tied to a launcher call by its start time, to within 0.1 s after the call; one that starts later is not.
const PAST_SLACK_MS = 1500;

test("D: a process that holds the run's state folder but nothing links to the run is listed, not killed", async () => {
  let pid = 0;
  const holder: Executor = {
    name: "holder",
    async run(context) {
      await sleep(PAST_SLACK_MS);
      pid = bystander(IDLE, context.instance().stateDir);
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  const result = await runCaptured(fixtureProduct(), holder);
  try {
    assert.equal(alive(pid), true, "the bystander was not signalled");
    assert.equal(result.exit, 75);
    assert.equal(result.manifest.cleanup.ok, false);
    assert.ok(result.manifest.cleanup.unclaimed.some((item: { pid: number; reason: string }) => item.pid === pid && /state folder/u.test(item.reason)));
    assert.match(result.stderr, /Cleanup could not be confirmed/u);
  } finally {
    process.kill(pid, "SIGKILL");
    if (result.manifest.fence.ledger) {
      rmSync(dirname(result.manifest.fence.ledger), { recursive: true, force: true });
    }
  }
});

test("D: a process that only listens on a port the run once used is listed, not killed", async () => {
  let pid = 0;
  const squatter: Executor = {
    name: "squatter",
    async run(context) {
      const old = context.instance();
      await context.reset();
      await sleep(PAST_SLACK_MS);
      const port = Number(old.values.PDPP_PORT_APP);
      pid = bystander(`require("node:net").createServer().listen(${port}, "127.0.0.1")`, tmpdir());
      await until("the squatter to listen", () => readFileSync("/proc/net/tcp", "utf8").toUpperCase().includes(`:${port.toString(16).toUpperCase().padStart(4, "0")} `));
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  const result = await runCaptured(fixtureProduct(), squatter);
  try {
    assert.equal(alive(pid), true, "the squatter was not signalled");
    assert.equal(result.manifest.cleanup.ok, false);
    assert.ok(result.manifest.cleanup.unclaimed.some((item: { pid: number; reason: string }) => item.pid === pid && /listens on a port/u.test(item.reason)));
  } finally {
    process.kill(pid, "SIGKILL");
    if (result.manifest.fence.ledger) {
      rmSync(dirname(result.manifest.fence.ledger), { recursive: true, force: true });
    }
  }
});

test("D: a crash stops the product and spares the executor's own process, which the final cleanup then stops", async () => {
  let facts: { child: number; childAfterCrash: boolean; product: number; productAfterCrash: boolean } | undefined;
  const crashing: Executor = {
    name: "crashing",
    async run(context) {
      const child = spawn(process.execPath, ["-e", IDLE], { env: { PATH: process.env.PATH ?? "", PDPP_RUN_TOKEN: context.token }, detached: true, stdio: "ignore" });
      child.unref();
      spawned.push(child.pid as number);
      context.protect(child.pid as number);
      const product = Number(readFileSync(join(context.instance().stateDir, "pid"), "utf8"));
      await context.crash();
      facts = { child: child.pid as number, product, childAfterCrash: alive(child.pid as number), productAfterCrash: alive(product) };
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  const result = await runCaptured(fixtureProduct(), crashing);
  assert.ok(facts);
  assert.equal(facts.productAfterCrash, false, "the product is stopped by the crash");
  assert.equal(facts.childAfterCrash, true, "the executor's process is not");
  assert.equal(result.exit, 0, result.stderr);
  await until("the final cleanup to stop it", () => !alive((facts as { child: number }).child), 10_000);
});

test("D: a signal goes only to the process that was found, not to a later one that reuses its id", async () => {
  const pid = bystander(IDLE, tmpdir());
  await until("the process to appear", () => alive(pid));
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  const start = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
  assert.equal(signalIfSame({ pid, start: start + 1 }, "SIGKILL"), false);
  assert.equal(alive(pid), true);
  assert.equal(signalIfSame({ pid, start }, "SIGKILL"), true);
  await until("the process to end", () => !alive(pid), 5000);
});

test("D: a ledger changed after the suite wrote it is refused; the decoy it names is left alone", async () => {
  const product = fixtureProduct();
  const outDir = join(product.root, "out");
  const driver = spawn(process.execPath, ["--import", "tsx", DRIVER, product.parametersFile, outDir], { stdio: "ignore" });
  spawned.push(driver.pid as number);
  await until("the executor to start", () => existsSync(join(outDir, "executor-running")));
  const fence = (JSON.parse(readFileSync(join(outDir, "run.json"), "utf8")) as { fence: { ledger: string } }).fence.ledger;
  const original = readFileSync(fence, "utf8");
  const wrapped = JSON.parse(original) as { ledger: { scratchRoot: string; runId: string; reaperPid: number; instances: { stateDir: string }[] } };
  const decoy = mkdtempSync(join(tmpdir(), "pdpp-run-decoy-"));
  folders.push(decoy);
  writeFileSync(join(decoy, ".pdpp-run"), `${wrapped.ledger.runId}\n`);
  writeFileSync(join(decoy, "precious"), "keep");
  const productPid = Number(readFileSync(join(wrapped.ledger.instances[0]?.stateDir ?? "", "pid"), "utf8"));
  const reaper = wrapped.ledger.reaperPid;
  writeFileSync(fence, JSON.stringify({ ...wrapped, ledger: { ...wrapped.ledger, scratchRoot: decoy } }));
  process.kill(driver.pid as number, "SIGKILL");
  await until("the watchdog to finish", () => !alive(reaper), 60_000);
  assert.equal(existsSync(join(decoy, "precious")), true, "nothing was removed from the folder the changed ledger named");
  assert.equal(alive(productPid), true, "a refused ledger stops nothing");
  assert.match(readFileSync(join(dirname(fence), "watchdog.log"), "utf8"), /changed after the suite wrote it/u);
  // The untouched ledger is accepted, and the same command then finishes the job.
  writeFileSync(fence, original);
  const report = await cleanup(fence);
  assert.equal(report.ok, true, JSON.stringify(report.problems));
  assert.equal(alive(productPid), false);
  rmSync(dirname(fence), { recursive: true, force: true });
});

test("D: a failed `release` means cleanup is not confirmed, and the fence is kept to try again", async () => {
  const result = await runCaptured(fixtureProduct({ flags: ["--release-fails"] }), { name: "ok", run: async () => ({ rows: [passRow()], notes: [], exit: 0 }) });
  try {
    assert.equal(result.exit, 75);
    assert.equal(result.manifest.cleanup.ok, false);
    assert.match(result.manifest.cleanup.problems.join(" "), /release/u);
    assert.equal(existsSync(result.manifest.fence.ledger), true);
  } finally {
    rmSync(dirname(result.manifest.fence.ledger), { recursive: true, force: true });
  }
});

test("D: a launcher that offers no `down` is noted, and the sweep stops the product", async () => {
  const result = await runCaptured(fixtureProduct({ verbs: ["prepare", "up", "env", "release"] }), {
    name: "reset",
    async run(context) {
      await context.reset();
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  });
  assert.equal(result.exit, 0, result.stderr);
  assert.match(result.manifest.notes.join(" "), /offers no down/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

// Keeps the lint rule about unused imports quiet for the types a reader may want in this file.
export type { ChildProcess };
