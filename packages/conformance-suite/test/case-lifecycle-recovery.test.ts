// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CASE_CHANNEL_VARIABLE, caseChannelFromEnv, onProductBoot, onProductRecovery } from "../src/harness/case-channel-client.ts";
import { caseAbortSignal, startCaseTimeLimit } from "../src/harness/case-time-limit.ts";
import { type ChannelContext, openCaseChannel } from "../src/run/case-channel.ts";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

for (const scenario of ["before-publish", "after-publish", "owner-refuses"] as const) {
  test(`timeout transport: ${scenario}`, { timeout: 8000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pdpp-fence-"));
    const bearer = randomUUID();
    const oldAddress = process.env[CASE_CHANNEL_VARIABLE];
    const oldBearer = process.env.PDPP_RUN_TOKEN;
    const clockStarted = gate();
    const caseExpired = gate();
    const finishClock = gate();
    let up = true;
    let actual = "initial";
    let committed = "initial";
    let used = "initial";
    let recoveries = 0;
    const server = createServer((req, res) => {
      if (!up) { req.socket.destroy(); return; }
      res.end("up");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const health = `http://127.0.0.1:${address.port}`;
    const view = () => ({ contextFile: join(dir, "context.json"), health, n: 1, stateDir: dir, env: {}, values: {} });
    const context: ChannelContext = {
      token: bearer,
      instance: view,
      parameters: {} as ChannelContext["parameters"],
      clock: async () => {
        actual = "abandoned-boot";
        if (scenario === "after-publish") committed = actual;
        clockStarted.open();
        await finishClock.promise;
        committed = actual;
        return "moved";
      },
      crash: async () => { up = false; return 1; },
      startAgain: async () => {
        assert.equal(committed, "abandoned-boot", "recovery joined the in-flight clock");
        recoveries += 1;
        committed = "recovered-boot";
        actual = committed;
        up = true;
        return view();
      },
      endSecond: async () => ({ clean: true }),
      restoreState: () => undefined,
      saveState: () => dir,
      startSecond: async () => view(),
      stopProduct: async () => ({ clean: true }),
    };
    const parent = await openCaseChannel(context, dir);
    process.env[CASE_CHANNEL_VARIABLE] = parent.address;
    process.env.PDPP_RUN_TOKEN = bearer;
    const dropBoot = onProductBoot(async () => { used = committed; });
    const dropProbe = onProductRecovery(async () => {
      assert.equal(used, actual, "owner probe must use credentials read from the recovered boot");
      if (scenario === "owner-refuses") throw new Error("synthetic owner control did not verify");
    });
    t.after(async () => {
      finishClock.open();
      dropBoot();
      dropProbe();
      if (oldAddress === undefined) delete process.env[CASE_CHANNEL_VARIABLE];
      else process.env[CASE_CHANNEL_VARIABLE] = oldAddress;
      if (oldBearer === undefined) delete process.env.PDPP_RUN_TOKEN;
      else process.env.PDPP_RUN_TOKEN = oldBearer;
      await parent.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    });

    const channel = caseChannelFromEnv();
    assert.ok(channel);
    const limit = startCaseTimeLimit("timed-out-test", 750);
    t.after(() => limit.end());
    const timedOut = assert.rejects(limit.within(async () => {
      caseAbortSignal()?.addEventListener("abort", () => caseExpired.open(), { once: true });
      await channel.moveClock({ advance: 1 });
    }), /timed out/);
    await clockStarted.promise;
    await caseExpired.promise;
    assert.equal(recoveries, 0);
    finishClock.open();
    await timedOut;
    assert.equal(recoveries, 1);

    const next = startCaseTimeLimit("next-test", 750);
    t.after(() => next.end());
    if (scenario === "owner-refuses") {
      await assert.rejects(next.within(async () => assert.fail("next case used a quarantined product")), /quarantined/);
    } else {
      assert.equal(await next.within(async () => used), "recovered-boot");
    }
  });
}
