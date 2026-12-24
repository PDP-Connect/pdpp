// The case channel (src/run/case-channel.ts): a case in the executor's child asks the run command to act on the product,
// and the run performs and confirms every action itself. Run against a real version 3 run with the fixture launcher, and
// against broken twins: a product that does not restart, a clock that does not move, a crash that leaves the server up.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { type CaseChannelClient, caseChannelClient } from "../src/harness/case-channel-client.ts";
import { CaseStop } from "../src/harness/stop.ts";
import { type ChannelContext, openCaseChannel } from "../src/run/case-channel.ts";
import type { Executor, ExecContext, InstanceView } from "../src/run/executor.ts";
import { LoopbackGrants } from "./fixtures/loopback-grant.ts";
import { fixtureProduct3, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

/** An executor that opens the channel as the suite executor does and drives it through the client, over the socket. */
const throughChannel = (body: (client: ReturnType<typeof caseChannelClient>, context: ExecContext) => Promise<void>): Executor => ({
  name: "channel",
  async run(context) {
    const channel = await openCaseChannel(context, context.privateDir);
    try {
      await body(caseChannelClient(channel.address, context.token), context);
    } finally {
      await channel.close();
    }
    return { rows: [passRow()], notes: [], exit: 0 };
  },
});

const withClock = (flags: string[] = []) => fixtureProduct3({ flags, verbs: ["prepare", "up", "down", "release", "clock"] });

test("a case crashes, restarts, stops, copies and restores state, moves the clock and starts a second instance through the run", async () => {
  const seen: Record<string, unknown> = {};
  const result = await runCaptured(
    withClock(),
    throughChannel(async (client, context) => {
      seen.abilities = await client.abilities();
      await client.moveClock({ advance: 3600 });
      seen.crash = await client.crash();
      await client.startAgain();
      seen.stop = await client.stopProduct();
      seen.events = await client.operatorEvents();
      const handle = await client.saveState();
      await client.restoreState(handle);
      await client.startAgain();
      const second = await client.secondInstance({ restoreFrom: handle });
      seen.secondHealth = second.health;
      seen.firstHealth = context.instance().health;
      seen.secondAs = second.values.as;
      seen.secondStop = await second.stop();
      const other = await openCaseChannel(context, context.privateDir);
      seen.wrongToken = await caseChannelClient(other.address, "not-the-token")
        .crash()
        .then(() => "accepted", (error: Error) => error.message);
      await other.close();
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.deepEqual(seen.abilities, { crash: true, startAgain: true, stopProduct: true, state: true, clock: true, lifetimes: true, secondInstance: true, fault: false });
  // A version 3 crash kills the `up` group first, so the sweep after it may find nothing more: the count can be 0. That the
  // server went down is what the channel checked before it answered.
  assert.equal(typeof (seen.crash as { killed: number }).killed, "number");
  assert.deepEqual(seen.stop, { clean: true });
  assert.match(String(seen.events), /"kind":"stopping"/u);
  assert.notEqual(seen.secondHealth, seen.firstHealth);
  assert.deepEqual(seen.secondStop, { clean: true });
  assert.match(String(seen.secondAs), /^http:\/\/127\.0\.0\.1:\d+$/u);
  assert.match(String(seen.wrongToken), /run token as a bearer credential/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("a run chooses its ports below the range a system gives to other connections", async () => {
  const chosen: number[] = [];
  const grants = new LoopbackGrants();
  try {
    const result = await runCaptured(withClock(), throughChannel(async () => undefined), {
      portChosen: (port) => {
        chosen.push(port);
        grants.allow(port);
      },
    });
    assert.equal(result.exit, 0, result.stderr);
  } finally {
    grants.revoke();
  }
  assert.ok(chosen.length > 0 && chosen.every((port) => port >= 20_000 && port < 32_768), chosen.join(", "));
});

test("a crash of the serving process kills only what serves the health address, found beforehand or not", async () => {
  const killed: number[] = [];
  let refused = "";
  const result = await runCaptured(
    withClock(),
    throughChannel(async (client) => {
      await client.prepareServingCrash?.();
      killed.push((await client.crash("serving")).killed);
      await client.startAgain();
      killed.push((await client.crash("serving")).killed);
      await client.startAgain();
      refused = await client.crash("everything" as "serving").then(() => "accepted", (error: Error) => error.message);
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.ok(killed.length === 2 && killed.every((count) => count > 0), JSON.stringify(killed));
  const notes = JSON.stringify(result.manifest);
  assert.equal(notes.match(/process\(es\) of the serving process of instance/gu)?.length, 2, notes);
  assert.match(refused, /no scope, or the scope serving/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("broken twin: a serving process that something starts again at once is killed with the whole product", async () => {
  const scopes: (string | undefined)[] = [];
  const run = await fakeRun({
    crash: async (scope) => {
      scopes.push(scope);
      if (scope === undefined) await new Promise<void>((done) => { run.product.close(() => done()); run.product.closeAllConnections(); });
      return 1;
    },
  });
  try {
    assert.deepEqual(await run.client.crash("serving"), { killed: 2 });
    assert.deepEqual(scopes, ["serving", undefined]);
  } finally {
    await run.close();
  }
});

test("broken twin: a serving process whose authorization server is another process is killed with the whole product", async () => {
  for (const [status, expected] of [[404, ["serving", undefined]], [502, ["serving"]]] as const) {
    const authorization = createServer((_request, response) => { response.statusCode = status; response.end(); });
    await new Promise<void>((done) => authorization.listen(0, "127.0.0.1", () => done()));
    const as = `http://127.0.0.1:${(authorization.address() as { port: number }).port}`;
    const scopes: (string | undefined)[] = [];
    const view = { health: "http://127.0.0.1:9/health", n: 1, values: { as } } as unknown as InstanceView;
    const run = await fakeRun({
      instance: () => view,
      crash: async (scope) => {
        scopes.push(scope);
        if (scope === undefined) await new Promise<void>((done) => { authorization.close(() => done()); authorization.closeAllConnections(); });
        return 1;
      },
    });
    try {
      await run.client.crash("serving");
      assert.deepEqual(scopes, expected, `HTTP ${status}`);
    } finally {
      await run.close();
      authorization.closeAllConnections();
      if (authorization.listening) await new Promise<void>((done) => authorization.close(() => done()));
    }
  }
});

test("broken twin: a product that does not start again on its state folder is an error, not a restart", async () => {
  let said = "";
  const result = await runCaptured(
    withClock(["--no-restart"]),
    throughChannel(async (client) => {
      await client.crash();
      said = await client.startAgain().then(() => "restarted", (error: Error) => error.message);
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.match(said, /could not start-again: .*will not start again/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("broken twin: a clock verb that moves the product's clock by another amount is an error, and the channel refuses the run", async () => {
  let said = "";
  let refusal: string | undefined;
  const result = await runCaptured(
    withClock(["--clock-wrong"]),
    {
      name: "channel",
      async run(context) {
        const channel = await openCaseChannel(context, context.privateDir);
        said = await caseChannelClient(channel.address, context.token).moveClock({ advance: 600 }).then(() => "moved", (error: Error) => error.message);
        refusal = channel.refusal();
        await channel.close();
        return { rows: [passRow()], notes: [], exit: 0 };
      },
    },
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.match(said, /could not clock: .*Date header by 6(09|10|11) s, not 600 s/u);
  assert.match(String(refusal), /6(09|10|11) s, not 600 s/u);
});

test("a clock move asked of a stopped product stops the case, not the run; the clock is settled by what the product shows", async () => {
  let skewMs = 0;
  const health = createServer((_request, response) => {
    response.setHeader("date", new Date(Date.now() + skewMs).toUTCString());
    response.end("{}");
  });
  await new Promise<void>((done) => health.listen(0, "127.0.0.1", () => done()));
  const up = `http://127.0.0.1:${(health.address() as { port: number }).port}`;
  const down = "http://127.0.0.1:9";
  const asked = async (address: string, offset: number, act: (client: CaseChannelClient) => Promise<void>, refuses = false) => {
    skewMs = offset;
    const moves: string[] = [];
    const run = await fakeRun({
      instance: () => ({ health: address, n: 1, values: {} }) as unknown as InstanceView,
      clock: async (move, seconds) => {
        if (refuses) throw new Error("The launcher's `clock` exited 1");
        moves.push(`${move} ${seconds}`);
        return "moved";
      },
    });
    try {
      const said = await act(run.client).then(() => "done", (error: Error) => error.message);
      return { moves, said, refusal: run.refusal() };
    } finally {
      await run.close();
    }
  };
  const settle = (client: CaseChannelClient) => client.settleClock();
  const move = (client: CaseChannelClient) => client.moveClock({ advance: 60 });
  try {
    const stopped = await asked(down, 0, move, true);
    assert.match(stopped.said, /exited 1/u);
    assert.equal(stopped.refusal, undefined);
    // Broken twin: the same refusal from a running product leaves its clock unknown, so the run is refused.
    assert.match(String((await asked(up, 0, move, true)).refusal), /exited 1/u);
    const unread = await asked(down, 0, settle);
    assert.match(unread.said, /not running/u);
    assert.deepEqual([unread.moves, unread.refusal], [[], undefined]);
    assert.deepEqual(await asked(up, 0, settle), { moves: [], said: "done", refusal: undefined });
    for (const [offset, direction] of [[120_000, "set-back"], [-120_000, "advance"]] as const) {
      const settled = await asked(up, offset, settle);
      assert.equal(settled.said, "done");
      assert.match(settled.moves.join(), new RegExp(`^${direction} 1(19|20|21)$`, "u"));
    }
  } finally {
    health.closeAllConnections();
    await new Promise<void>((done) => health.close(() => done()));
  }
});

test("no clock verb: the channel says so and a clock move is refused", async () => {
  let abilities: unknown;
  let said = "";
  const result = await runCaptured(
    fixtureProduct3(),
    throughChannel(async (client) => {
      abilities = await client.abilities();
      said = await client.moveClock({ advance: 5 }).then(() => "moved", (error: Error) => error.message);
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.equal((abilities as { clock: boolean }).clock, false);
  assert.match(said, /offers no `clock` verb/u);
});

/** A run context whose product is a plain local server the test controls: the twins below misbehave on purpose. */
async function fakeRun(overrides: Partial<ChannelContext>) {
  const product = createServer((_request, response) => response.end("ok"));
  await new Promise<void>((done) => product.listen(0, "127.0.0.1", () => done()));
  const port = (product.address() as { port: number }).port;
  const view = { health: `http://127.0.0.1:${port}/health`, n: 1 } as InstanceView;
  const context: ChannelContext = {
    token: "t".repeat(32),
    parameters: { addresses: {}, contract: "", instance: { kind: "throwaway" }, subject: { id: "channel-test" } },
    clock: async () => "moved",
    startSecond: async () => view,
    endSecond: async () => ({ clean: true }),
    instance: () => view,
    crash: async () => 0,
    startAgain: async () => view,
    stopProduct: async () => ({ clean: true }),
    saveState: () => "",
    restoreState: () => undefined,
    ...overrides,
  };
  const { Root } = await import("../src/run/safe-remove.ts");
  const dir = Root.make("pdpp-test-");
  const channel = await openCaseChannel(context, dir.path);
  return {
    client: caseChannelClient(channel.address, context.token),
    refusal: channel.refusal,
    product,
    close: async () => {
      await channel.close();
      await new Promise<void>((done) => product.close(() => done()));
      dir.dispose();
    },
  };
}

test("broken twin: a crash that leaves the server answering is an error the run observed", async () => {
  const run = await fakeRun({});
  try {
    await assert.rejects(run.client.crash(), /crashed the product .* but the product's health address .* still answers/u);
  } finally {
    await run.close();
  }
});

test("broken twin: a start that returns while nothing answers is an error, not a restart", async () => {
  const run = await fakeRun({});
  run.product.close();
  try {
    await assert.rejects(run.client.startAgain(), /started the product again, but the product's health address .* does not answer/u);
  } finally {
    await run.close().catch(() => undefined);
  }
});

test("a start that may be refused answers the launcher's own output when the product does not come up, and an ordinary start of the same product is still an error", async () => {
  const run = await fakeRun({ startAgainMayRefuse: async () => ({ started: false, diagnostic: "operator-diagnostic: cannot validate" }) });
  try {
    assert.deepEqual(await run.client.startAgainMayRefuse?.(), { started: false, diagnostic: "operator-diagnostic: cannot validate" });
  } finally {
    await run.close();
  }
  const none = await fakeRun({});
  try {
    await assert.rejects(none.client.startAgainMayRefuse?.() ?? Promise.reject(new Error("no member")), /cannot start a product that may refuse/u);
  } finally {
    await none.close();
  }
});

test("the fault action: a stored-state fault needs the instance stopped, a live fault needs it up, and a name outside the closed list or one the kit does not offer is refused", async () => {
  const up = createServer((_request, response) => response.end("ok"));
  await new Promise<void>((resolve) => up.listen(0, "127.0.0.1", resolve));
  const upUrl = `http://127.0.0.1:${(up.address() as { port: number }).port}`;
  const down = createServer();
  await new Promise<void>((resolve) => down.listen(0, "127.0.0.1", resolve));
  const downUrl = `http://127.0.0.1:${(down.address() as { port: number }).port}`;
  await new Promise<void>((resolve) => down.close(() => resolve()));
  const ran: string[] = [];
  const context = (health: string, offered: boolean) =>
    ({
      token: "t",
      instance: () => ({ health, operatorEvents: "x" }) as unknown as InstanceView,
      parameters: { launcher: { command: [], verbs: ["up", "fault"] } },
      fault: async (flags: readonly string[]) => {
        const [name, , argument] = flags;
        ran.push(`${name} ${argument ?? ""}`.trim());
        return offered ? { outcome: "done" as const, stdout: `out:${name}` } : { outcome: "not-offered" as const, stdout: "" };
      },
    }) as unknown as ChannelContext;
  // The socket folder is made the way the run makes its private folders, under the temp folder: it does not depend on
  // the user's home having a `.tmp`. The `up` server is closed on every exit, because a listening server keeps this
  // file's process alive and the runner waits on it: a failure here used to hold the whole shard until it was cancelled.
  const { Root } = await import("../src/run/safe-remove.ts");
  const dir = Root.make("pdpp-test-");
  try {
    const asked = async (health: string, offered: boolean, name: string, argument?: string) => {
      const channel = await openCaseChannel(context(health, offered), dir.path);
      try {
        return await caseChannelClient(channel.address, "t").fault(name, argument).then((out) => out, (error: Error) => (error instanceof CaseStop ? error.outcome.reason.code : error.message));
      } finally {
        await channel.close();
      }
    };
    assert.equal(await asked(downUrl, true, "database-copy", "main-1"), "out:database-copy");
    assert.match(await asked(upUrl, true, "history-loss"), /still answers/u);
    assert.match(await asked(downUrl, true, "child-write-arm", "g"), /does not answer/u);
    assert.equal(await asked(upUrl, true, "history-devices"), "out:history-devices");
    assert.match(await asked(upUrl, true, "drop-everything"), /closed list/u);
    assert.equal(await asked(downUrl, false, "database-copy", "x"), "control:launcher.fault.database-copy", "a fault the kit does not offer is a missing control, not an error");
    // The stored-state faults of the authorization store are made on a stopped instance, like history loss.
    assert.match(await asked(upUrl, true, "store-emptied"), /still answers/u);
    assert.equal(await asked(downUrl, true, "store-version-unsupported"), "out:store-version-unsupported");
    assert.equal(await asked(downUrl, true, "store-shape-malformed"), "out:store-shape-malformed");
    // The product's clock for its next start is set on a stopped instance.
    assert.equal(await asked(downUrl, true, "wall-clock-offset", "-150"), "out:wall-clock-offset");
    assert.match(await asked(upUrl, true, "wall-clock-offset", "0"), /still answers/u);
    assert.deepEqual(ran, ["database-copy main-1", "history-devices", "database-copy x", "store-version-unsupported", "store-shape-malformed", "wall-clock-offset -150"]);
  } finally {
    await new Promise<void>((resolve) => up.close(() => resolve()));
    dir.dispose();
  }
});

test("a fault that brings the product back with a credential made again leaves the run's context holding the new one", async () => {
  const seen: { context?: string; said?: unknown } = {};
  const result = await runCaptured(
    fixtureProduct3({ verbs: ["prepare", "up", "down", "release", "fault"] }),
    throughChannel(async (client, context) => {
      seen.said = await client.storedFault?.("floor-emptied", "grt_1");
      seen.context = JSON.parse(readFileSync(context.instance().contextFile, "utf8")).env.FIXTURE_SECRET;
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  assert.deepEqual(seen.said, { before: { version: "1.0.0" }, after: { version: "9000.1.0" } });
  assert.equal(seen.context, "s3cret-made-again-after-fault");
});

test("search-state: the run reports whether each value occurs in the state folder, as booleans, and refuses a malformed ask", async () => {
  const seen: Record<string, unknown> = {};
  const result = await runCaptured(
    withClock(),
    throughChannel(async (client, context) => {
      const { writeFileSync } = await import("node:fs");
      const { join } = await import("node:path");
      writeFileSync(join(context.instance().stateDir, "store.db"), "header token-in-the-store trailer");
      seen.search = await client.searchState?.(["token-in-the-store", "absent-value"]);
      seen.empty = await client.searchState?.([]).then(() => "accepted", (error: Error) => error.message);
    }),
  );
  assert.equal(result.exit, 0, result.stderr);
  const search = seen.search as { files: number; found: boolean[] };
  assert.ok(search.files >= 1);
  assert.deepEqual(search.found, [true, false]);
  assert.match(String(seen.empty), /search-state takes 1 to 64 non-empty strings/u);
});
