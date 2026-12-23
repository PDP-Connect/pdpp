// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A run that is about to be stopped from outside keeps the verdicts it has. Cases the run cannot reach in its time are
// Errors of their own ("not decided"); they do not cost the cases that already have a verdict.
//
// Protected risk: shard 3 of kt-flip-12171818 gave no result in 1200 s on three hosts. The per-case limit is 400 s, so
// three slow cases alone use the shard's whole window and the killed shard writes no assessment at all.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { RUN_DEADLINE_VARIABLE, runDeadlineMs } from "../src/harness/case-time-limit.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, pass, runCases } from "../src/harness/runner.ts";
import { runDeadlineSetting } from "../src/run/suite-executor.ts";

const adapter = {
  targetId: "run-deadline",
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

const NOT_DECIDED = /was not decided: the run's time budget ended/u;

describe("run deadline", () => {
  afterEach(() => {
    delete process.env[RUN_DEADLINE_VARIABLE];
  });

  it("reads only a positive epoch time", () => {
    assert.equal(runDeadlineMs({}), undefined);
    assert.equal(runDeadlineMs({ [RUN_DEADLINE_VARIABLE]: "soon" }), undefined);
    assert.equal(runDeadlineMs({ [RUN_DEADLINE_VARIABLE]: "-4" }), undefined);
    assert.equal(runDeadlineMs({ [RUN_DEADLINE_VARIABLE]: "1797553400000" }), 1797553400000);
  });

  it("cases after the deadline are Errors and never start", async () => {
    process.env[RUN_DEADLINE_VARIABLE] = String(Date.now() - 1);
    let started = 0;
    const results = await runCases(
      [
        legacyCase("RS-1/first", () => {
          started += 1;
          return Promise.resolve(pass());
        }),
        legacyCase("RS-1/second", () => {
          started += 1;
          return Promise.resolve(pass());
        }),
      ],
      makeContext(adapter, [])
    );
    assert.equal(started, 0, "a case after the deadline did not run");
    assert.deepEqual(
      results.map(({ outcome }) => outcome),
      ["error", "error"]
    );
    for (const result of results) {
      assert.ok("reason" in result && result.reason);
      assert.match(result.reason.text, NOT_DECIDED);
      assert.ok(result.reason.text.includes(result.caseId));
    }
  });

  it("a case that hangs is stopped at the deadline, not at the per-case limit, and earlier verdicts stay", async () => {
    const started = Date.now();
    const results = await runCases(
      [
        legacyCase("RS-1/before", () => {
          // The executor sets the deadline before the child starts; here the first case sets it for those after it.
          process.env[RUN_DEADLINE_VARIABLE] = String(Date.now() + 300);
          return Promise.resolve(pass());
        }),
        legacyCase("RS-1/hangs", () => new Promise(() => undefined)),
        // Node may fire the hanging case's timer a millisecond before Date.now() reaches the deadline, which leaves this
        // case a 1 ms budget; it takes real time so that remainder cannot let it pass.
        legacyCase("RS-1/after", () => new Promise((resolve) => setTimeout(() => resolve(pass()), 50))),
      ],
      makeContext(adapter, [])
    );
    assert.ok(Date.now() - started < 10_000, "the run did not wait for the 400 s per-case limit");
    assert.deepEqual(
      results.map(({ caseId, outcome }) => [caseId, outcome]),
      [
        ["RS-1/before", "pass"],
        ["RS-1/hangs", "error"],
        ["RS-1/after", "error"],
      ]
    );
    for (const result of results.slice(1)) {
      assert.ok("reason" in result && result.reason);
      assert.match(result.reason.text, NOT_DECIDED);
    }
  });

  it("the executor gives its child a deadline a margin before it would stop the whole command line", () => {
    assert.deepEqual(runDeadlineSetting(undefined, 1000), {});
    assert.deepEqual(runDeadlineSetting(1_000_000, 5_000), { [RUN_DEADLINE_VARIABLE]: String(5_000 + 1_000_000 - 120_000) });
    assert.deepEqual(runDeadlineSetting(40_000, 0), { [RUN_DEADLINE_VARIABLE]: String(30_000) });
  });
});
