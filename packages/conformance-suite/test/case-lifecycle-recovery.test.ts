// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { CASE_CHANNEL_VARIABLE, caseChannelFromEnv, onProductBoot, onProductRecovery } from "../src/harness/case-channel-client.ts";
import { RUN_DEADLINE_VARIABLE, caseAbortSignal, caseTimeLeftMs, startCaseTimeLimit } from "../src/harness/case-time-limit.ts";
import { stopOutcomeOf } from "../src/harness/case-stop.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { type ChannelContext, openCaseChannel } from "../src/run/case-channel.ts";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

for (const scenario of [
  "before-publish",
  "after-publish",
  "owner-refuses",
  "owner-refuses-once",
  "recovery-fails-once",
  "request-lost",
  "reply-lost",
  "no-op",
  "run-slack-consumed",
  "owner-refuses-twice",
  "private-diagnostic",
] as const) {
  test(`timeout transport: ${scenario}`, { timeout: 20000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pdpp-fence-"));
    const bearer = randomUUID();
    const oldAddress = process.env[CASE_CHANNEL_VARIABLE];
    const oldBearer = process.env.PDPP_RUN_TOKEN;
    const clockStarted = gate();
    const caseExpired = gate();
    const finishClock = gate();
    const clockDrained = gate();
    const oldDeadline = process.env[RUN_DEADLINE_VARIABLE];
    delete process.env[RUN_DEADLINE_VARIABLE];
    const privateDetail = "synthetic launch detail, not for assessment";
    let up = true;
    let actual = "initial";
    let committed = "initial";
    let used = "initial";
    let recoveries = 0;
    let probes = 0;
    const server = createServer((req, res) => {
      if (!up) { req.socket.destroy(); return; }
      // A hosted health address may answer with no Date header; that alone must not fail recovery.
      res.sendDate = false;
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
        // The first restart waits for the timed-out case's clock move; a retry restarts the earlier recovery boot.
        assert.equal(committed, recoveries === 0 ? "abandoned-boot" : "recovered-boot", "recovery joined the in-flight clock");
        recoveries += 1;
        committed = "recovered-boot";
        actual = committed;
        // The first recovery boot never answers health; the retry before the next case must restore it.
        if ((scenario === "run-slack-consumed" && recoveries === 1) || scenario === "private-diagnostic") {
          throw new Error(privateDetail);
        }
        if (scenario === "run-slack-consumed") await delay(450);
        up = !(scenario === "recovery-fails-once" && recoveries === 1);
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
    let firstRecovery = true;
    const proxy = createServer((incoming, outgoing) => {
      const recovery = incoming.url === "/recover-expired";
      const first = recovery && firstRecovery;
      if (recovery) firstRecovery = false;
      if (first && scenario === "request-lost") {
        incoming.resume();
        outgoing.destroy();
        return;
      }
      const parentAddress = parent.address.startsWith("unix:")
        ? { socketPath: parent.address.slice(5) }
        : { hostname: "127.0.0.1", port: new URL(parent.address).port };
      const upstream = request(
        { ...parentAddress, path: incoming.url, method: incoming.method, headers: incoming.headers },
        (reply) => {
          const drop = first && scenario === "reply-lost";
          const bytes: Buffer[] = [];
          reply.on("data", (chunk: Buffer) => bytes.push(chunk));
          reply.on("error", () => outgoing.destroy());
          reply.on("end", () => {
            if (incoming.url === "/clock") clockDrained.open();
            if (drop) outgoing.destroy();
            else if (!outgoing.destroyed) {
              outgoing.writeHead(reply.statusCode ?? 500, { "content-type": "application/json" });
              outgoing.end(Buffer.concat(bytes));
            }
          });
        }
      );
      upstream.on("error", () => outgoing.destroy());
      incoming.pipe(upstream);
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const proxyAddress = proxy.address();
    assert.ok(proxyAddress && typeof proxyAddress !== "string");
    process.env[CASE_CHANNEL_VARIABLE] = `http://127.0.0.1:${proxyAddress.port}`;
    const dropProbe = onProductRecovery(async () => {
      assert.equal(used, actual, "owner probe must use credentials read from the recovered boot");
      probes += 1;
      if (scenario === "owner-refuses" || (scenario === "owner-refuses-once" && probes === 1) ||
        (scenario === "owner-refuses-twice" && probes <= 2)) {
        throw new Error("synthetic owner control did not verify");
      }
    });
    t.after(async () => {
      finishClock.open();
      dropBoot();
      dropProbe();
      if (oldAddress === undefined) delete process.env[CASE_CHANNEL_VARIABLE];
      else process.env[CASE_CHANNEL_VARIABLE] = oldAddress;
      if (oldBearer === undefined) delete process.env.PDPP_RUN_TOKEN;
      else process.env.PDPP_RUN_TOKEN = oldBearer;
      if (oldDeadline === undefined) delete process.env[RUN_DEADLINE_VARIABLE];
      else process.env[RUN_DEADLINE_VARIABLE] = oldDeadline;
      proxy.closeAllConnections();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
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
      if (scenario === "no-op") {
        clockStarted.open();
        await finishClock.promise;
      } else {
        await channel.moveClock({ advance: 1 });
      }
    }), /timed out/);
    await clockStarted.promise;
    await caseExpired.promise;
    assert.equal(recoveries, 0);
    finishClock.open();
    await timedOut;
    if (scenario !== "no-op") await clockDrained.promise;
    assert.equal(recoveries, scenario === "no-op" || scenario === "request-lost" ? 0 : 1);

    if (scenario === "run-slack-consumed") {
      process.env[RUN_DEADLINE_VARIABLE] = String(Date.now() + 1200);
      const next = startCaseTimeLimit("after-recovery", 1000);
      t.after(() => next.end());
      let bodyStarted = false;
      await assert.rejects(next.within(async () => {
        bodyStarted = true;
        const remaining = caseTimeLeftMs();
        assert.ok(remaining !== undefined && remaining > 0 && remaining < 900);
        await new Promise<never>(() => undefined);
      }), /run's time budget ended/);
      assert.equal(bodyStarted, true);
      return;
    }

    const next = startCaseTimeLimit("next-test", 750);
    t.after(() => next.end());
    if (scenario === "private-diagnostic") {
      const error: unknown = await next.within(async () => assert.fail("case used an unverified product"))
        .catch((failure: unknown) => failure);
      const outcome = stopOutcomeOf(error);
      assert.ok(outcome);
      assert.match(outcome.reason.text, /restart: HTTP 500/);
      const caseId = "RS-1/timeout-recovery";
      const requirement = CORE_RECORDS.find((record) => record.id === "5.R879-1");
      assert.ok(requirement);
      const assessment = buildAssessmentReport({
        subject: { id: "recovery test", version: "1", limits: [] },
        plan: [{ caseId, requirement }],
        results: [{ caseId, ...outcome }],
      });
      const text = JSON.stringify(assessment);
      assert.match(text, /restart: HTTP 500/);
      assert.ok(!text.includes(privateDetail));
    } else if (scenario === "no-op") {
      assert.equal(await next.within(async () => used), "initial");
      assert.equal(probes, 0, "a confirmed no-op does not re-adopt or verify a different boot");
    } else if (scenario === "owner-refuses-twice") {
      await assert.rejects(next.within(async () => assert.fail("unverified body")), /owner verification: failed/);
      await assert.rejects(next.within(async () => assert.fail("unverified step")), /owner verification: failed/);
      assert.equal(probes, 2, "steps in one limit share a single retry");
      const repeated = startCaseTimeLimit("next-test", 750);
      t.after(() => repeated.end());
      assert.equal(await repeated.within(async () => used), "recovered-boot");
      assert.equal(probes, 3, "a new epoch of the same case name retries");
      assert.equal(recoveries, 1);
    } else if (scenario === "owner-refuses") {
      // Only the case whose own recovery retry still cannot verify is a suite-error, naming the exact error;
      // the case after it retries recovery again instead of inheriting a permanent quarantine.
      await assert.rejects(
        next.within(async () => assert.fail("next case used an unverified product")),
        /could not verify a current instance \(owner verification: failed\); recovery is retried/
      );
      const after = startCaseTimeLimit("after-test", 750);
      t.after(() => after.end());
      await assert.rejects(
        after.within(async () => assert.fail("later case used an unverified product")),
        /could not verify a current instance \(owner verification: failed\); recovery is retried/
      );
      assert.equal(recoveries, 1, "re-verifying a restarted boot does not restart it again");
    } else {
      // owner-refuses-once: the next case re-adopts and re-verifies the restarted boot, no second restart.
      // recovery-fails-once: the next case retries the restart itself, inside its own (paused) time limit.
      assert.equal(await next.within(async () => used), "recovered-boot");
      assert.equal(recoveries, scenario === "recovery-fails-once" ? 2 : 1);
    }
  });
}

for (const scenario of ["reply-lost", "failed-after-start", "refused-before-start", "null-reply"] as const) {
  test(`ordinary lifecycle action, no timeout: ${scenario}`, { timeout: 20000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pdpp-fence-"));
    const bearer = randomUUID();
    const oldAddress = process.env[CASE_CHANNEL_VARIABLE];
    const oldBearer = process.env.PDPP_RUN_TOKEN;
    const oldDeadline = process.env[RUN_DEADLINE_VARIABLE];
    delete process.env[RUN_DEADLINE_VARIABLE];
    let committed = "initial";
    let used = "initial";
    let recoveries = 0;
    let probes = 0;
    let up = true;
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
        // The action began and then failed: the parent cannot say the boot is unchanged.
        if (scenario === "failed-after-start") throw new Error("synthetic clock failure");
        // The parent finished the boot-changing action; only its reply is lost on the way back.
        committed = "unadopted-boot";
        return "moved";
      },
      crash: async () => { up = false; return 1; },
      startAgain: async () => {
        recoveries += 1;
        up = true;
        committed = "recovered-boot";
        return view();
      },
      endSecond: async () => ({ clean: true }),
      restoreState: () => undefined,
      saveState: () => dir,
      startSecond: async () => view(),
      stopProduct: async () => ({ clean: true }),
    };
    const parent = await openCaseChannel(context, dir);
    const parentAddress = parent.address.startsWith("unix:")
      ? { socketPath: parent.address.slice(5) }
      : { hostname: "127.0.0.1", port: new URL(parent.address).port };
    const proxy = createServer((incoming, outgoing) => {
      const upstream = request(
        { ...parentAddress, path: incoming.url, method: incoming.method, headers: incoming.headers },
        (reply) => {
          const bytes: Buffer[] = [];
          reply.on("data", (chunk: Buffer) => bytes.push(chunk));
          reply.on("error", () => outgoing.destroy());
          reply.on("end", () => {
            if (incoming.url === "/clock" && scenario === "reply-lost") outgoing.destroy();
            else if (incoming.url === "/clock" && scenario === "null-reply") {
              outgoing.writeHead(200, { "content-type": "application/json" });
              outgoing.end("null");
            } else {
              outgoing.writeHead(reply.statusCode ?? 500, { "content-type": "application/json" });
              outgoing.end(Buffer.concat(bytes));
            }
          });
        }
      );
      upstream.on("error", () => outgoing.destroy());
      incoming.pipe(upstream);
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const proxyAddress = proxy.address();
    assert.ok(proxyAddress && typeof proxyAddress !== "string");
    process.env[CASE_CHANNEL_VARIABLE] = `http://127.0.0.1:${proxyAddress.port}`;
    process.env.PDPP_RUN_TOKEN = bearer;
    const dropBoot = onProductBoot(async () => { used = committed; });
    const dropProbe = onProductRecovery(async () => { probes += 1; });
    t.after(async () => {
      dropBoot();
      dropProbe();
      if (oldAddress === undefined) delete process.env[CASE_CHANNEL_VARIABLE];
      else process.env[CASE_CHANNEL_VARIABLE] = oldAddress;
      if (oldBearer === undefined) delete process.env.PDPP_RUN_TOKEN;
      else process.env.PDPP_RUN_TOKEN = oldBearer;
      if (oldDeadline === undefined) delete process.env[RUN_DEADLINE_VARIABLE];
      else process.env[RUN_DEADLINE_VARIABLE] = oldDeadline;
      proxy.closeAllConnections();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
      await parent.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    });

    const channel = caseChannelFromEnv();
    assert.ok(channel);
    const first = startCaseTimeLimit("unanswered-test", 5000);
    t.after(() => first.end());
    // The case sees the lost reply as an error and may even catch it; it does not time out.
    await first.within(async () => {
      // A refusal of the request itself (a fractional amount) comes before the action starts.
      await assert.rejects(channel.moveClock({ advance: scenario === "refused-before-start" ? 1.5 : 1 }));
    });
    assert.equal(recoveries, 0);

    const next = startCaseTimeLimit("next-test", 5000);
    t.after(() => next.end());
    const seen = await next.within(async () => ({ used, recoveries, probes }));
    if (scenario === "refused-before-start") {
      // The parent's receipt says the action never began: the boot did not change, so nothing is recovered.
      assert.deepEqual(seen, { used: "initial", recoveries: 0, probes: 0 });
    } else {
      // The next case's body runs only on a boot recovered, adopted and owner-verified before it.
      assert.deepEqual(seen, { used: "recovered-boot", recoveries: 1, probes: 1 });
    }
  });
}
