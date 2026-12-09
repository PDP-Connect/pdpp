// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-13 freeze after widen: the case passes only on a same-token read of the same seeded record
// before and after the view change, carrying exactly the field set resolved at issuance.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { VIEW_CASES } from "../src/tests/views.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const FOUND = VIEW_CASES.find((c) => c.caseId === "AS-13/view-evolution-does-not-widen-an-issued-grant");
assert.ok(FOUND);
const CASE: ConformanceCase = FOUND;
const STREAM = { name: "items", fields: ["id", "title", "secret", "extra"] } as unknown as SeededStream;
const SERVED = { id: "r1", data: { id: "r1", title: "t" } };

interface Reply {
  readonly body: unknown;
  readonly status: number;
}

/** Serves `replies[n]` to the n-th records read; the case reads twice. */
async function withTarget(replies: readonly Reply[], body: (adapter: TargetAdapter) => Promise<void>) {
  let read = 0;
  const server = createServer((_request, response) => {
    const reply = replies[Math.min(read, replies.length - 1)] as Reply;
    read += 1;
    response.writeHead(reply.status, { "content-type": "application/json", "pdpp-version": "0.1" });
    response.end(JSON.stringify(reply.body));
  });
  const { port } = await listenLoopback(server);
  const adapter = {
    baseUrl: `http://127.0.0.1:${port}`,
    capabilities: { views: true },
    declaredViews: () => Promise.resolve([{ stream: "items", view: "summary", fields: ["id", "title"] }]),
    widenView: () => Promise.resolve(["id", "title", "secret"]),
    issueGrant: () =>
      Promise.resolve({ accessToken: "tok", grantId: "g", streams: [{ name: "items", fields: ["id", "title"] }] }),
  } as unknown as TargetAdapter;
  try {
    await body(adapter);
  } finally {
    await closeLoopback(server);
  }
}

const list = (...rows: unknown[]): Reply => ({ status: 200, body: { object: "list", data: rows } });
const run = (adapter: TargetAdapter, stream = STREAM) => runCase(CASE, makeContext(adapter, [stream]));

describe("AS-13 freeze after widen needs a witness read before and after", () => {
  it("passes when the same seeded record keeps exactly the resolved fields", async () => {
    await withTarget([list(SERVED), list(SERVED)], async (adapter) => {
      assert.equal(legacyOutcomeName((await run(adapter)).outcome), "pass");
    });
  });
  it("stays unverified when the after-read refuses instead of deciding the seeded record", async () => {
    await withTarget([list(SERVED), { status: 403, body: { error: { code: "grant_revoked" } } }], async (adapter) => {
      assert.equal(legacyOutcomeName((await run(adapter)).outcome), "not-verified");
    });
  });
  it("stays unverified when the after-read page does not contain the seeded record", async () => {
    await withTarget([list(SERVED), list()], async (adapter) => {
      assert.equal(legacyOutcomeName((await run(adapter)).outcome), "not-verified");
    });
  });
  it("fails when the after read carries a field the grant never resolved, other than the widened one", async () => {
    const extra = { id: "r1", data: { id: "r1", title: "t", extra: "x" } };
    await withTarget([list(SERVED), list(extra)], async (adapter) => {
      assert.equal(legacyOutcomeName((await run(adapter)).outcome), "fail");
    });
  });
  it("keeps an observed before-widen leak as fail when the after read is unavailable", async () => {
    const leaked = { id: "r1", data: { id: "r1", title: "t", secret: "x" } };
    await withTarget(
      [list(leaked), { status: 503, body: { error: { code: "temporarily_unavailable" } } }],
      async (adapter) => {
        assert.equal(legacyOutcomeName((await run(adapter)).outcome), "fail");
      }
    );
  });
  it("fails when the after read is missing a field from the required floor", async () => {
    const thin = { id: "r1", data: { id: "r1" } };
    await withTarget([list(SERVED), list(thin)], async (adapter) => {
      assert.equal(
        legacyOutcomeName(
          (await run(adapter, { ...STREAM, expectedOwnerMetadata: { schemaRequired: ["id", "title"] } })).outcome
        ),
        "fail"
      );
    });
  });
  it("stays unverified when the after-read page contains a different record", async () => {
    await withTarget([list(SERVED), list({ id: "r2", data: { id: "r2", title: "t" } })], async (adapter) => {
      assert.equal(legacyOutcomeName((await run(adapter)).outcome), "not-verified");
    });
  });
  it("is not verified when the before read returns no record", async () => {
    await withTarget([list(), list()], async (adapter) => {
      assert.equal(legacyOutcomeName((await run(adapter)).outcome), "not-verified");
    });
  });
  it("is not verified when the before read is refused", async () => {
    await withTarget([{ status: 403, body: {} }, list(SERVED)], async (adapter) => {
      assert.equal(legacyOutcomeName((await run(adapter)).outcome), "not-verified");
    });
  });
});

it("passes when the same record omits an absent optional field on both reads", async () => {
  const sparse = { id: "r1", data: { id: "r1" } };
  await withTarget([list(sparse), list(sparse)], async (adapter) => {
    assert.equal(legacyOutcomeName((await run(adapter)).outcome), "pass");
  });
});

it("fails a grant that recorded only part of the declared view", async () => {
  const sparse = { id: "r1", data: { id: "r1" } };
  await withTarget([list(sparse), list(sparse)], async (adapter) => {
    adapter.issueGrant = () =>
      Promise.resolve({ accessToken: "tok", grantId: "g", streams: [{ name: "items", fields: ["id"] }] });
    assert.equal(legacyOutcomeName((await run(adapter)).outcome), "fail");
  });
});

it("an optional in-grant field may become absent after a view widens", async () => {
  await withTarget([list(SERVED), list({ id: "r1", data: { id: "r1" } })], async (adapter) => {
    assert.equal(legacyOutcomeName((await run(adapter)).outcome), "pass");
  });
});
