// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { ADAPTER_CONTROL_MAPPING_V1 } from "../src/controls/adapter-mapping-v1.ts";
import { legacyInvoker, performControl } from "../src/controls/perform.ts";
import type { ControlBindingV1, ControlNameV1 } from "../src/controls/v1.ts";
import { CONTROL_OPERATIONS_V1 } from "../src/controls/v1.ts";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { withProvenanceFlag } from "../src/harness/provenance-mode.ts";

const noAdapter = {} as TargetAdapter;

/** One complete request per operation, so that the only thing a test varies is the resolution step. */
const COMPLETE_REQUESTS = {
  deployment: { action: "boot", deployment: "disposable-1" },
  clients: { action: "register", client: "synthetic-client", registration: { kind: "public", authMethod: "none" } },
  identities: { action: "arrange", owner: "synthetic-owner" },
  declare: { action: "read", source: "synthetic-source", revision: "rev-1" },
  seed: { action: "create", source: "synthetic-source", item: { kind: "record", id: "r1", content: { x: 1 } } },
  "owner-review": { action: "show", pending: "request-1", owner: "synthetic-owner" },
  lifecycle: { action: "show-ending", subject: "grant-1" },
  clock: { action: "declare-test-lifetimes", lifetimes: { token: 60 } },
  restart: { action: "stop", deployment: "disposable-1" },
  peers: { action: "bind", peer: { kind: "issuer", address: "https://issuer.example" } },
  "app-driver": { action: "read", application: "app-1", scenario: { kind: "plain" } },
} as const;

const OUTCOMES = new Set(["observed", "tester-step", "not-run"]);
const NOT_RUN_CODE = /^(?:control|input):/u;

test("an unbound operation with no legacy member and no tester step is Not run, naming the operation", async () => {
  for (const operation of Object.keys(CONTROL_OPERATIONS_V1) as ControlNameV1[]) {
    const request = COMPLETE_REQUESTS[operation] as never;
    // biome-ignore lint/performance/noAwaitInLoops: each operation is resolved on its own.
    const outcome = await performControl(operation, request, { adapter: noAdapter, legacy: [] });
    assert.equal(outcome.outcome, "not-run", operation);
    assert.ok(outcome.outcome === "not-run" && outcome.reason.code === `control:${operation}`, operation);
    assert.ok(
      outcome.outcome === "not-run" && outcome.reason.text.startsWith(`Not run: ${operation} is unbound.`),
      operation
    );
  }
});

test("a declared tester step is used when neither a binding nor a legacy member performs the operation", async () => {
  const bindings: ControlBindingV1 = {
    deployment: {
      kind: "tester-step",
      instructions: "Boot the disposable deployment by hand and record its identity.",
    },
  };
  const outcome = await performControl(
    "deployment",
    { action: "boot", deployment: "disposable-1" },
    { adapter: noAdapter, bindings, legacy: [] }
  );
  assert.deepEqual(outcome, {
    outcome: "tester-step",
    instructions: "Boot the disposable deployment by hand and record its identity.",
  });
});

test("a tester step with blank instructions is not a step, so the operation stays Not run", async () => {
  const bindings: ControlBindingV1 = { deployment: { kind: "tester-step", instructions: "   " } };
  const outcome = await performControl(
    "deployment",
    { action: "boot", deployment: "disposable-1" },
    { adapter: noAdapter, bindings, legacy: [] }
  );
  assert.equal(outcome.outcome, "not-run");
  assert.ok(outcome.outcome === "not-run" && outcome.reason.code === "control:deployment");
});

test("a binding acts and observes, and is used before a legacy member or a tester step", async () => {
  let legacyCalls = 0;
  const adapter = {
    teardown: () => {
      legacyCalls += 1;
      return Promise.resolve();
    },
  } as unknown as TargetAdapter;
  const bindings: ControlBindingV1 = {
    deployment: {
      kind: "binding",
      run: () =>
        Promise.resolve({
          identity: "disposable-1",
          roles: ["authorization-server"],
          topology: "standalone",
          components: [],
          state: "ready",
        }),
    },
  };
  const legacy = [
    legacyInvoker("deployment", "teardown", () =>
      Promise.resolve({ identity: "legacy", roles: [], topology: "standalone", components: [], state: "stopped" })
    ),
  ];
  const outcome = await performControl(
    "deployment",
    { action: "boot", deployment: "disposable-1" },
    { adapter, bindings, legacy }
  );
  assert.equal(outcome.outcome, "observed");
  assert.ok(outcome.outcome === "observed" && outcome.source === "binding");
  assert.ok(outcome.outcome === "observed" && outcome.observation.identity === "disposable-1");
  assert.equal(legacyCalls, 0);
});

test("a legacy member named by the mapping performs the operation when no binding exists", async () => {
  const revoked: string[] = [];
  const adapter = {
    revokeGrant: (grantId: string) => {
      revoked.push(grantId);
      return Promise.resolve();
    },
  } as unknown as TargetAdapter;
  assert.equal(
    ADAPTER_CONTROL_MAPPING_V1.revokeGrant,
    "lifecycle",
    "the test relies on the mapping naming revokeGrant for lifecycle"
  );
  const legacy = [
    legacyInvoker("lifecycle", "revokeGrant", async (target, request) => {
      await target.revokeGrant(request.subject);
      return { changed: true };
    }),
  ];
  const outcome = await performControl(
    "lifecycle",
    { action: "end", subject: "grant-1", disposition: "keep" },
    { adapter, legacy }
  );
  assert.deepEqual(outcome, {
    outcome: "observed",
    origin: "kit-supplied",
    source: "legacy",
    observation: { changed: true },
  });
  assert.deepEqual(revoked, ["grant-1"]);
});

test("a legacy invoker whose member the mapping names for another operation is never used", async () => {
  let calls = 0;
  const adapter = {
    ownerToken: () => {
      calls += 1;
      return Promise.resolve("token");
    },
  } as unknown as TargetAdapter;
  assert.equal(
    ADAPTER_CONTROL_MAPPING_V1.ownerToken,
    "identities",
    "the test relies on the mapping naming ownerToken for identities"
  );
  const legacy = [legacyInvoker("lifecycle", "ownerToken", () => Promise.resolve({ changed: true }))];
  const outcome = await performControl("lifecycle", { action: "show-ending", subject: "grant-1" }, { adapter, legacy });
  assert.equal(outcome.outcome, "not-run");
  assert.ok(outcome.outcome === "not-run" && outcome.reason.code === "control:lifecycle");
  assert.equal(calls, 0);
});

test("a legacy invoker that cannot perform the request falls through to the tester step", async () => {
  const adapter = { revokeGrant: () => Promise.resolve() } as unknown as TargetAdapter;
  const bindings: ControlBindingV1 = {
    lifecycle: { kind: "tester-step", instructions: "End the grant from the owner's account by hand." },
  };
  const legacy = [legacyInvoker("lifecycle", "revokeGrant", () => Promise.resolve(undefined))];
  const outcome = await performControl(
    "lifecycle",
    { action: "end", subject: "grant-1", disposition: "keep" },
    { adapter, bindings, legacy }
  );
  assert.deepEqual(outcome, {
    outcome: "tester-step",
    instructions: "End the grant from the owner's account by hand.",
  });
});

test("a missing input is Not run naming the input, and no binding runs", async () => {
  let ran = 0;
  const bindings: ControlBindingV1 = {
    clock: {
      kind: "binding",
      run: () => {
        ran += 1;
        return Promise.resolve({});
      },
    },
  };
  const outcome = await performControl("clock", { action: "advance" }, { adapter: noAdapter, bindings, legacy: [] });
  assert.equal(outcome.outcome, "not-run");
  assert.ok(outcome.outcome === "not-run" && outcome.reason.code === "input:seconds");
  assert.ok(
    outcome.outcome === "not-run" && outcome.reason.text.startsWith("Not run: clock is missing input seconds.")
  );
  assert.equal(ran, 0);
});

test("a missing new input is Not run naming that input, not the operation", async () => {
  const outcome = await performControl(
    "owner-review",
    {
      action: "approve",
      pending: "request-1",
      owner: "synthetic-owner",
      grantors: [{ owner: "g", capacity: "guardian" }],
    } as never,
    { adapter: noAdapter, legacy: [] }
  );
  assert.equal(outcome.outcome, "not-run");
  assert.ok(outcome.outcome === "not-run" && outcome.reason.code === "input:grantorAuthority");
});

test("the migrated clock advance reaches the binding with the absolute instant and reports what it set", async () => {
  const requested: number[] = [];
  const bindings: ControlBindingV1 = {
    clock: {
      kind: "binding",
      run: (request) => {
        requested.push(request.untilMs ?? -1);
        return Promise.resolve({ effectiveTime: String(request.untilMs) });
      },
    },
  };
  const outcome = await performControl(
    "clock",
    { action: "advance", untilMs: 50_000 },
    { adapter: noAdapter, bindings, legacy: [] }
  );
  assert.deepEqual(outcome, {
    outcome: "observed",
    origin: "kit-supplied",
    source: "binding",
    observation: { effectiveTime: "50000" },
  });
  assert.deepEqual(requested, [50_000]);
});

test("binding sources distinguish the deployment from the case only with provenance enabled", async () => {
  const binding = (effectiveTime: string): ControlBindingV1 => ({
    clock: { kind: "binding", run: () => Promise.resolve({ effectiveTime }) },
  });
  const sources = (enforce: boolean) =>
    withProvenanceFlag(enforce, async () => {
      const declared = await performControl(
        "clock",
        { action: "advance", untilMs: 1 },
        { adapter: noAdapter, declared: binding("kit"), bindings: binding("case"), legacy: [] }
      );
      const own = await performControl(
        "clock",
        { action: "advance", untilMs: 1 },
        { adapter: noAdapter, bindings: binding("case"), legacy: [] }
      );
      return [declared, own].map((outcome) => outcome.outcome === "observed" && [outcome.source, outcome.observation]);
    });
  assert.deepEqual(await sources(true), [
    ["deployment", { effectiveTime: "kit" }],
    ["case", { effectiveTime: "case" }],
  ]);
  assert.deepEqual(await sources(false), [
    ["binding", { effectiveTime: "kit" }],
    ["binding", { effectiveTime: "case" }],
  ]);
});

test("a binding that throws stops the case rather than returning Error or Fail", async () => {
  const bindings: ControlBindingV1 = {
    clock: {
      kind: "binding",
      run: () => Promise.reject(new Error("fixture clock is unreachable")),
    },
  };
  await assert.rejects(
    performControl("clock", { action: "advance", untilMs: 1 }, { adapter: noAdapter, bindings, legacy: [] })
  );
});

test("every outcome is observed, a tester step or Not run, so a control never reports Pass, Fail or Error", async () => {
  const bindings: ControlBindingV1 = {
    deployment: {
      kind: "binding",
      run: () => Promise.resolve({ identity: "d", roles: [], topology: "standalone", components: [], state: "ready" }),
    },
    restart: { kind: "tester-step", instructions: "Restart the disposable deployment by hand." },
  };
  const scenarios = [
    await performControl(
      "deployment",
      { action: "boot", deployment: "d" },
      { adapter: noAdapter, bindings, legacy: [] }
    ),
    await performControl("restart", { action: "stop", deployment: "d" }, { adapter: noAdapter, bindings, legacy: [] }),
    await performControl("clock", { action: "advance" }, { adapter: noAdapter, bindings, legacy: [] }),
  ];
  for (const outcome of scenarios) {
    assert.ok(OUTCOMES.has(outcome.outcome), outcome.outcome);
    if (outcome.outcome === "not-run") {
      assert.match(outcome.reason.code, NOT_RUN_CODE);
    }
  }
});
