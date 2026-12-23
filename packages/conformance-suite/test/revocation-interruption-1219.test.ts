// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { revocationInterruption } from "../src/harness/families/revocation-interruption.ts";

test("a response received during the kill does not decide either timed sweep verdict", async () => {
  const { judgeInRequestOrdering, judgeInRequestRetention } = await import("../src/tests/lifecycle-revocation.ts");
  const before = { afterMs: 2, answered: false, state: "untouched" as const, detail: "fixture" };
  const complete = { afterMs: 4, answered: false, state: "complete" as const, detail: "fixture" };
  const overlap = { ...complete, answered: true, answeredDuringKill: true as const };
  const split = { ...overlap, state: "ended-without-disposition" as const, retry: "lost" as const };
  for (const judge of [judgeInRequestOrdering, judgeInRequestRetention]) {
    assert.equal(judge([before, overlap]).outcome, "not-run");
    const decided = judge([before, complete, split]);
    assert.ok(decided.outcome === "pass" || ("observedPass" in decided && decided.observedPass), JSON.stringify(decided));
    assert.equal(judge([before, complete, { ...complete, state: "ended-without-disposition", retry: "lost" }]).outcome, "fail");
  }
});

function channel() {
  const calls: string[] = [];
  return {
    calls,
    crash: async () => void calls.push("crash"),
    startAgain: async (configuration?: Readonly<Record<string, unknown>>) => void calls.push(`start ${JSON.stringify(configuration)}`),
    moveClock: async (move: { readonly advance: number }) => void calls.push(`clock ${move.advance}`),
  };
}

test("an armed revocation is acknowledged, then the product is killed and the answer is dropped", async () => {
  const run = channel();
  const interruption = revocationInterruption(run, { clock: true, configuration: { durable: true } });
  await interruption.crashAfterNextRevocation();
  await assert.rejects(interruption.around(async () => ({ status: 200 })));
  assert.deepEqual(run.calls, ["crash"]);
  await interruption.restart();
  assert.deepEqual(run.calls, ["crash", 'start {"durable":true}']);
  // The arming is spent: the next revocation passes through.
  assert.deepEqual(await interruption.around(async () => ({ status: 200 })), { status: 200 });
  assert.equal(run.calls.length, 2);
});

test("a revocation the product refused retained nothing, so no kill follows and the refusal is relayed", async () => {
  const run = channel();
  const interruption = revocationInterruption(run, { clock: true, configuration: {} });
  await interruption.crashAfterNextRevocation();
  assert.deepEqual(await interruption.around(async () => ({ status: 400 })), { status: 400 });
  assert.deepEqual(run.calls, []);
});

test("any 2xx acknowledges the revocation, so the product is killed after a 202 as well", async () => {
  const run = channel();
  const interruption = revocationInterruption(run, { clock: true, configuration: {} });
  await interruption.crashAfterNextRevocation();
  await assert.rejects(interruption.around(async () => ({ status: 202 })));
  assert.deepEqual(run.calls, ["crash"]);
});

test("the clock moves by the launcher, once for what is still ahead, and not past the short-move cap", async () => {
  const run = channel();
  const interruption = revocationInterruption(run, { clock: true, configuration: {}, now: () => 1_000_000 });
  await interruption.advanceTo(1_000_000 + 60_000);
  await interruption.advanceTo(1_000_000 + 60_000);
  assert.deepEqual(run.calls, ["clock 60"]);
  await assert.rejects(interruption.advanceTo(1_000_000 + 400_000), /short move/);
});

test("the consumed-grant sweep issues a grant for every coarse kill point and every refined one, and no more than the case time allows", async () => {
  const { CONSUMED_GRANTS, IN_REQUEST_KILL_MS, REFINED_POINTS_ROOM } = await import("../src/tests/lifecycle-revocation.ts");
  assert.ok(CONSUMED_GRANTS >= IN_REQUEST_KILL_MS.length + REFINED_POINTS_ROOM);
  assert.ok(CONSUMED_GRANTS <= 16);
});

test("a read whose connection breaks off after a kill is taken again, and any other stop or a lasting break ends the case", async () => {
  const { pastBrokenExchange } = await import("../src/tests/lifecycle-revocation.ts");
  const { request } = await import("../src/harness/http.ts");
  const { stop } = await import("../src/harness/stop.ts");
  const pauses: number[] = [];
  const pause = async (ms: number) => void pauses.push(ms);
  const answeringAt = (attempt: number) => {
    let sent = 0;
    const answer: typeof fetch = async () => {
      sent += 1;
      if (sent < attempt) throw new TypeError("other side closed");
      return new Response("{}", { status: 200 });
    };
    return { count: () => sent, read: () => request("https://product.invalid", "/grants", { fetch: answer }) };
  };
  const settling = answeringAt(3);
  assert.equal((await pastBrokenExchange(settling.read, pause)).status, 200);
  assert.deepEqual([settling.count(), pauses.length], [3, 2]);
  const gone = answeringAt(99);
  await assert.rejects(pastBrokenExchange(gone.read, pause), /could not finish the HTTP exchange/);
  assert.equal(gone.count(), 3);
  let steps = 0;
  await assert.rejects(pastBrokenExchange(async () => { steps += 1; throw stop.rerun("The product gave no decision."); }, pause), /no decision/);
  assert.equal(steps, 1);
});
