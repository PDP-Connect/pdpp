// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { BootCredentialAdoptionError } from "../src/harness/boot-adoption-error.ts";
import { CASE_CHANNEL_VARIABLE, onProductBoot, onProductRecovery } from "../src/harness/case-channel-client.ts";
import { requireCaseHistoryRepair, restoreCaseHistory } from "../src/harness/case-product-history.ts";
import { RUN_DEADLINE_VARIABLE, caseAbortSignal, requireProductRepair, restartStepFits, startCaseTimeLimit } from "../src/harness/case-time-limit.ts";
import { stop } from "../src/harness/stop.ts";
import { type ChannelContext, openCaseChannel } from "../src/run/case-channel.ts";

test("an accepted recovery must reread current=true, and unavailable proof must not trigger a write", async () => {
  let writes = 0;
  const reestablishHistory = async () => { writes++; return { status: 202, body: {} }; };
  await assert.rejects(restoreCaseHistory({ readRestoreHistory: async () => ({ status: 401, body: {} }), reestablishHistory }, 0), /history read: HTTP 401/u);
  assert.equal(writes, 0);
  await assert.rejects(restoreCaseHistory({ readRestoreHistory: async () => ({ status: 200, body: { current: false } }), reestablishHistory }, 0), /history read: still not current/u);
  assert.equal(writes, 1);
  await restoreCaseHistory({ readRestoreHistory: async () => ({ status: 200, body: { current: true } }), reestablishHistory }, 0);
  assert.equal(writes, 1);
});

test("before the first sample, a restart must fit the available budget", async () => {
  const limit = startCaseTimeLimit("short-sweep", 400);
  try { assert.equal(await limit.within(async () => restartStepFits()), false); }
  finally { limit.end(); }
});

for (const mode of ["return", "early-stop", "timeout", "owner-refuses", "fatal-adoption", "no-owner-proof"] as const) {
  test(`destructive case hand-back: ${mode}`, { timeout: 12000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pdpp-case-handback-"));
    const saved = [CASE_CHANNEL_VARIABLE, "PDPP_RUN_TOKEN", RUN_DEADLINE_VARIABLE].map((name) => [name, process.env[name]] as const);
    delete process.env[RUN_DEADLINE_VARIABLE];
    const key = "synthetic-case-channel-fixture";
    let up = true;
    let current = true;
    let boot = 1;
    let adopted = boot;
    let oldBodyEnded = false;
    let crashCalls = 0;
    const fatal = new BootCredentialAdoptionError(new Error("synthetic boot adoption failure"));
    const events: string[] = [];
    const server = createServer((req, res) => {
      if (!up) { req.socket.destroy(); return; }
      res.end("ready");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const view = () => ({ contextFile: join(dir, "context.json"), health: `http://127.0.0.1:${address.port}`, n: 1, stateDir: dir, env: {}, values: {} });
    const context: ChannelContext = {
      token: key,
      instance: view,
      parameters: {} as ChannelContext["parameters"],
      clock: async () => "not-offered",
      crash: async () => {
        crashCalls++;
        if (mode === "fatal-adoption") throw new Error("secondary recovery failure");
        up = false;
        return 1;
      },
      startAgain: async () => { up = true; boot++; return view(); },
      endSecond: async () => ({ clean: true }),
      restoreState: () => undefined,
      saveState: () => dir,
      startSecond: async () => view(),
      stopProduct: async () => ({ clean: true }),
    };
    const parent = await openCaseChannel(context, dir);
    process.env[CASE_CHANNEL_VARIABLE] = parent.address;
    process.env.PDPP_RUN_TOKEN = key;
    const offBoot = onProductBoot(async () => { adopted = boot; events.push("adopt"); });
    const offProof = onProductRecovery(async () => {
      events.push("mint");
      assert.ok(up && current && adopted === boot);
      if (mode === "owner-refuses") throw new Error("private fixture detail");
      if (mode === "no-owner-proof") return;
      return true;
    }, { providesOwnerProof: true });
    t.after(async () => {
      offBoot(); offProof();
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await parent.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    });

    const run = startCaseTimeLimit("degrading-case", mode === "timeout" ? 150 : 3000);
    try {
      const body = run.within(async () => {
        requireCaseHistoryRepair({
          readRestoreHistory: async () => ({ status: up && adopted === boot ? 200 : 401, body: { current } }),
          reestablishHistory: async () => { events.push("restore"); current = true; return { status: 200, body: {} }; },
        });
        requireProductRepair();
        current = false;
        if (mode === "fatal-adoption") throw fatal;
        if (mode === "early-stop") throw stop.suiteError("original early stop");
        if (mode === "timeout") {
          const signal = caseAbortSignal();
          await delay(1000, undefined, signal ? { signal } : {}).catch(() => { oldBodyEnded = true; });
          caseAbortSignal()?.throwIfAborted();
        }
        return "original result";
      });
      if (mode === "fatal-adoption") await assert.rejects(body, (error: unknown) => error === fatal);
      else if (mode === "owner-refuses" || mode === "no-owner-proof") await assert.rejects(body, (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /product left degraded by case degrading-case/u);
        assert.match(error.message, mode === "owner-refuses" ? /owner verification: failed/u : /owner verification: unavailable/u);
        assert.doesNotMatch(error.message, /private fixture detail/u);
        return true;
      });
      else if (mode === "early-stop") await assert.rejects(body, /original early stop/);
      else if (mode === "timeout") await assert.rejects(body, /timed out/);
      else assert.equal(await body, "original result");
    } finally {
      run.end();
    }
    assert.deepEqual(events, mode === "fatal-adoption" ? [] : ["adopt", "restore", "mint"]);
    if (mode === "fatal-adoption") {
      assert.equal(crashCalls, 0);
      assert.equal(current, false);
    } else assert.ok(up && current);
    if (mode === "timeout") assert.equal(oldBodyEnded, true);

    const next = startCaseTimeLimit("dependent-case", 500);
    let invoked = false;
    try {
      const body = next.within(async () => { invoked = true; });
      if (mode === "owner-refuses" || mode === "fatal-adoption" || mode === "no-owner-proof") {
        await assert.rejects(body, (error: unknown) => {
          const said = String(error);
          return said.includes("product left degraded by case degrading-case") && !said.includes("private fixture detail");
        });
      } else {
        await body;
      }
    } finally { next.end(); }
    assert.equal(invoked, mode !== "owner-refuses" && mode !== "fatal-adoption" && mode !== "no-owner-proof");
  });
}
