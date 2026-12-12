// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One case never holds up its shard. A case over the per-case time limit is an Error "timed out after <n> s", its
// open requests are aborted, and the next case still runs and passes.
//
// Protected risk: full run pairwf-12120052 lost shard 17 twice; one case gave no result in 1200 s and the shard
// runner killed every case in the shard with it.

import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { CASE_TIME_LIMIT_MS, startCaseTimeLimit } from "../src/harness/case-time-limit.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, pass, runCases, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { OWNER_LIFECYCLE_AUTHORITY_CASES } from "../src/tests/owner-lifecycle-authority.ts";

const LIMIT_MS = 300;
const TIMED_OUT = /timed out after 0\.3 s/u;
const TIMED_OUT_DECLARED = /timed out after 3 s/u;

const adapter = {
  targetId: "time-limit",
  targetVersion: "0",
  baseUrl: "http://127.0.0.1:1",
  roles: ["resource-server"],
} as unknown as TargetAdapter;

const legacyCase = (caseId: string, run: ConformanceCase["run"]): ConformanceCase => ({
  caseId,
  requirementId: "RS-1",
  assertion: "test double",
  run,
});

describe("per-case time limit", () => {
  // A server that takes every request and never answers: the shape of a hung product call.
  const held: ServerResponse[] = [];
  let closedByClient = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    held.push(response);
    request.on("close", () => {
      closedByClient += 1;
    });
  });
  let url = "";
  let saved: string | undefined;

  before(async () => {
    saved = process.env.PDPP_CASE_TIME_LIMIT_MS;
    process.env.PDPP_CASE_TIME_LIMIT_MS = String(LIMIT_MS);
    url = `http://127.0.0.1:${(await listenLoopback(server)).port}/hang`;
  });

  after(async () => {
    if (saved === undefined) {
      delete process.env.PDPP_CASE_TIME_LIMIT_MS;
    } else {
      process.env.PDPP_CASE_TIME_LIMIT_MS = saved;
    }
    for (const response of held) {
      response.destroy();
    }
    await closeLoopback(server);
  });

  it("the default limit is about three times the slowest honest case (132 s)", () => {
    assert.equal(CASE_TIME_LIMIT_MS, 400_000);
  });

  it("records a hung case as Error 'timed out', aborts its request, and runs the next case", async () => {
    let fetchError: unknown;
    let lateFetch: unknown;
    let afterRan = false;
    const results = await runCases(
      [
        legacyCase("RS-1/never-resolves", () => new Promise(() => undefined)),
        legacyCase("RS-1/hung-request", async () => {
          try {
            await fetch(url);
          } catch (error) {
            fetchError = error;
            // Work the abandoned case tries after its time-out is refused at once.
            lateFetch = await fetch(url).then(
              () => "answered",
              (late: unknown) => late
            );
          }
          return pass();
        }),
        legacyCase("RS-1/after-the-hang", () => {
          afterRan = true;
          return Promise.resolve(pass());
        }),
      ],
      makeContext(adapter, [])
    );

    assert.deepEqual(
      results.map(({ caseId, outcome }) => [caseId, outcome]),
      [
        ["RS-1/never-resolves", "error"],
        ["RS-1/hung-request", "error"],
        ["RS-1/after-the-hang", "pass"],
      ]
    );
    for (const result of results.slice(0, 2)) {
      assert.ok("reason" in result && result.reason, "a timed-out case carries a reason");
      assert.match(result.reason.text, TIMED_OUT);
      assert.ok(result.reason.text.includes(result.caseId), "the reason names the case");
      assert.ok((result.durationMs ?? 0) < LIMIT_MS * 10, "the shard did not wait on the hung case");
    }
    assert.ok(afterRan);
    // The hung request was aborted from the client side, and the abandoned case's later request never went out.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(fetchError, "the open request was aborted");
    assert.ok(lateFetch instanceof Error, "a request made after the time-out fails at once");
    assert.equal(held.length, 1, "only the first request of the hung case reached the server");
    assert.equal(closedByClient, 1, "the aborted request was closed by the client");
  });

  it("a hung family case gives an Error 'timed out' for each record it cites, and the next family case runs", async () => {
    const [first, second] = AUTHORIZATION_CASES;
    assert.ok(first && second);
    const families = { families: { authorization: createAuthorizationStandIn() } };
    const hung = await runFamilyAssertions({ ...first, run: () => new Promise(() => undefined) }, families);
    assert.equal(hung.length, first.requirements.length);
    for (const result of hung) {
      assert.equal(result.outcome, "error", JSON.stringify(result));
      assert.ok("reason" in result && result.reason);
      assert.match(result.reason.text, TIMED_OUT);
      assert.ok(result.reason.text.includes(first.caseId));
    }
    const next = await runFamilyAssertions(second, families);
    assert.ok(
      next.every((result) => !TIMED_OUT.test(JSON.stringify(result))),
      JSON.stringify(next)
    );
  });

  it("a case that declares a longer honest wait runs under its own limit, not the generic one", async () => {
    const [first] = AUTHORIZATION_CASES;
    assert.ok(first);
    const families = { families: { authorization: createAuthorizationStandIn() } };
    const slow = { ...first, timeLimitMs: LIMIT_MS * 10, run: () => new Promise<never>(() => undefined) };
    const started = Date.now();
    const results = await runFamilyAssertions(slow, families);
    assert.ok(Date.now() - started >= LIMIT_MS * 10 - 50, "the declared limit, not the generic one, applied");
    for (const result of results) {
      assert.ok("reason" in result && result.reason);
      assert.match(result.reason.text, TIMED_OUT_DECLARED);
    }
    // The one-hour quota case waits as long as the token it asks for lives (2 h 10 min), so it never stops at 400 s.
    const quota = OWNER_LIFECYCLE_AUTHORITY_CASES.find(({ caseId }) =>
      caseId.endsWith("/lifecycle-query-quota-admits-one-per-client-and-grant")
    );
    assert.equal(quota?.timeLimitMs, (2 * 60 * 60 + 600) * 1000);
  });

  it("a case inside the limit is unaffected, and the clock stops once ended", async () => {
    const limit = startCaseTimeLimit("RS-1/quick", 50);
    assert.equal(await limit.within(() => Promise.resolve("done")), "done");
    limit.end();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(await limit.within(() => Promise.resolve("still")), "still");
  });
});
