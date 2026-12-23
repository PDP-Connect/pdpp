// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BootCredentialAdoptionError, CASE_CHANNEL_VARIABLE, caseChannelFromEnv, onProductBoot, onProductRecovery } from "../src/harness/case-channel-client.ts";
import { RUN_DEADLINE_VARIABLE, caseAbortSignal, startCaseTimeLimit } from "../src/harness/case-time-limit.ts";
import { type ChannelContext, openCaseChannel } from "../src/run/case-channel.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { refreshRunSecrets } from "../src/harness/kit/run-secrets-refresh.ts";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

const scenarios = [
  "before-publish", "after-publish", "owner-refuses", "no-lifecycle", "no-owner-control",
  "run-deadline", "deadline-during-recovery", "bounded-close", "boot-listener-fails",
] as const;
for (const scenario of scenarios) {
  test(`timeout transport: ${scenario}`, { timeout: 8000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pdpp-fence-"));
    const bearer = randomUUID();
    const envNames = [CASE_CHANNEL_VARIABLE, "PDPP_RUN_TOKEN", RUN_DEADLINE_VARIABLE];
    const previous = envNames.map((name) => process.env[name]);
    const oldStarted = gate();
    const caseExpired = gate();
    const finishOld = gate();
    const recoveryStarted = gate();
    const finishRecovery = gate();
    let up = true;
    let actual = "initial";
    let committed = "initial";
    const values = { OWNER_TOKEN: "initial" };
    const kit = { secrets: values } as unknown as KitRun;
    const contextFile = join(dir, "context.json");
    const publish = (value: string) => {
      committed = value;
      writeFileSync(contextFile, JSON.stringify({ env: { OWNER_TOKEN: value } }), { mode: 0o600 });
    };
    publish(actual);
    let recoveries = 0;
    let proofs = 0;
    let secondsEnded = 0;
    const server = createServer((req, res) => {
      if (!up) {
        req.socket.destroy();
        return;
      }
      res.end("up");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const health = `http://127.0.0.1:${address.port}`;
    const view = () => ({ contextFile, health, n: 1, stateDir: dir, env: {}, values: {} });
    const context: ChannelContext = {
      token: bearer,
      instance: view,
      parameters: {} as ChannelContext["parameters"],
      clock: async () => "moved",
      crash: async () => { up = false; return 1; },
      startAgain: async (configuration) => {
        if (configuration?.durable === true) {
          actual = "abandoned-boot";
          if (scenario === "after-publish") publish(actual);
          oldStarted.open();
          await finishOld.promise;
          publish(actual);
          return view();
        }
        assert.equal(committed, "abandoned-boot", "recovery joined the in-flight start");
        recoveries += 1;
        recoveryStarted.open();
        if (scenario === "deadline-during-recovery") await finishRecovery.promise;
        actual = "recovered-boot";
        publish(actual);
        up = true;
        return view();
      },
      endSecond: async () => { secondsEnded += 1; return { clean: true }; },
      restoreState: () => undefined,
      saveState: () => dir,
      startSecond: async () => view(),
      stopProduct: async () => ({ clean: true }),
    };
    const parent = await openCaseChannel(context, dir, 20);
    process.env[CASE_CHANNEL_VARIABLE] = parent.address;
    process.env.PDPP_RUN_TOKEN = bearer;
    delete process.env[RUN_DEADLINE_VARIABLE];
    const dropBoot = onProductBoot(async () => {
      if (scenario === "boot-listener-fails" && actual === "recovered-boot") throw new Error("synthetic secret refresh failed");
      refreshRunSecrets(kit, contextFile, "");
    });
    const dropProbe = scenario === "no-owner-control" || scenario === "boot-listener-fails" ? () => undefined : onProductRecovery(async () => {
      proofs += 1;
      assert.equal(values.OWNER_TOKEN, actual, "the owner probe must use the recovered boot");
      if (scenario === "owner-refuses") throw new Error("synthetic owner readiness refused");
    });
    t.after(async () => {
      finishOld.open();
      finishRecovery.open();
      dropBoot();
      dropProbe();
      envNames.forEach((name, i) => {
        const old = previous[i];
        if (old === undefined) delete process.env[name];
        else process.env[name] = old;
      });
      await parent.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    });
    const channel = caseChannelFromEnv();
    assert.ok(channel);
    if (scenario === "bounded-close") {
      await channel.secondInstance();
      const stopped = assert.rejects(channel.startAgain({ durable: true }));
      await oldStarted.promise;
      await parent.close(); // The gate remains closed. A drain without a bound deadlocks here.
      await stopped;
      assert.equal(committed, "initial");
      assert.equal(secondsEnded, 1, "a drain past its budget must still end the live second instance");
      return;
    }
    if (scenario === "run-deadline" || scenario === "deadline-during-recovery") {
      process.env[RUN_DEADLINE_VARIABLE] = String(Date.now() + 1200);
    }
    const limit = startCaseTimeLimit("timed-out-test", scenario === "run-deadline" ? 3500 : 500);
    t.after(() => limit.end());
    const timedOut = assert.rejects(limit.within(async () => {
      caseAbortSignal()?.addEventListener("abort", () => caseExpired.open(), { once: true });
      if (scenario === "no-lifecycle") {
        oldStarted.open();
        await finishOld.promise;
      } else {
        await channel.startAgain({ durable: true });
      }
    }), scenario === "run-deadline" ? /run's time budget ended/ : scenario === "boot-listener-fails" ? BootCredentialAdoptionError : /timed out/);
    await oldStarted.promise;
    await caseExpired.promise;
    assert.equal(recoveries, 0);
    if (scenario !== "run-deadline") finishOld.open();
    if (scenario === "deadline-during-recovery") await recoveryStarted.promise;
    await timedOut;

    if (scenario === "run-deadline" || scenario === "deadline-during-recovery") {
      assert.equal(recoveries, scenario === "run-deadline" ? 0 : 1);
      assert.equal(proofs, 0);
      // Start the next case strictly after the run deadline: a timer can fire a millisecond before Date.now() reaches
      // it, and a case that starts inside that millisecond meets the quarantine before the deadline.
      const deadline = Number(process.env[RUN_DEADLINE_VARIABLE]);
      while (Date.now() <= deadline) await new Promise((resolve) => setTimeout(resolve, 5));
      const next = startCaseTimeLimit("after-deadline");
      t.after(() => next.end());
      await assert.rejects(next.within(async () => assert.fail("case ran past the run deadline")), /run's time budget ended/);
      finishOld.open();
      finishRecovery.open();
      return;
    }

    const next = startCaseTimeLimit("next-test");
    t.after(() => next.end());
    if (scenario === "no-lifecycle") {
      assert.equal(recoveries, 0);
      assert.equal(proofs, 0);
      assert.equal(await next.within(async () => values.OWNER_TOKEN), "initial");
    } else if (scenario === "owner-refuses" || scenario === "boot-listener-fails") {
      // An unverified recovery is retried before the next case; a boot no case adopted ends the run.
      await assert.rejects(
        next.within(async () => assert.fail("next case used an unverified product")),
        scenario === "owner-refuses" ? /could not verify a current instance \(owner verification: failed\); recovery is retried/ : BootCredentialAdoptionError
      );
      process.env.PDPP_RUN_TOKEN = randomUUID();
      assert.notEqual(caseChannelFromEnv(), channel, "new run at the same address has a new channel identity");
      assert.equal(await next.within(async () => "fresh-run"), "fresh-run");
    } else {
      assert.equal(recoveries, 1);
      assert.equal(proofs, scenario === "no-owner-control" ? 0 : 1);
      assert.equal(await next.within(async () => values.OWNER_TOKEN), "recovered-boot");
    }
  });
}
