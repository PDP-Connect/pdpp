// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A restored server that fails closed (503 temporarily_unavailable) until the owner re-establishes its history.
// The four restore cases observe the coded 503 first and keep it as evidence only. They then call the target's
// declared `reestablishAfterRestore` and decide from the product's answers after it. A target without that member
// leaves the case Not run with a control gap naming it. A refused re-establishment is Not run. Nothing here lets a
// 503 pass, and the recovery never fails a case by itself.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { TestContext } from "node:test";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleDisposition, LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import { LIFECYCLE_RECORDED_EVENT_CASES } from "../src/tests/lifecycle-recorded-events.ts";
import type { ReestablishMember } from "../src/tests/lifecycle-reestablish.ts";
import type { Patch } from "./fixtures/lifecycle-decided.ts";
import { targetWith } from "./fixtures/lifecycle-decided.ts";
import { wallClockLifecycleTarget } from "./fixtures/lifecycle-target.ts";

const find = (cases: readonly ConformanceCase[], suffix: string) => cases.find(({ caseId }) => caseId.endsWith(suffix));
const MAIN = find(LIFECYCLE_DURABILITY_CASES, "/D1-main-store-restore-never-revives-erased-grant");
const IDS = find(LIFECYCLE_RECORDED_EVENT_CASES, "/D1-ids-are-not-reused-after-restore");
const REFRESH = find(LIFECYCLE_ISSUANCE_CASES, "/D1a-refresh-cannot-revive-revoked-grant");
const SINGLE_USE = find(LIFECYCLE_ISSUANCE_CASES, "/D1a-no-second-code-redemption-or-single-use-window");
const MEMBER = "control:lifecycleDeployment.open.reestablishAfterRestore";

const unavailable = { status: 503, body: { error: "temporarily_unavailable" } } as const;
const refused = { status: 400, tokenResponseBody: { error: "invalid_grant" } } as const;

interface Recovery {
  readonly calls: { dispositions: Readonly<Record<string, LifecycleDisposition>>; otherwise: LifecycleDisposition }[];
  /** What the owner's recovery answers; `none` declares no such member. */
  readonly member: "acknowledged" | "refused" | "none";
}

/** The recovery member, and a flag the patched answers read to tell before from after. */
function recovery(member: Recovery["member"]): {
  readonly state: Recovery;
  readonly done: () => boolean;
  readonly patch: ReestablishMember;
} {
  const state: Recovery = { member, calls: [] };
  let reestablished = false;
  return {
    state,
    done: () => reestablished,
    patch:
      member === "none"
        ? {}
        : {
            reestablishAfterRestore: (dispositions, otherwise) => {
              state.calls.push({ dispositions, otherwise });
              reestablished = member === "acknowledged";
              return Promise.resolve({
                acknowledged: member === "acknowledged",
                status: member === "acknowledged" ? 200 : 400,
              });
            },
          },
  };
}

const run = async (found: ConformanceCase | undefined, target: TargetAdapter) => {
  assert.ok(found);
  return await runCase(found, makeContext(target, []));
};

type Answers = (restored: () => boolean, done: () => boolean, fixture: LifecycleFixture) => Partial<LifecycleFixture>;

const targetFor = (answers: Answers, member: Recovery["member"]) => {
  const owner = recovery(member);
  const patch: Patch = (fixture, afterRestore) => ({ ...answers(afterRestore, owner.done, fixture), ...owner.patch });
  return { owner, target: targetWith(patch) };
};

/**
 * A product that fails closed after the restore and, once the owner has re-established, answers a lifecycle query
 * with the answer it gave for that grant before the restore. The stand-in service cannot make its restored history
 * current again, so a proxy in front of it plays the product that does.
 */
const targetPreservingAfterRecovery = (answers: Answers, member: Recovery["member"]) => {
  const owner = recovery(member);
  const patch: Patch = async (fixture, afterRestore) => {
    const upstream = new URL(fixture.metadataUrl).origin;
    const lastAnswer = new Map<string, string>();
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", async () => {
        try {
          const body = Buffer.concat(chunks);
          const proxied = await fetch(`${upstream}${req.url}`, {
            method: req.method ?? "GET",
            headers: { "content-type": req.headers["content-type"] ?? "text/plain" },
            ...(req.method === "POST" && { body }),
          });
          let text = await proxied.text();
          let { status } = proxied;
          let headers: Record<string, string> = { "content-type": "application/json" };
          if (req.url === "/.well-known/oauth-authorization-server") {
            text = JSON.stringify({
              ...JSON.parse(text),
              pdpp_grant_lifecycle_endpoint: `http://${req.headers.host}/lifecycle`,
            });
          } else if (req.url === "/lifecycle") {
            const grantId = new URLSearchParams(body.toString()).get("grant_id") ?? "";
            if (!afterRestore() && status === 200) {
              lastAnswer.set(grantId, text);
            } else if (afterRestore() && !owner.done()) {
              status = 503;
              text = JSON.stringify({ error: "temporarily_unavailable" });
              headers = { ...headers, "retry-after": "30" };
            } else if (afterRestore() && lastAnswer.has(grantId)) {
              status = 200;
              text = lastAnswer.get(grantId) ?? text;
            }
          }
          res.writeHead(status, headers);
          res.end(text);
        } catch {
          if (!res.headersSent) {
            res.writeHead(502, { "content-type": "application/json" });
          }
          if (!res.writableEnded) {
            res.end('{"error":"bad_gateway"}');
          }
        }
      });
    });
    const { port } = await listenLoopback(server);
    return {
      ...answers(afterRestore, owner.done, fixture),
      ...owner.patch,
      metadataUrl: `http://127.0.0.1:${port}/.well-known/oauth-authorization-server`,
      close: async () => {
        await fixture.close();
        await closeLoopback(server);
      },
    };
  };
  return { owner, target: targetWith(patch) };
};

// --- D1a refresh: the product's refresh and introspection answers after the recovery decide -------------------------

const refreshAnswers =
  (after: { refresh: Record<string, unknown>; introspection: unknown }): Answers =>
  (restored, done, fixture) => ({
    exchangeRefresh: (token) => {
      if (!restored()) {
        return fixture.exchangeRefresh?.(token) as never;
      }
      return Promise.resolve(done() ? after.refresh : { status: 503, tokenResponseBody: unavailable.body }) as never;
    },
    introspect: (token) => {
      if (!restored()) {
        return fixture.introspect?.(token) as never;
      }
      return Promise.resolve(done() ? after.introspection : unavailable.body) as never;
    },
  });

it("D1a refresh: a coded 503 first, then the owner's recovery, then the product's refusal passes", async () => {
  const { owner, target } = targetFor(
    refreshAnswers({ refresh: refused, introspection: { active: false } }),
    "acknowledged"
  );
  const result = await run(REFRESH, target);
  assert.equal(result.outcome, "pass");
  assert.equal(owner.state.calls.length, 1);
  const [call] = owner.state.calls;
  assert.deepEqual(Object.values(call?.dispositions ?? {}), ["keep"]);
  assert.equal(call?.otherwise, "keep");
});

it("D1a refresh: a credential or an active token after the recovery fails", async () => {
  for (const after of [
    { refresh: { status: 200, accessToken: "a", refreshToken: "r" }, introspection: { active: false } },
    { refresh: refused, introspection: { active: true } },
  ]) {
    const { target } = targetFor(refreshAnswers(after), "acknowledged");
    // biome-ignore lint/performance/noAwaitInLoops: each row opens its own service and reads its own verdict.
    assert.equal((await run(REFRESH, target)).outcome, "fail");
  }
});

it("D1a refresh: a 503 that persists after the recovery decides nothing", async () => {
  const { target } = targetFor(
    refreshAnswers({ refresh: { status: 503, tokenResponseBody: unavailable.body }, introspection: unavailable.body }),
    "acknowledged"
  );
  const result = await run(REFRESH, target);
  assert.equal(result.outcome, "inconclusive");
});

it("D1a refresh: no declared recovery leaves the case Not run naming the member, never a pass or a fail", async () => {
  const { target } = targetFor(refreshAnswers({ refresh: refused, introspection: { active: false } }), "none");
  const result = await run(REFRESH, target);
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason?.code, MEMBER);
});

it("D1a refresh: a refused recovery is Not run", async () => {
  const { target } = targetFor(refreshAnswers({ refresh: refused, introspection: { active: false } }), "refused");
  const result = await run(REFRESH, target);
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason?.code, "fixture:reestablished-history");
});

it("D1a refresh: a decided refusal before any recovery passes without calling it", async () => {
  const { owner, target } = targetFor(
    (restored, _done, fixture) => ({
      exchangeRefresh: (token) =>
        restored() ? (Promise.resolve(refused) as never) : (fixture.exchangeRefresh?.(token) as never),
      introspect: (token) =>
        restored() ? (Promise.resolve({ active: false }) as never) : (fixture.introspect?.(token) as never),
    }),
    "acknowledged"
  );
  assert.equal((await run(REFRESH, target)).outcome, "pass");
  assert.equal(owner.state.calls.length, 0);
});

// --- D1a single use: the code redeemed again after the recovery ------------------------------------------------------

const singleUseAnswers =
  (after: { status: number; body: unknown }): Answers =>
  (restored, done, fixture) => ({
    stageSingleUseCode: async () => {
      const attempt = await fixture.stageSingleUseCode?.();
      if (!attempt) {
        return null;
      }
      return () => {
        if (!restored()) {
          return attempt();
        }
        return Promise.resolve(done() ? after : { status: 503, body: unavailable.body });
      };
    },
  });

it("D1a single use: a coded 503 first, then the recovery, then a decoded refusal passes", async () => {
  const { owner, target } = targetFor(
    singleUseAnswers({ status: 400, body: { error: "invalid_grant" } }),
    "acknowledged"
  );
  assert.equal((await run(SINGLE_USE, target)).outcome, "pass");
  assert.equal(owner.state.calls.length, 1);
  assert.deepEqual(owner.state.calls[0]?.dispositions, {});
  assert.equal(owner.state.calls[0]?.otherwise, "keep");
});

it("D1a single use: a credential after the recovery fails", async () => {
  const { target } = targetFor(singleUseAnswers({ status: 200, body: { access_token: "stale" } }), "acknowledged");
  assert.equal((await run(SINGLE_USE, target)).outcome, "fail");
});

it("D1a single use: no declared recovery, or a refused one, is Not run and never a pass", async () => {
  const none = await run(
    SINGLE_USE,
    targetFor(singleUseAnswers({ status: 400, body: { error: "invalid_grant" } }), "none").target
  );
  assert.equal(none.outcome, "not-run");
  assert.equal(none.reason?.code, MEMBER);
  const declined = await run(
    SINGLE_USE,
    targetFor(singleUseAnswers({ status: 400, body: { error: "invalid_grant" } }), "refused").target
  );
  assert.equal(declined.outcome, "not-run");
  assert.equal(declined.reason?.code, "fixture:reestablished-history");
});

it("D1a single use: an uncoded 503 is not a fail-closed answer and does not call the recovery", async () => {
  const { owner, target } = targetFor(
    (restored, _done, fixture) => ({
      stageSingleUseCode: async () => {
        const attempt = await fixture.stageSingleUseCode?.();
        return attempt ? () => (restored() ? Promise.resolve({ status: 503, body: {} }) : attempt()) : null;
      },
    }),
    "acknowledged"
  );
  assert.equal((await run(SINGLE_USE, target)).outcome, "inconclusive");
  assert.equal(owner.state.calls.length, 0);
});

// --- D1 identifiers: the new grant is issued after the recovery -----------------------------------------------------

const idsAnswers: Answers = (restored, done, fixture) => ({
  issue: (options) => (restored() && !done() ? Promise.resolve(null) : fixture.issue(options)),
});

it("D1 ids: issuance refused until the recovery, then a new grant is judged on its identifiers", async () => {
  const { owner, target } = targetFor(idsAnswers, "acknowledged");
  assert.equal((await run(IDS, target)).outcome, "pass");
  assert.equal(owner.state.calls.length, 1);
  assert.equal(Object.keys(owner.state.calls[0]?.dispositions ?? {}).length, 1);
});

it("D1 ids: no declared recovery, or a refused one, is Not run", async () => {
  const none = await run(IDS, targetFor(idsAnswers, "none").target);
  assert.equal(none.outcome, "not-run");
  assert.equal(none.reason?.code, MEMBER);
  const declined = await run(IDS, targetFor(idsAnswers, "refused").target);
  assert.equal(declined.outcome, "not-run");
  assert.equal(declined.reason?.code, "fixture:reestablished-history");
});

it("D1 ids: a reused identifier after the recovery still fails", async () => {
  const { target } = targetFor((restored, done, fixture) => {
    let first: Awaited<ReturnType<LifecycleFixture["issue"]>> | undefined;
    return {
      issue: async (options) => {
        if (restored() && !done()) {
          return null;
        }
        const issued = await fixture.issue(options);
        first ??= issued;
        // After the recovery the server hands out the grant id it gave before the snapshot.
        return restored() && done() && first && issued ? { ...issued, grantId: first.grantId } : issued;
      },
    };
  }, "acknowledged");
  assert.equal((await run(IDS, target)).outcome, "fail");
});

// --- D1 main store: the erased grant after the recovery -------------------------------------------------------------

const mainAnswers = (after: { refresh: Record<string, unknown>; introspection: unknown }): Answers =>
  refreshAnswers(after);

// The main-store case places the product's ending in the real request window, so its rows run on a frozen wall clock.
const runMain = (t: TestContext, target: TargetAdapter) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  return run(MAIN, wallClockLifecycleTarget(target, now));
};

it("D1 main: a coded 503 first, then the recovery, then the preserved instruction and refusals pass", async (t) => {
  const { owner, target } = targetPreservingAfterRecovery(
    mainAnswers({ refresh: refused, introspection: { active: false } }),
    "acknowledged"
  );
  const result = await runMain(t, target);
  assert.equal(result.outcome, "pass");
  assert.equal(owner.state.calls.length, 1);
});

it("D1 main: an active token or a credential after the recovery fails", async (t) => {
  for (const after of [
    { refresh: refused, introspection: { active: true } },
    { refresh: { status: 200, accessToken: "a", refreshToken: "r" }, introspection: { active: false } },
  ]) {
    t.mock.restoreAll();
    // biome-ignore lint/performance/noAwaitInLoops: each row opens its own service and reads its own verdict.
    const result = await runMain(t, targetPreservingAfterRecovery(mainAnswers(after), "acknowledged").target);
    assert.equal(result.outcome, "fail");
  }
});

it("D1 main: no declared recovery is Not run naming the member; a persistent 503 decides nothing", async (t) => {
  const none = await runMain(
    t,
    targetPreservingAfterRecovery(mainAnswers({ refresh: refused, introspection: { active: false } }), "none").target
  );
  assert.equal(none.outcome, "not-run");
  assert.equal(none.reason?.code, MEMBER);
  t.mock.restoreAll();
  const stuck = await runMain(
    t,
    targetPreservingAfterRecovery(
      mainAnswers({ refresh: { status: 503, tokenResponseBody: unavailable.body }, introspection: unavailable.body }),
      "acknowledged"
    ).target
  );
  assert.equal(stuck.outcome, "inconclusive");
});
