// The cleanup fence of the run command. The assumption most likely to be wrong is that cleanup holds when the run dies,
// so these tests kill the suite process by its literal process id while a product is up (a product that started itself
// in its own session with an empty environment) and then look at the machine: no product process, no bound port, no
// state folder.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, test } from "node:test";
import { fenceLedgerFor, fixtureProduct, removeFixtureRoots } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

const DRIVER = new URL("./fixtures/run-hold-driver.ts", import.meta.url).pathname;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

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

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return !readFileSync(`/proc/${pid}/stat`, "utf8").includes(") Z ");
  } catch {
    return false;
  }
};

const portFree = (port: number) =>
  new Promise<boolean>((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
  });

interface Started {
  readonly child: ChildProcess;
  readonly ledger: { instances: { ports: Record<string, number>; stateDir: string }[]; reaperPid?: number; scratchRoot: string };
  readonly fenceLedger: string;
  readonly outDir: string;
  readonly productPid: number;
}

async function startHeld(flags: string[]): Promise<Started> {
  const product = fixtureProduct({ flags });
  const outDir = join(product.root, "out");
  // Plain node, not a package-manager wrapper: the pid below is the suite's own.
  const child = spawn(process.execPath, ["--import", "tsx", DRIVER, product.parametersFile, outDir], { stdio: "ignore" });
  await until("the executor to start", () => existsSync(join(outDir, "executor-running")));
  // The ledger is in a private folder outside the result folder, and run.json does not say where it is.
  const manifest = JSON.parse(readFileSync(join(outDir, "run.json"), "utf8")) as { fence: Record<string, unknown> };
  assert.deepEqual(Object.keys(manifest.fence), ["state"], "the running manifest names no path to the key");
  assert.equal(existsSync(join(outDir, ".fence")), false, "no ledger or key in the result folder");
  const fenceLedger = fenceLedgerFor(outDir) ?? "";
  assert.notEqual(fenceLedger, "", "the fence folder exists while the run lives");
  const ledger = (JSON.parse(readFileSync(fenceLedger, "utf8")) as { ledger: Started["ledger"] }).ledger;
  const stateDir = ledger.instances[0]?.stateDir ?? "";
  const productPid = Number(readFileSync(join(stateDir, "pid"), "utf8"));
  return { child, ledger, fenceLedger, outDir, productPid };
}

async function assertNothingLeft(started: Started): Promise<void> {
  const { ledger, productPid, outDir } = started;
  await until("the watchdog to finish", () => !(ledger.reaperPid && alive(ledger.reaperPid)), 60_000);
  assert.equal(alive(productPid), false, "the product process is gone");
  for (const instance of ledger.instances) {
    for (const port of Object.values(instance.ports)) {
      assert.equal(await portFree(port), true, `port ${port} is free`);
    }
    assert.equal(existsSync(instance.stateDir), false, "the state folder is gone");
  }
  assert.equal(existsSync(ledger.scratchRoot), false, "the scratch folder is gone");
  assert.equal(existsSync(started.fenceLedger), false, "the private fence folder (ledger, key, context) is gone");
  const manifest = JSON.parse(readFileSync(join(outDir, "run.json"), "utf8")) as { status: string; cleanup?: { ok: boolean } };
  assert.equal(manifest.status, "killed");
  assert.equal(manifest.cleanup?.ok, true);
  const cleanup = JSON.parse(readFileSync(join(outDir, "cleanup.json"), "utf8")) as { ok: boolean };
  assert.equal(cleanup.ok, true);
}

test("SIGKILL of the suite leaves no product, port or folder", async () => {
  const started = await startHeld([]);
  assert.equal(alive(started.productPid), true, "the product is up before the kill");
  process.kill(started.child.pid as number, "SIGKILL");
  await assertNothingLeft(started);
});

test("SIGKILL of the suite is cleaned up even when the launcher's own down does nothing", async () => {
  const started = await startHeld(["--leaky"]);
  assert.equal(alive(started.productPid), true);
  process.kill(started.child.pid as number, "SIGKILL");
  await assertNothingLeft(started);
  const cleanup = JSON.parse(readFileSync(join(started.outDir, "cleanup.json"), "utf8")) as { killed: unknown[] };
  assert.ok(cleanup.killed.length > 0, "the sweep, not the launcher, stopped it");
});

test("SIGTERM to the suite stops the run, cleans up and exits 143", async () => {
  const started = await startHeld(["--leaky"]);
  const exited = new Promise<number | null>((done) => started.child.once("exit", (code) => done(code)));
  process.kill(started.child.pid as number, "SIGTERM");
  assert.equal(await exited, 143);
  assert.equal(alive(started.productPid), false);
  const manifest = JSON.parse(readFileSync(join(started.outDir, "run.json"), "utf8")) as { status: string; cleanup: { ok: boolean } };
  assert.equal(manifest.status, "interrupted");
  assert.equal(manifest.cleanup.ok, true);
  assert.equal(readdirSync(started.ledger.scratchRoot.replace(/[^/]+$/u, "")).includes(started.ledger.scratchRoot.split("/").pop() ?? ""), false);
});
