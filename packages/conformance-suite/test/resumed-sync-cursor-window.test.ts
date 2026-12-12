// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { ResourcesFamily, ResourceWrite } from "../src/harness/families/resources.ts";
import { compareCodePoints } from "../src/harness/record-order.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { resourceData } from "../src/harness/standins/resources-data.ts";
import { HORIZON_RECORDS, horizonCase } from "../src/tests/resource-family-sync-horizons.ts";

const seeded = resourceData();
const { instances, records, streams } = seeded.cast;
const [ordinary, deleted, reinserted, leading] = [records.shared, records.blobbed, records.deletable, records.nullTime]
  .sort(compareCodePoints) as [string, string, string, string];
const key = (instance: string, id: string) => JSON.stringify([instance, id]);
const live = (instance_id: string, id: string, title: unknown) => ({
  object: "record", stream: streams.primary, instance_id, id, data: { id, title },
});
const list = (data: readonly unknown[], more = false, cursor?: string, checkpoint?: string) =>
  Response.json({ object: "list", data, has_more: more, next_cursor: cursor, next_changes_since: checkpoint });

interface Options {
  readonly expiry?: "once" | "always";
  readonly windowMs?: number;
  readonly contradict?: boolean;
  readonly noReset?: boolean;
  /** The server refuses a grant listing two instances (Core 1184, 1398), so the case reads one instance alone. */
  readonly fanInRefused?: boolean;
}

/** An in-process HTTP stand-in: no service, target, token or network. */
function fixture(t: TestContext, options: Options) {
  const baseline = () => new Map([ordinary, deleted, reinserted, leading].map((id) =>
    [key(instances.first, id), "seeded"] as const));
  let stored: Map<string, unknown> = baseline();
  let attempt = 0;
  let now = 0;
  let writes = 0;
  let resets = 0;
  let frozen: Map<string, unknown> | undefined;
  const calls: string[] = [];
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "fetch", (input: URL | string, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    assert.equal(url.origin, "http://fixture.invalid");
    assert.equal(url.pathname, "/v1/streams/" + streams.primary + "/records");
    assert.equal(new Headers(init?.headers).has("Authorization"), false);
    now += 12;
    const since = url.searchParams.get("changes_since");
    const cursor = url.searchParams.get("cursor");
    const id = (page: string) => attempt + ":" + page;
    if (since === "beginning") {
      calls.push("beginning");
      assert.deepEqual(stored, baseline(), "a retry must not begin against the first attempt's mutations");
      attempt++;
      return Promise.resolve(list([ordinary, deleted, reinserted, leading].map((record) =>
        live(instances.first, record, stored.get(key(instances.first, record)))), false, undefined, id("h0")));
    }
    if (since === id("h0") && cursor === null) {
      calls.push("first");
      assert.equal(writes, 4);
      frozen = new Map(stored);
      return Promise.resolve(list([live(instances.first, leading, frozen.get(key(instances.first, leading)))],
        true, id("one")));
    }
    if (since === id("h0") && cursor === id("one")) {
      calls.push("one");
      assert.equal(writes, options.fanInRefused ? 9 : 11, "the original post-page-one race must still run");
      assert.equal(stored.has(key(instances.first, deleted)), false);
      assert.notEqual(frozen?.get(key(instances.first, ordinary)), stored.get(key(instances.first, ordinary)));
      return Promise.resolve(list([live(instances.first, ordinary, options.contradict
        ? stored.get(key(instances.first, ordinary))
        : frozen?.get(key(instances.first, ordinary)))], true, id("two")));
    }
    if (since === id("h0") && cursor === id("two")) {
      calls.push("two");
      if (options.expiry === "always" || (options.expiry === "once" && attempt === 1)) {
        return Promise.resolve(Response.json({ error: { code: "cursor_expired" } }, { status: 410 }));
      }
      return Promise.resolve(list([], false, undefined, id("h1")));
    }
    const next = [
      ...(options.fanInRefused ? [] : [ordinary, records.added]).map((record) =>
        live(instances.second, record, stored.get(key(instances.second, record)))),
      ...[ordinary, reinserted, records.added].map((record) =>
        live(instances.first, record, stored.get(key(instances.first, record)))),
      { object: "record", stream: streams.primary, instance_id: instances.first, id: deleted, deleted: true },
    ].sort((a, b) => compareCodePoints(b.instance_id, a.instance_id) || compareCodePoints(b.id, a.id));
    assert.equal(since, id("h1"), "only the terminal checkpoint from this attempt may be used");
    if (cursor === null) {
      calls.push("next first");
      return Promise.resolve(list(next.slice(0, 3), true, id("next")));
    }
    assert.equal(cursor, id("next"));
    calls.push("next terminal");
    return Promise.resolve(list(next.slice(3), false, undefined, id("h2")));
  });
  const family: ResourcesFamily = {
    kind: "resources",
    limits: [],
    queryBase: "http://fixture.invalid/v1",
    resource: "http://fixture.invalid",
    protectedUrl: "http://fixture.invalid/v1/streams",
    fixture: { cast: seeded.cast, streams: seeded.streamFixtures, sourceId: "fixture", blobs: [] },
    grant: (selections) =>
      options.fanInRefused && selections.some(({ instanceIds }) => instanceIds.length > 1)
        ? Promise.reject(new ProductAnswer("authorization.review", { status: 400, body: { error: "unsupported_instance_fan_in" } }))
        : Promise.resolve({ grantId: "synthetic", token: "" }),
    controls: {
      write(change: ResourceWrite) {
        assert.equal(change.stream, streams.primary);
        writes++;
        const address = key(change.instanceId, change.id);
        if (change.kind === "remove") {
          stored.delete(address);
        } else {
          stored.set(address, change.data.title);
        }
        return Promise.resolve();
      },
    },
    ...(!options.noReset && {
      beforeCase: () => {
        calls.push("reset");
        resets++;
        stored = baseline();
        frozen = undefined;
        writes = 0;
        return Promise.resolve();
      },
    }),
    ...(options.windowMs !== undefined && { resumedSyncCursorLifetimeMs: options.windowMs }),
  };
  return {
    calls,
    resets: () => resets,
    async run() {
      const result = await horizonCase.run(family);
      assert.ok("byRecord" in result);
      assert.deepEqual(Object.keys(result.byRecord), HORIZON_RECORDS);
      return Object.values(result.byRecord);
    },
  };
}

const completed = ["beginning", "first", "one", "two", "next first", "next terminal"];
const expired = ["beginning", "first", "one", "two"];

test("normal paging decides all eight records without restarting either session", async (t) => {
  const standIn = fixture(t, {});
  assert.deepEqual((await standIn.run()).map(({ outcome }) => outcome), HORIZON_RECORDS.map(() => "pass"));
  assert.deepEqual(standIn.calls, completed);
  assert.equal(standIn.resets(), 0);
});

test("one allowed expiry discards the partial session, restores the fixture, and decides all eight records", async (t) => {
  const standIn = fixture(t, { expiry: "once" });
  assert.deepEqual((await standIn.run()).map(({ outcome }) => outcome), HORIZON_RECORDS.map(() => "pass"));
  assert.deepEqual(standIn.calls, [...expired, "reset", ...completed]);
  assert.equal(standIn.resets(), 1);
});

test("two allowed expiries without independent lifetime evidence leave continuation retention Not run", async (t) => {
  const standIn = fixture(t, { expiry: "always" });
  const observations = await standIn.run();
  assert.ok(observations.every((row) => row.outcome === "not-run" && row.reason.code === "input:sync-continuation-retained"));
  assert.deepEqual(standIn.calls, [...expired, "reset", ...expired]);
});

test("a proven lifetime shorter than each attempted continuation yields a named Not run", async (t) => {
  const standIn = fixture(t, { expiry: "always", windowMs: 5 });
  const observations = await standIn.run();
  assert.ok(observations.every((row) => row.outcome === "not-run" && row.reason.code === "input:sync-cursor-lifetime"));
  assert.deepEqual(standIn.calls, [...expired, "reset", ...expired]);
});

test("a second expiry alone does not make an advertised usable lifetime too short", async (t) => {
  const standIn = fixture(t, { expiry: "always", windowMs: 12 });
  const observations = await standIn.run();
  assert.ok(observations.every((row) => row.outcome === "not-run" && row.reason.code === "input:sync-continuation-retained"));
  assert.equal(standIn.resets(), 1);
});

test("a decoded contradiction before expiry survives instead of being retried away", async (t) => {
  const standIn = fixture(t, { expiry: "once", contradict: true });
  assert.equal((await standIn.run()).filter(({ outcome }) => outcome === "fail").length, 2);
  assert.deepEqual(standIn.calls, expired);
});

test("without a fixture reset or a new isolated instance, no second session starts", async (t) => {
  const standIn = fixture(t, { expiry: "once", noReset: true });
  assert.ok((await standIn.run()).every((row) => row.outcome === "inconclusive" && row.reason.code === "rerun"));
  assert.deepEqual(standIn.calls, expired);
});

test("a one-instance grant judges the freeze on the first instance: 8.L2255a passes, only the two-instance order stays open", async (t) => {
  const standIn = fixture(t, { fanInRefused: true });
  const observations = await standIn.run();
  const outcomes = Object.fromEntries(HORIZON_RECORDS.map((id, index) => [id, observations[index]?.outcome]));
  assert.equal(outcomes["8.L2255a"], "pass");
  assert.equal(outcomes["8.12-17"], "pass");
  assert.notEqual(outcomes["8.L2245e"], "pass");
  assert.deepEqual(standIn.calls, completed);
});

test("a one-instance grant still fails 8.L2255a when a later page replaces a pinned record", async (t) => {
  const standIn = fixture(t, { fanInRefused: true, contradict: true });
  const observations = await standIn.run();
  assert.equal(observations[HORIZON_RECORDS.indexOf("8.L2255a")]?.outcome, "fail");
});
