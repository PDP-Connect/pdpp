// The lifecycle deployment the generic target builds from the run's case channel (run-lifecycle-deployment.ts). Its
// process members are the run's own actions; the product's members it does not have end the case `not-run` naming them;
// and outside a run the target builds none, so lifecycle cases keep today's not-run reason.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { CaseChannelError, type CaseChannelAbilities, type CaseChannelClient } from "../src/harness/case-channel-client.ts";
import { request } from "../src/harness/http.ts";
import { REAL_WAIT_CAP_MS, runLifecycleDeployment } from "../src/harness/run-lifecycle-deployment.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { CONSUMED_TOKEN_SECONDS } from "../src/tests/lifecycle-revocation.ts";
import { type ChannelContext, openCaseChannel } from "../src/run/case-channel.ts";
import type { InstanceView } from "../src/run/executor.ts";
import { Root } from "../src/run/safe-remove.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

const ALL: CaseChannelAbilities = { crash: true, startAgain: true, stopProduct: true, state: true, clock: true, lifetimes: true, secondInstance: true, fault: false };

/** A channel client that records what a member asked the run for. */
function recordingChannel(): { readonly calls: string[]; readonly channel: CaseChannelClient } {
  const calls: string[] = [];
  const channel: CaseChannelClient = {
    abilities: async () => ALL,
    crash: async (scope) => {
      calls.push(scope === undefined ? "crash" : `crash ${scope}`);
      return { killed: 1 };
    },
    prepareServingCrash: async () => void calls.push("prepare"),
    startAgain: async (configuration) => void calls.push(`start ${JSON.stringify(configuration)}`),
    stopProduct: async () => {
      calls.push("stop");
      return { clean: true };
    },
    saveState: async () => {
      calls.push("save");
      return "state-1";
    },
    restoreState: async (handle) => void calls.push(`restore ${handle}`),
    operatorEvents: async () => "",
    moveClock: async (move) => void calls.push(`clock ${JSON.stringify(move)}`),
    settleClock: async () => void calls.push("settle clock"),
    fault: async (name, argument) => {
      calls.push(`fault ${name}${argument === undefined ? "" : ` ${argument}`}`);
      if (name === "pending-action-write-observe") return JSON.stringify({ failed: true });
      return name === "history-devices" ? JSON.stringify({ files: [{ name: "database", device: "64768", read: "st_dev of x" }] }) : "";
    },
    secondInstance: async () => {
      throw new Error("not used");
    },
  };
  return { calls, channel };
}

const notRunCode = async (action: () => Promise<unknown>) => {
  try {
    await action();
  } catch (error) {
    assert.ok(error instanceof CaseStop, String(error));
    return error.outcome.reason.code;
  }
  return "no stop";
};

test("the process members are the run's actions, and a restart keeps the configuration the fixture was opened with", async () => {
  const { calls, channel } = recordingChannel();
  const deployment = runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl: "http://as/.well-known/oauth-authorization-server" });
  const fixture = await deployment.open(Date.now(), { accessTokenSeconds: 30 });
  assert.ok(fixture);
  calls.length = 0;
  await fixture.restartAfterCrash?.();
  await fixture.restartFromDurableHistory?.();
  const handle = await fixture.wholeStore?.capture();
  await fixture.wholeStore?.restore(String(handle));
  await fixture.advanceTo(Date.now() + 90 * 60_000);
  const start = 'start {"durable":true,"lifetimes":{"accessToken":30}}';
  assert.deepEqual(calls, ["crash", start, "stop", start, "stop", "save", start, "stop", "restore state-1", start, 'clock {"advance":5400}']);
  assert.deepEqual(fixture.lifetimes, { accessTokenSeconds: 30 });
});

test("without a clock verb a long move is a missing input, and the product's members it lacks end the case not-run naming them", async () => {
  const { channel } = recordingChannel();
  const deployment = runLifecycleDeployment({ abilities: { ...ALL, clock: false }, adapterId: "t", channel, metadataUrl: "http://as/m" });
  const fixture = await deployment.open(Date.now());
  assert.ok(fixture);
  assert.equal(await notRunCode(() => fixture.advanceTo(Date.now() + REAL_WAIT_CAP_MS + 60_000)), "control:lifecycleDeployment.open.advanceTo");
  assert.equal(await notRunCode(() => fixture.issue({})), "control:lifecycleDeployment.open.issue");
  assert.equal(await notRunCode(() => fixture.ownerEnd(["g"], {})), "control:lifecycleDeployment.open.ownerEnd");
  assert.equal(await notRunCode(() => fixture.ownerErase("g", "now")), "control:lifecycleDeployment.open.ownerErase");
});

test("a product refuses an instant before the fixture opened, whether or not the launcher has a clock verb", async () => {
  const { channel } = recordingChannel();
  const fixedPast = Date.UTC(2026, 6, 1);
  const real = await runLifecycleDeployment({ abilities: { ...ALL, clock: false }, adapterId: "t", channel, metadataUrl: "http://as/m" }).open(Date.now());
  assert.ok(real);
  assert.equal(await notRunCode(() => real.advanceTo(fixedPast)), "control:lifecycleDeployment.open.advanceTo");
  // An instant at or after the opening is not refused: the case waits, or has nothing to wait for.
  assert.equal(await notRunCode(() => real.advanceTo(Date.now() - 500)), "no stop");
  const movable = await runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl: "http://as/m" }).open(Date.now());
  assert.ok(movable);
  // A clock verb that only advances cannot take the product back to an instant that has passed either; taking it as reached would be a lie.
  assert.equal(await notRunCode(() => movable.advanceTo(fixedPast)), "control:lifecycleDeployment.open.advanceTo");
  // It still moves the clock forward.
  assert.equal(await notRunCode(() => movable.advanceTo(Date.now() + 10_000)), "no stop");
});

test("an instant that must hold across a restart is reached by a real wait, since a clock move ends with its process", async () => {
  const { calls, channel } = recordingChannel();
  const fixture = await runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl: "http://as/m" }).open(Date.now());
  assert.ok(fixture);
  calls.length = 0;
  const at = Date.now() + 300;
  await fixture.advanceTo(at, { acrossRestarts: true });
  assert.ok(Date.now() >= at);
  assert.deepEqual(calls, []);
});

test("the consumed-grant case's token ends within the longest real wait, so its wait across restarts is one the harness makes", async (t) => {
  const { channel } = recordingChannel();
  const fixture = await runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl: "http://as/m" }).open(Date.now(), {
    accessTokenSeconds: CONSUMED_TOKEN_SECONDS,
  });
  assert.ok(fixture);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  // A token issued now, with the second the case adds after its end.
  const reached = notRunCode(() => fixture.advanceTo(Date.now() + CONSUMED_TOKEN_SECONDS * 1000 + 1000, { acrossRestarts: true }));
  const tooFar = notRunCode(() => fixture.advanceTo(Date.now() + REAL_WAIT_CAP_MS + 1000, { acrossRestarts: true }));
  assert.equal(await tooFar, "control:lifecycleDeployment.open.advanceTo");
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  t.mock.timers.tick(REAL_WAIT_CAP_MS);
  assert.equal(await reached, "no stop");
});

test("with no lifetime control (no lifetimes build, no clock verb) every expiry case is not-run for that one reason, and nothing is restarted", async () => {
  const { calls, channel } = recordingChannel();
  const deployment = runLifecycleDeployment({ abilities: { ...ALL, clock: false, lifetimes: false }, adapterId: "t", channel, metadataUrl: "http://as/m" });
  assert.equal(await notRunCode(() => deployment.open(Date.now(), { accessTokenSeconds: 30 })), "control:no-lifetime-control");
  assert.deepEqual(calls, [], "no restart was asked for a configuration the launcher does not build");
  const fixture = await deployment.open(Date.now());
  assert.ok(fixture);
  assert.equal(await notRunCode(() => fixture.advanceTo(Date.now() + REAL_WAIT_CAP_MS + 60_000)), "control:no-lifetime-control");
});

test("broken twin: a launcher that builds lifetimes but binds no clock still restarts with them, and a long move keeps the clock's own reason", async () => {
  const { calls, channel } = recordingChannel();
  const deployment = runLifecycleDeployment({ abilities: { ...ALL, clock: false }, adapterId: "t", channel, metadataUrl: "http://as/m" });
  const fixture = await deployment.open(Date.now(), { accessTokenSeconds: 30 });
  assert.ok(fixture);
  assert.ok(calls.some((call) => call.startsWith("start ")));
  assert.equal(await notRunCode(() => fixture.advanceTo(Date.now() + REAL_WAIT_CAP_MS + 60_000)), "control:lifecycleDeployment.open.advanceTo");
});

async function reachableTarget() {
  const server = createServer((_request, response) => response.end("{}"));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const kit = { bases: { as: base }, multiInstance: false, parameters: {}, secrets: {} } as unknown as KitRun;
  const target = new HttpTargetAdapter({ baseUrl: base, capabilities: {} as never, kit, roles: [], streams: [], targetId: "t", targetVersion: "0" });
  return { base, server, target };
}

test("no input: outside a run the generic target builds no lifecycle deployment, so the cases keep today's not-run reason", async () => {
  const saved = process.env.PDPP_RUN_CHANNEL;
  delete process.env.PDPP_RUN_CHANNEL;
  const { server, target } = await reachableTarget();
  try {
    await target.setup();
    assert.equal(target.lifecycleDeployment, undefined);
  } finally {
    server.close();
    if (saved !== undefined) {
      process.env.PDPP_RUN_CHANNEL = saved;
    }
  }
});

test("in a run the generic target builds its lifecycle deployment from the case channel", async () => {
  const view = { health: "http://127.0.0.1:9/health", n: 1, operatorEvents: "/nonexistent" } as InstanceView;
  const context: ChannelContext = {
    token: "r".repeat(32),
    parameters: { addresses: {}, contract: "", instance: { kind: "throwaway" }, subject: { id: "channel-test" }, launcher: { command: [], verbs: ["up", "clock"] } },
    instance: () => view,
    crash: async () => 0,
    clock: async () => "moved",
    endSecond: async () => ({ clean: true }),
    restoreState: () => undefined,
    saveState: () => "",
    startAgain: async () => view,
    startSecond: async () => view,
    stopProduct: async () => ({ clean: true }),
  };
  const dir = Root.make("pdpp-test-");
  const channel = await openCaseChannel(context, dir.path);
  const env = { channel: process.env.PDPP_RUN_CHANNEL, token: process.env.PDPP_RUN_TOKEN };
  process.env.PDPP_RUN_CHANNEL = channel.address;
  process.env.PDPP_RUN_TOKEN = context.token;
  const { base, server, target } = await reachableTarget();
  try {
    await target.setup();
    const fixture = await target.lifecycleDeployment?.open(Date.now());
    assert.equal(fixture?.metadataUrl, `${base}/.well-known/oauth-authorization-server`);
    assert.equal(typeof fixture?.restartAfterCrash, "function");
    assert.equal(typeof fixture?.wholeStore?.capture, "function");
  } finally {
    server.close();
    await channel.close();
    dir.dispose();
    for (const [name, value] of [["PDPP_RUN_CHANNEL", env.channel], ["PDPP_RUN_TOKEN", env.token]] as const) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});

test("a launcher that offers `fault` gives the run's history loss, database copy and restore, and storage-device read; one that does not leaves them missing", async () => {
  const { calls, channel } = recordingChannel();
  const withFault = { ...ALL, fault: true };
  const deployment = runLifecycleDeployment({ abilities: withFault, adapterId: "t", channel, metadataUrl: "http://as/m", detectedRestorePaths: ["history-loss", "database-only"] });
  assert.deepEqual(deployment.detectedRestorePaths, ["history-loss", "database-only"]);
  const fixture = await deployment.open(Date.now());
  assert.ok(fixture?.loseHistory && fixture.captureMain && fixture.restoreMain && fixture.historyStorageDevices);
  assert.deepEqual(fixture.detectedRestorePaths, ["history-loss", "database-only"]);
  calls.length = 0;
  await fixture.loseHistory();
  const handle = await fixture.captureMain?.();
  await fixture.restoreMain?.(String(handle));
  const start = 'start {"durable":true}';
  assert.deepEqual(calls, ["stop", "fault history-loss", start, "stop", "fault database-copy main-1", start, "stop", "fault database-restore main-1", start]);
  assert.deepEqual((await fixture.historyStorageDevices?.())?.files.map(({ name, device }) => `${name}:${device}`), ["database:64768"]);
  const bare = await runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl: "http://as/m" }).open(Date.now());
  assert.equal(bare?.loseHistory, undefined);
  assert.equal(bare?.captureMain, undefined);
  assert.equal(bare?.detectedRestorePaths, undefined);
});

test("the run arms a write failure for the grant it names by that grant's place in the ending it sends, and reads the machine's own witness", async () => {
  const { calls, channel: recordedChannel } = recordingChannel();
  let witness = JSON.stringify({ grantId: "g2", precedingGrantId: "g1", instanceId: "pid-7" });
  const channel: CaseChannelClient = {
    ...recordedChannel,
    fault: async (name, argument) => {
      await recordedChannel.fault(name, argument);
      return name === "child-write-observe" ? witness : name === "serving-instance" ? "pid-7\n" : "";
    },
  };
  const sent: string[][] = [];
  const deployment = runLifecycleDeployment({
    abilities: { ...ALL, fault: true },
    adapterId: "t",
    channel,
    metadataUrl: "http://as/m",
    product: async () => ({
      issue: async () => { throw new Error("not used"); },
      ownerEnd: async (grants: readonly string[]) => {
        sent.push([...grants]);
        return { acknowledged: false, status: 500 };
      },
    }) as never,
  });
  const fixture = await deployment.open(Date.now());
  assert.ok(fixture?.failNextChildWrite && fixture.observeChildWriteInterruption && fixture.servingInstance);
  assert.equal(await fixture.servingInstance(), "pid-7");
  assert.equal(await fixture.observeChildWriteInterruption(), null, "nothing was armed, so nothing is witnessed");
  await fixture.failNextChildWrite("g2", "interrupt");
  await fixture.ownerEnd(["g1", "g2", "g3"], {});
  assert.deepEqual(sent, [["g1", "g2", "g3"]]);
  assert.ok(calls.includes("fault child-write-arm 2"), calls.join("; "));
  assert.deepEqual(await fixture.observeChildWriteInterruption(), { grantId: "g2", precedingGrantId: "g1", instanceId: "pid-7" });
  // No earlier record counts only when the machine says the store undid the whole action.
  for (const [together, seen] of [[true, { grantId: "g2", precedingGrantId: null, instanceId: "pid-7" }], [undefined, null]] as const) {
    witness = JSON.stringify({ grantId: "g2", precedingGrantId: null, instanceId: "pid-7", together });
    await fixture.failNextChildWrite("g2", "interrupt");
    await fixture.ownerEnd(["g1", "g2", "g3"], {});
    assert.deepEqual(await fixture.observeChildWriteInterruption(), seen);
  }
  witness = JSON.stringify({ grantId: "g2", precedingGrantId: "g1", instanceId: "pid-7", together: true });
  await fixture.failNextChildWrite("g2", "interrupt");
  await fixture.ownerEnd(["g1", "g2", "g3"], {});
  assert.equal(await fixture.observeChildWriteInterruption(), null, "an answer that contradicts itself witnesses nothing");
  // An armed grant that leads the ending has no earlier grant whose record could be witnessed: the case stops, never guesses.
  await fixture.failNextChildWrite("g1");
  assert.equal(await notRunCode(() => fixture.ownerEnd(["g1", "g2"], {})), "control:lifecycleDeployment.open.failNextChildWrite");
});

test("a terminal-evidence write failure is armed on the machine and released once the next ending has been answered, even when it throws", async () => {
  const { calls, channel } = recordingChannel();
  let fail = false;
  const deployment = runLifecycleDeployment({
    abilities: { ...ALL, fault: true },
    adapterId: "t",
    channel,
    metadataUrl: "http://as/m",
    product: async () => ({
      ownerEnd: async () => {
        if (fail) throw new Error("connection reset");
        return { acknowledged: false, status: 503 };
      },
    }) as never,
  });
  const fixture = await deployment.open(Date.now());
  assert.ok(fixture?.failNextTerminalEvidenceWrite);
  calls.length = 0;
  await fixture.failNextTerminalEvidenceWrite();
  await fixture.ownerEnd(["g1"], {});
  assert.deepEqual(calls, ["fault evidence-write-arm", "fault evidence-write-release"]);
  calls.length = 0;
  await fixture.failNextTerminalEvidenceWrite();
  fail = true;
  await assert.rejects(() => fixture.ownerEnd(["g1"], {}));
  assert.deepEqual(calls, ["fault evidence-write-arm", "fault evidence-write-release"]);
  calls.length = 0;
  fail = false;
  await fixture.ownerEnd(["g1"], {});
  assert.deepEqual(calls, [], "released once: a later ending is not touched");
});

test("the record of an owner action is failed once through the launcher and the machine's trace is read back", async () => {
  const { calls, channel } = recordingChannel();
  const fixture = await runLifecycleDeployment({ abilities: { ...ALL, fault: true }, adapterId: "t", channel, metadataUrl: "http://as/m", product: async () => ({}) as never }).open(Date.now());
  assert.ok(fixture?.failNextPendingActionWrite && fixture.observePendingActionWriteFailure);
  calls.length = 0;
  await fixture.failNextPendingActionWrite();
  assert.equal(await fixture.observePendingActionWriteFailure(), true);
  assert.deepEqual(calls, ["fault pending-action-write-arm", "fault pending-action-write-observe"]);
});

test("a kit that declares packages absent gives the deployment that claim with its source, and a kit that declares none gives no capabilities", () => {
  const { channel } = recordingChannel();
  const base = { abilities: ALL, adapterId: "t", channel, metadataUrl: "http://as/m" };
  assert.deepEqual(
    runLifecycleDeployment({ ...base, absentCapabilities: { packages: { source: "The product issues no package." } } }).capabilities,
    { packages: { supported: false, source: "The product issues no package." } }
  );
  assert.equal(runLifecycleDeployment(base).capabilities, undefined);
});

test("the product's wall clock is movable through the launcher's clock verb: a rewind is a set-back, the wall time is the `Date` header of the product's answer, and a kit with no clock verb has no rsClock", async () => {
  const server = createServer((_request, response) => {
    response.setHeader("date", new Date(1_700_000_000_000).toUTCString());
    response.end("{}");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  try {
    const metadataUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/m`;
    const { calls, channel } = recordingChannel();
    const fixture = await runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl }).open(Date.now());
    assert.ok(fixture?.rsClock);
    calls.length = 0;
    await fixture.rsClock.rewindWallBy(3_600_000);
    assert.deepEqual(calls, ['clock {"setBack":3600}']);
    const sampled = await fixture.rsClock.sample();
    assert.equal(sampled?.wallTimeMs, 1_700_000_000_000);
    const without = await runLifecycleDeployment({ abilities: { ...ALL, clock: false }, adapterId: "t", channel, metadataUrl }).open(Date.now());
    assert.equal(without?.rsClock, undefined);
  } finally {
    server.close();
  }
});

test("the system clock is the launcher's fault on a stopped instance: it is still set back after a later restart, is set right on a stopped instance, and a kit with no fault verb has none", async () => {
  const { calls, channel } = recordingChannel();
  const fixture = await runLifecycleDeployment({ abilities: { ...ALL, fault: true }, adapterId: "t", channel, metadataUrl: "http://as/m" }).open(Date.now());
  assert.ok(fixture?.systemClock?.setRight && fixture.now);
  calls.length = 0;
  const start = 'start {"durable":true}';
  await fixture.systemClock.rewindWallBy(172_800_000);
  assert.ok(Math.abs(fixture.now() - (Date.now() - 172_800_000)) < 5000);
  await fixture.restartFromDurableHistory?.();
  await fixture.systemClock.setRight();
  await fixture.systemClock.setRight();
  assert.ok(Math.abs(fixture.now() - Date.now()) < 5000);
  assert.deepEqual(calls, ["stop", "fault wall-clock-offset -172800", start, "stop", start, "stop", "fault wall-clock-offset 0"]);
  const without = await runLifecycleDeployment({ abilities: { ...ALL, fault: false }, adapterId: "t", channel, metadataUrl: "http://as/m" }).open(Date.now());
  assert.equal(without?.systemClock, undefined);
});

test("a revocation crash is the run's own kill: in the request a kill follows the send, after the acknowledgement the answer is dropped, a refusal is relayed without a kill, and a restart with no kill is a missing input", async () => {
  const { calls, channel } = recordingChannel();
  let answer: number | null = 200;
  const deployment = runLifecycleDeployment({
    abilities: ALL,
    adapterId: "t",
    channel,
    metadataUrl: "http://as/m",
    product: async () => ({ revokeToken: async () => answer }),
  });
  const fixture = await deployment.open(Date.now());
  assert.ok(fixture?.revokeToken && fixture.crashDuringRevocation && fixture.crashAfterRetainingRevocation && fixture.restartAfterRevocationCrash);
  calls.length = 0;

  await fixture.crashDuringRevocation(5);
  assert.equal(await fixture.revokeToken("t", "refresh_token", { disposition: "delete", reportedAt: 1 }), 200, "an answer that came first reaches the caller");
  assert.deepEqual(calls, ["prepare", "crash serving"]);
  await fixture.restartAfterRevocationCrash();
  assert.equal(calls.at(-1)?.startsWith("start "), true);

  calls.length = 0;
  await fixture.crashAfterRetainingRevocation();
  assert.equal(await fixture.revokeToken("t", "refresh_token"), null, "the acknowledgement is dropped");
  assert.deepEqual(calls, ["crash serving"]);
  await fixture.restartAfterRevocationCrash();

  calls.length = 0;
  answer = 401;
  await fixture.crashAfterRetainingRevocation();
  assert.equal(await fixture.revokeToken("t", "refresh_token"), 401, "a refusal retained nothing: it is relayed and nothing is killed");
  assert.deepEqual(calls, []);
  assert.equal(await notRunCode(() => fixture.restartAfterRevocationCrash?.() ?? Promise.resolve()), "control:lifecycleDeployment.open.crashDuringRevocation");

  const without = await runLifecycleDeployment({ abilities: { ...ALL, crash: false }, adapterId: "t", channel, metadataUrl: "http://as/m" }).open(Date.now());
  assert.equal(without?.crashDuringRevocation, undefined);
});

test("a channel action the run cannot confirm stops naming the verb, not as a suite error (broken twin)", async () => {
  const { channel } = recordingChannel();
  const failing: CaseChannelClient = { ...channel, crash: async () => { throw new CaseChannelError("crash", 409, "the product is already down"); } };
  const fixture = await runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel: failing, metadataUrl: "http://as/m", product: async () => ({ revokeToken: async () => 200 }) }).open(Date.now());
  assert.ok(fixture?.revokeToken && fixture.crashAfterRetainingRevocation);
  await fixture.crashAfterRetainingRevocation();
  assert.equal(await notRunCode(() => fixture.revokeToken?.("t", "refresh_token") ?? Promise.resolve()), "control:case-channel.crash");
});

test("a lifecycle request is paused by the suite's own proxy in front of the product's origin, and passes after release", async () => {
  const seen: string[] = [];
  const product = createServer((req, res) => {
    seen.push(`${req.method} ${req.url} host=${req.headers.host}`);
    req.resume();
    req.on("end", () => res.end("{}"));
  });
  await new Promise<void>((resolve) => product.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(product.address() as { port: number }).port}`;
  try {
    const { channel } = recordingChannel();
    const fixture = await runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl: `${origin}/m` }).open(Date.now());
    assert.ok(fixture?.holdLifecycleRequest && fixture.routeRequest);
    const href = `${origin}/pdpp/v1/grant-lifecycle`;
    assert.equal(fixture.routeRequest(href), href, "no proxy before a hold is armed");
    const pause = await fixture.holdLifecycleRequest("write");
    assert.notEqual(fixture.routeRequest(href), href);
    const sent = fetch(fixture.routeRequest(href), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_id=g&token=t&pdpp_disposition=delete",
    });
    assert.equal(await pause.started, true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(seen, []);
    await pause.release();
    assert.equal((await sent).status, 200);
    assert.deepEqual(seen, [`POST /pdpp/v1/grant-lifecycle host=${origin.slice(7)}`]);
    await fixture.close?.();
  } finally {
    product.close();
  }
});

test("the kit's stated RFC 7009 endpoint is the fixture's revocation address, and absent without one", async () => {
  const { channel } = recordingChannel();
  const stated = runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl: "http://as/m", revocationUrl: "http://as/pdpp/v1/token/revoke" });
  assert.equal((await stated.open(Date.now()))?.revocationUrl, "http://as/pdpp/v1/token/revoke");
  const none = runLifecycleDeployment({ abilities: ALL, adapterId: "t", channel, metadataUrl: "http://as/m" });
  assert.equal((await none.open(Date.now()))?.revocationUrl, undefined);
});

test("a timed response that reaches the suite during the kill is retained and marked", async () => {
  const { calls, channel } = recordingChannel();
  const deployment = runLifecycleDeployment({
    abilities: ALL,
    adapterId: "t",
    channel,
    metadataUrl: "http://as/m",
    product: async () => ({ revokeToken: async () => await new Promise<number>((done) => setTimeout(() => done(200), 40)) }),
  });
  const fixture = await deployment.open(Date.now());
  assert.ok(fixture?.revokeToken && fixture.crashDuringRevocation);
  calls.length = 0;
  await fixture.crashDuringRevocation(0);
  assert.equal(await fixture.revokeToken("t", "refresh_token", { disposition: "delete", reportedAt: 1 }), 200, "a successful answer reached the caller");
  assert.equal(fixture.revocationAnsweredDuringKill?.(), true);
  assert.deepEqual(calls, ["prepare", "crash serving"]);
});

test("a revocation whose connection the in-request kill cut reads as interrupted, and a break without that kill ends the case", async () => {
  const { calls, channel } = recordingChannel();
  const brokenAfter = (ms: number): typeof fetch => async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    throw new TypeError("other side closed");
  };
  let breaksAfter = 40;
  const fixture = await runLifecycleDeployment({
    abilities: ALL,
    adapterId: "t",
    channel,
    metadataUrl: "http://as/m",
    product: async () => ({ revokeToken: async () => (await request("https://product.invalid", "/revoke", { fetch: brokenAfter(breaksAfter) })).status }),
  }).open(Date.now());
  assert.ok(fixture?.revokeToken && fixture.crashDuringRevocation && fixture.restartAfterRevocationCrash);
  const revoke = fixture.revokeToken;
  calls.length = 0;
  await fixture.crashDuringRevocation(0);
  assert.equal(await revoke("t", "refresh_token"), null, "the kill cut the connection");
  assert.equal(fixture.revocationAnsweredDuringKill?.(), false);
  assert.deepEqual(calls, ["prepare", "crash serving"]);
  await fixture.restartAfterRevocationCrash();

  await assert.rejects(revoke("t", "refresh_token"), /could not finish the HTTP exchange/, "no kill was armed: the break is not an interruption");
  calls.length = 0;
  breaksAfter = 0;
  await fixture.crashDuringRevocation(60);
  await assert.rejects(revoke("t", "refresh_token"), /could not finish the HTTP exchange/, "the connection broke before the kill");
  assert.deepEqual(calls, ["prepare"], "and nothing is killed after it");
});

test("a clock move asked while the product is killed starts it first, and the restart the case asks for next is not made twice", async () => {
  const { calls, channel } = recordingChannel();
  const fixture = await runLifecycleDeployment({
    abilities: ALL,
    adapterId: "t",
    channel,
    metadataUrl: "http://as/m",
    product: async () => ({ revokeToken: async () => 200 }),
  }).open(Date.now());
  assert.ok(fixture?.revokeToken && fixture.crashAfterRetainingRevocation && fixture.restartAfterRevocationCrash);
  calls.length = 0;
  await fixture.crashAfterRetainingRevocation();
  assert.equal(await fixture.revokeToken("t", "refresh_token"), null);
  await fixture.advanceTo(Date.now() + 90 * 60_000);
  await fixture.restartAfterRevocationCrash();
  assert.deepEqual(
    calls.map((call) => call.split(" ")[0]),
    ["crash", "start", "clock"],
    "killed, started for the clock move, then moved; the case's own restart adds none"
  );
});

test("a 202 acknowledgement is dropped like a 200, and a refusal that arrives after the kill began is relayed, not read as a cut connection", async () => {
  const { calls, channel } = recordingChannel();
  let answer: number | null = 202;
  let delay = 0;
  const fixture = await runLifecycleDeployment({
    abilities: ALL,
    adapterId: "t",
    channel,
    metadataUrl: "http://as/m",
    product: async () => ({ revokeToken: async () => { await new Promise((done) => setTimeout(done, delay)); return answer; } }),
  }).open(Date.now());
  assert.ok(fixture?.revokeToken && fixture.crashDuringRevocation && fixture.crashAfterRetainingRevocation && fixture.restartAfterRevocationCrash);
  await fixture.crashAfterRetainingRevocation();
  assert.equal(await fixture.revokeToken("t", "refresh_token"), null);
  await fixture.restartAfterRevocationCrash();
  calls.length = 0;
  answer = 401;
  delay = 40;
  await fixture.crashDuringRevocation(5);
  assert.equal(await fixture.revokeToken("t", "refresh_token"), 401);
  assert.deepEqual(calls, ["prepare", "crash serving"]);
});
