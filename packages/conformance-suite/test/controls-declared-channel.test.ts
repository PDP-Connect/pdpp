// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The declared-control channel: a case performs a control through the binding the deployment declares
// (TargetAdapter.controls, a lifecycle fixture's controls, a family context's controls), and the case's result keeps
// each binding call.

import assert from "node:assert/strict";
import test from "node:test";
import { performControl } from "../src/controls/perform.ts";
import type { ControlBindingV1 } from "../src/controls/v1.ts";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { CaseVerdict, ConformanceCase, FamilyCase } from "../src/harness/runner.ts";
import { makeContext, notRun, pass, runCase, runFamilyCase } from "../src/harness/runner.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";

const RESTART = {
  action: "restart",
  deployment: "disposable-1",
  restoreFrom: "backup",
  terminalEvent: "grant-1",
} as const;

/** A legacy case that restarts the deployment through the declared channel and reports what it observed. */
function restartCase(caseBinding?: ControlBindingV1): ConformanceCase {
  return {
    caseId: "AS-44/declared-control-channel-probe",
    requirementId: "AS-44",
    assertion: "The deployment restarts through its declared binding.",
    async run({ adapter }): Promise<CaseVerdict> {
      const performed = await performControl("restart", RESTART, {
        adapter,
        declared: adapter.controls,
        ...(caseBinding && { bindings: caseBinding }),
      });
      if (performed.outcome === "not-run") {
        return notRun(performed.reason);
      }
      return performed.outcome === "observed" && performed.observation.state === "ready"
        ? pass()
        : { outcome: "fail", detail: "The deployment did not return to service." };
    },
  };
}

const THREW = /restart binding threw/u;

const target = (controls?: ControlBindingV1) =>
  ({ baseUrl: "http://127.0.0.1:9", ...(controls && { controls }) }) as unknown as TargetAdapter;

test("a bound declared control is called with the case's request and the call is kept with the result", async () => {
  const received: unknown[] = [];
  let caseBindingCalls = 0;
  const adapter = target({
    restart: {
      kind: "binding",
      run: (request) => {
        received.push(request);
        return Promise.resolve({ state: "ready", persistedState: true });
      },
    },
  });
  const before = Date.now();
  const result = await runCase(
    restartCase({
      restart: {
        kind: "binding",
        run: () => {
          caseBindingCalls += 1;
          return Promise.resolve({ state: "ready" });
        },
      },
    }),
    makeContext(adapter, [])
  );
  assert.deepEqual(received, [RESTART]);
  assert.equal(caseBindingCalls, 0, "the deployment's binding is used before the case's own");
  assert.equal(result.controlCalls?.length, 1, JSON.stringify(result));
  const [call] = result.controlCalls ?? [];
  assert.equal(call?.operation, "restart");
  assert.equal(call?.action, "restart");
  assert.equal(call?.binding, "deployment");
  assert.equal(call?.result, "returned");
  assert.ok(call && Date.parse(call.startedAt) >= before - 1 && call.durationMs >= 0);
  assert.equal(call?.error, undefined);
});

test("an unbound control is Not run naming the operation, and no call is recorded", async () => {
  const result = await runCase(restartCase(), makeContext(target(), []));
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason?.code, "control:restart");
  assert.equal(result.controlCalls, undefined);

  const direct = await performControl("restart", RESTART, { declared: {}, legacy: [] });
  assert.ok(direct.outcome === "not-run" && direct.reason.code === "control:restart");
});

test("a declared binding that throws makes the case Inconclusive and keeps the error with the call", async () => {
  const adapter = target({
    restart: { kind: "binding", run: () => Promise.reject(new Error("backup snapshot-3 was not found")) },
  });
  const result = await runCase(restartCase(), makeContext(adapter, []));
  assert.equal(result.outcome, "inconclusive", JSON.stringify(result));
  assert.equal(result.reason?.code, "rerun");
  assert.match(result.reason?.text ?? "", THREW);
  const [call] = result.controlCalls ?? [];
  assert.equal(call?.binding, "deployment");
  assert.equal(call?.result, "threw");
  assert.equal(call?.error, "Error: backup snapshot-3 was not found");
});

test("a declared binding that does not support the request is Not run naming the operation", async () => {
  const adapter = target({
    restart: {
      kind: "binding",
      run: () => Promise.reject(new DOMException("no stop without restart", "NotSupportedError")),
    },
  });
  const result = await runCase(restartCase(), makeContext(adapter, []));
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason?.code, "control:restart");
  assert.equal(result.controlCalls?.[0]?.result, "threw");
});

test("without a declared binding the case's own binding still runs, and is recorded as the case's", async () => {
  const result = await runCase(
    restartCase({ restart: { kind: "binding", run: () => Promise.resolve({ state: "ready" }) } }),
    makeContext(target(), [])
  );
  assert.equal(result.controlCalls?.[0]?.binding, "case");
});

test("a family case reads the deployment's controls from its context, and the call is kept with its result", async () => {
  const [template] = HELD_DATA_FAMILY_CASES;
  assert.ok(template);
  let called = 0;
  const probe: FamilyCase<"heldData"> = {
    caseId: "declared-control-channel-family-probe",
    family: "heldData",
    requirements: template.requirements,
    async run(_family, context) {
      const performed = await performControl(
        "declare",
        { action: "revise", source: "synthetic-source", revision: "r2", declaration: { field: "x", declared: true } },
        { declared: context?.controls }
      );
      assert.equal(performed.outcome, "observed");
      return {
        outcome: "fail",
        detail: "probe",
        evidence: [{ source: "probe", observation: "the declared binding ran" }],
      };
    },
  };
  const result = await runFamilyCase(probe, {
    families: { heldData: {} as never },
    controls: {
      declare: {
        kind: "binding",
        run: ({ source, revision }) => {
          called += 1;
          return Promise.resolve({ source, ...(revision && { revision }) });
        },
      },
    },
  });
  assert.equal(called, 1, JSON.stringify(result));
  assert.equal(result.controlCalls?.[0]?.operation, "declare");
  assert.equal(result.controlCalls?.[0]?.action, "revise");
  assert.equal(result.controlCalls?.[0]?.binding, "deployment");
});
