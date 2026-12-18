// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proofs for 4.2-4: an RS must not read an unrecognized stream semantic as
// append_only or mutable_state.
//
// Protected risk: the case credits an RS that rewrites, or reports an append-only
// conflict for, a stream it cannot recognize; or it credits a run whose known-
// semantics controls never showed the two behaviors, or whose unrecognized stream
// shows neither because nothing was exercised.
//
// The model keeps real per-stream record state and applies the producer rule that
// its semantics value selects. Each defect changes only how the unrecognized
// stream is treated. The case reads the owner detail through loopback HTTP, as it
// does against a target, and the fixture's `write` is the model's producer path.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type { FixtureRecordWrite, RecordOperatorFixture } from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { UNRECOGNIZED_SEMANTICS_CASES } from "../src/tests/unrecognized-semantics.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Treatment =
  | "append_only"
  | "mutable_state"
  | "refuse"
  | "refuse-rewrite-only"
  | "ignore-rewrite"
  | "store-despite-rejecting";
type Outcome = "accepted" | "duplicate" | "conflict" | "rejected";

const OWNER = "owner-token";
const INSTANCE = "semantics-instance";
const UNRECOGNIZED = "future_semantics";

interface Stored {
  readonly data: Record<string, unknown>;
  readonly emitted_at: string;
}

/** One loopback RS whose three streams treat writes by `treatments`. */
async function run(
  treatments: Readonly<Partial<Record<string, Treatment>>>,
  options: {
    semantics?: string;
    /** Changes the producer path's report after it has acted. */
    report?: (outcome: Outcome, call: number) => Outcome;
    missingStream?: boolean;
  } = {}
) {
  const store = new Map<string, Map<string, Stored>>();
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://fixture.invalid");
    if (incoming.headers["pdpp-version"] === "0.1") {
      response.setHeader("PDPP-Version", "0.1");
    }
    const [, , , stream, , key] = url.pathname.split("/");
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (incoming.headers.authorization !== `Bearer ${OWNER}` || !stream) {
      return reply(404, { error: { code: "not_found" } });
    }
    if (options.missingStream && stream === "future") {
      return reply(404, { error: { code: "not_found" } });
    }
    if (!key) {
      const data = [...(store.get(stream) ?? [])].map(([id, stored]) => ({
        object: "record",
        stream,
        id,
        instance_id: INSTANCE,
        ...stored,
      }));
      return reply(200, { object: "list", data, has_more: false, next_changes_since: "checkpoint" });
    }
    const row = store.get(stream)?.get(decodeURIComponent(key));
    return row
      ? reply(200, { object: "record", stream, id: decodeURIComponent(key), instance_id: INSTANCE, ...row })
      : reply(404, { error: { code: "not_found" } });
  });
  await listenLoopback(server);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const write =
      (stream: string, treatment: Treatment) =>
      (input: FixtureRecordWrite): Promise<Outcome> => {
        const rows = store.get(stream) ?? new Map<string, Stored>();
        store.set(stream, rows);
        const key = String(input.key);
        const existing = rows.get(key);
        const next = { data: { ...input.data }, emitted_at: input.emitted_at };
        if (treatment === "refuse" || (treatment === "refuse-rewrite-only" && existing)) {
          return Promise.resolve("rejected");
        }
        if (treatment === "store-despite-rejecting") {
          if (!existing) {
            rows.set(key, next);
          }
          return Promise.resolve("rejected");
        }
        if (!existing) {
          rows.set(key, next);
          return Promise.resolve("accepted");
        }
        if (treatment === "append_only") {
          return Promise.resolve("conflict");
        }
        if (treatment === "ignore-rewrite") {
          return Promise.resolve("accepted");
        }
        rows.set(key, next);
        return Promise.resolve("accepted");
      };
    const fixtureFor = (stream: string, treatment: Treatment): RecordOperatorFixture => ({
      instanceId: INSTANCE,
      ownerToken: OWNER,
      stream,
      write: write(stream, treatment),
    });
    const reported = (fixture: RecordOperatorFixture): RecordOperatorFixture => {
      let calls = 0;
      const { report } = options;
      return report
        ? {
            ...fixture,
            write: async (input) => {
              calls += 1;
              return report(await fixture.write(input), calls);
            },
          }
        : fixture;
    };
    const adapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
      recordOperatorFixture: (semantics: "append_only" | "mutable_state") =>
        Promise.resolve(fixtureFor(`control_${semantics}`, treatments[semantics] ?? semantics)),
      unrecognizedSemanticsFixture: () =>
        Promise.resolve({
          ...reported(fixtureFor("future", treatments.unrecognized ?? "refuse")),
          semantics: options.semantics ?? UNRECOGNIZED,
        }),
    } as unknown as TargetAdapter;
    const [testCase] = UNRECOGNIZED_SEMANTICS_CASES;
    assert.ok(testCase);
    return await runCase(testCase, makeContext(adapter, []));
  } finally {
    await closeLoopback(server);
  }
}

describe("4.2-4 unrecognized stream semantics", () => {
  it("is credited when the unrecognized stream refuses the rewrite and keeps the record", async () => {
    for (const unrecognized of ["refuse", "refuse-rewrite-only"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each treatment needs a fresh loopback RS.
      const result = await run({ unrecognized });
      assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    }
  });

  it("fails an RS that gives the unrecognized stream the append-only conflict", async () => {
    const result = await run({ unrecognized: "append_only" });
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.ok(legacyDetail(result).includes("append-only conflict"), legacyDetail(result));
  });

  it("fails an RS that gives the unrecognized stream the mutable replacement", async () => {
    const result = await run({ unrecognized: "mutable_state" });
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.ok(legacyDetail(result).includes("like mutable_state"), legacyDetail(result));
  });

  it("does not credit a rewrite it cannot classify", async () => {
    const result = await run({ unrecognized: "ignore-rewrite" });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.ok(legacyDetail(result).includes("neither known behavior nor an explicit refusal"), legacyDetail(result));
  });

  it("skips when a known-semantics control does not show its behavior", async () => {
    for (const control of ["append_only", "mutable_state"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each treatment needs a fresh loopback RS.
      const result = await run({ [control]: "ignore-rewrite" });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${control}: ${legacyDetail(result)}`);
      assert.ok(legacyDetail(result).includes("controls did not show"), legacyDetail(result));
    }
  });

  it("skips when the fixture's value is one Core recognizes", async () => {
    for (const semantics of ["append_only", "mutable_state", ""]) {
      // biome-ignore lint/performance/noAwaitInLoops: each value needs a fresh loopback RS.
      const result = await run({}, { semantics });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified");
      assert.ok(legacyDetail(result).includes("empty or one that Core recognizes"), legacyDetail(result));
    }
  });

  it("skips without the fixture hook", async () => {
    const adapter = { baseUrl: "http://127.0.0.1:1" } as unknown as TargetAdapter;
    const [testCase] = UNRECOGNIZED_SEMANTICS_CASES;
    assert.ok(testCase);
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.ok(legacyDetail(result).includes("unrecognizedSemanticsFixture"), legacyDetail(result));
  });
});

describe("4.2-4 an observed behavior is not hidden by a broken control or credited to a rejection that proves nothing", () => {
  it("fails a replacement or conflict on the unrecognized stream although a control did not show its behavior", async () => {
    for (const [treatments, expected] of [
      [{ append_only: "mutable_state", unrecognized: "mutable_state" }, "like mutable_state"],
      [{ mutable_state: "append_only", unrecognized: "append_only" }, "append-only conflict"],
      [
        { append_only: "ignore-rewrite", mutable_state: "ignore-rewrite", unrecognized: "mutable_state" },
        "like mutable_state",
      ],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each treatment needs a fresh loopback RS.
      const result = await run(treatments);
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${JSON.stringify(treatments)}: ${legacyDetail(result)}`);
      assert.ok(legacyDetail(result).includes(expected), legacyDetail(result));
    }
  });

  it("fails a conflict when the mutable control does not replace", async () => {
    const result = await run({ mutable_state: "ignore-rewrite", unrecognized: "append_only" });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.ok(legacyDetail(result).includes("append-only conflict"), legacyDetail(result));
  });

  it("stays not verified when a control is wrong and the unrecognized stream shows neither behavior", async () => {
    for (const unrecognized of ["refuse", "refuse-rewrite-only", "ignore-rewrite"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each treatment needs a fresh loopback RS.
      const result = await run({ append_only: "mutable_state", unrecognized });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${unrecognized}: ${legacyDetail(result)}`);
    }
  });

  it("does not credit a refusal on a stream the owner cannot read", async () => {
    const result = await run({ unrecognized: "refuse" }, { missingStream: true });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("does not credit a rewrite refusal after the producer path reported the insert rejected", async () => {
    const result = await run(
      { unrecognized: "refuse-rewrite-only" },
      { report: (outcome, call) => (call === 1 ? "rejected" : outcome) }
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("does not credit a rejected rewrite after a rejected insert was stored", async () => {
    const result = await run({ unrecognized: "store-despite-rejecting" });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});
