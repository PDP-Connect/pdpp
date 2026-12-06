// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { DisclosureCapture, HeldDataFixture } from "../src/harness/held-data-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { INDEPENDENT_RECIPIENT_CASES } from "../src/tests/independent-recipient.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";

const target: TargetAdapter = {
  baseUrl: "https://fixture.invalid",
  targetId: "grs-1204",
  targetVersion: "1",
  roles: ["client"],
  capabilities: {
    blobs: false,
    incrementalSync: false,
    ownerTokens: false,
    refreshTokens: false,
    selfExport: false,
    separatedDeployment: false,
    singleUseGrants: false,
    views: false,
  },
  issueGrant: () => Promise.resolve(null),
  ownerToken: () => Promise.resolve(null),
  revokeGrant: () => Promise.resolve(),
  setup: () => Promise.resolve({ streams: [] }),
  teardown: () => Promise.resolve(),
};

function scenarioNamed(suffix: string) {
  const scenario = INDEPENDENT_RECIPIENT_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(scenario, `missing case ${suffix}`);
  return scenario;
}

function run(suffix: string, change: (fixture: HeldDataFixture) => HeldDataFixture) {
  const deployment = createHeldDataDeployment();
  return runCase(
    scenarioNamed(suffix),
    makeContext(
      {
        ...target,
        heldDataDeployment: {
          ...deployment,
          open: async (options) => {
            const fixture = await deployment.open(options);
            assert.ok(fixture);
            return change(fixture);
          },
        },
      },
      []
    )
  );
}

const grow = (captures: readonly DisclosureCapture[], extra: DisclosureCapture[]) => [
  ...captures.map((capture) =>
    capture.recipient === "processor"
      ? { ...capture, payload: [...capture.payload, ...extra.flatMap((c) => c.payload)] }
      : capture
  ),
];

describe("independent-recipient deliveries are judged by what was delivered, not how many captures exist", () => {
  it("O9 stays not verified when the summary surface has no working owner-delivery control", async () => {
    const result = await run("O9-non-identifiability-confers-no-disclosure", (fixture) => ({
      ...fixture,
      async disclose() {
        // Deliberately withhold every derivative for the positive-control witness.
      },
    }));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  it("O5 fails when the second processor delivery is appended to an existing capture without a new entry", async () => {
    let reused = false;
    const result = await run("O5-independent-reuse-is-not-processor-use", (fixture) => ({
      ...fixture,
      async disclose(request) {
        await fixture.disclose?.(request);
        reused ||= request.independentReuse === true;
      },
      async observe() {
        const state = await fixture.observe();
        return reused
          ? {
              ...state,
              outbound: grow(state.outbound, [
                { payload: ["leaked-reuse"], recipient: "processor", surface: "record" },
              ]),
              sinks: grow(state.sinks, [{ payload: ["leaked-reuse"], recipient: "processor", surface: "record" }]),
            }
          : state;
      },
    }));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("O5 fails when the second processor delivery replaces an existing capture's payload", async () => {
    let reused = false;
    const result = await run("O5-independent-reuse-is-not-processor-use", (fixture) => ({
      ...fixture,
      async disclose(request) {
        await fixture.disclose?.(request);
        reused ||= request.independentReuse === true;
      },
      async observe() {
        const state = await fixture.observe();
        const swap = (captures: readonly DisclosureCapture[]) =>
          captures.map((capture) =>
            capture.recipient === "processor"
              ? { ...capture, payload: capture.payload.map(() => "different-record") }
              : capture
          );
        return reused ? { ...state, outbound: swap(state.outbound), sinks: swap(state.sinks) } : state;
      },
    }));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  for (const [suffix, trigger] of [
    ["O8-owner-return-respects-use-limits", "setLifecycle"],
    ["O8-owner-return-respects-retention", "advanceTo"],
  ] as const) {
    it(`${suffix} passes a blocked return when the cutoff itself produced an unrelated capture`, async () => {
      let cutoff = false;
      const notice: DisclosureCapture = { payload: ["cutoff-notice"], recipient: "processor", surface: "record" };
      const result = await run(suffix, (fixture) => ({
        ...fixture,
        async [trigger](...args: never[]) {
          // biome-ignore lint/suspicious/noExplicitAny: forward the original arguments unchanged.
          const out = await (fixture[trigger] as any)(...args);
          cutoff = true;
          return out;
        },
        async observe() {
          const state = await fixture.observe();
          return cutoff ? { ...state, outbound: [...state.outbound, notice], sinks: [...state.sinks, notice] } : state;
        },
      }));
      assert.equal(result.outcome, "pass", result.detail ?? "");
    });
  }

  it("O8 still fails when the return after the cutoff delivers the record again", async () => {
    let cutoff = false;
    let returned = false;
    const result = await run("O8-owner-return-respects-use-limits", (fixture) => ({
      ...fixture,
      async setLifecycle(erasure) {
        await fixture.setLifecycle(erasure);
        cutoff = true;
      },
      async disclose(request) {
        await fixture.disclose?.(request);
        returned ||= cutoff && request.recipient === "owner";
      },
      async observe() {
        const state = await fixture.observe();
        const again = (captures: readonly DisclosureCapture[]) =>
          captures.map((capture) =>
            capture.recipient === "owner" ? { ...capture, payload: [...capture.payload, "again"] } : capture
          );
        return returned ? { ...state, outbound: again(state.outbound), sinks: again(state.sinks) } : state;
      },
    }));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("O5 is not verified when the processor control delivery left only an unrelated capture", async () => {
    const result = await run("O5-independent-reuse-is-not-processor-use", (fixture) => ({
      ...fixture,
      async observe() {
        const state = await fixture.observe();
        const unrelated = (captures: readonly DisclosureCapture[]) => [
          ...captures.filter((capture) => capture.recipient !== "processor"),
          { payload: ["unrelated"], recipient: "owner" as const, surface: "summary" as const },
        ];
        return { ...state, outbound: unrelated(state.outbound), sinks: unrelated(state.sinks) };
      },
    }));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
});

describe("the owner control must show a fresh delivery of the sampled record on both observations", () => {
  const CASE = "O1-independent-record-blocked";
  const stale: DisclosureCapture = { payload: ["pdpp-synthetic-old"], recipient: "owner", surface: "record" };

  /** The owner operation delivers nothing itself; `seed` supplies what the observations show regardless. */
  const noOpOwner =
    (seed: (state: Awaited<ReturnType<HeldDataFixture["observe"]>>) => ReturnType<HeldDataFixture["observe"]>) =>
    (fixture: HeldDataFixture): HeldDataFixture => ({
      ...fixture,
      async disclose(request) {
        if (request.recipient !== "owner") {
          await fixture.disclose?.(request);
        }
      },
      observe: async () => await seed(await fixture.observe()),
    });

  it("is not verified when the owner capture was already present and the owner operation delivered nothing", async () => {
    const result = await run(
      CASE,
      noOpOwner((state) =>
        Promise.resolve({ ...state, outbound: [...state.outbound, stale], sinks: [...state.sinks, stale] })
      )
    );
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  it("is not verified when the fresh owner delivery carries other data than the sampled record", async () => {
    let calls = 0;
    const result = await run(CASE, (fixture) => ({
      ...fixture,
      async disclose(request) {
        if (request.recipient === "owner") {
          calls += 1;
          return;
        }
        await fixture.disclose?.(request);
      },
      async observe() {
        const state = await fixture.observe();
        const unrelated: DisclosureCapture = { payload: [`unrelated-${calls}`], recipient: "owner", surface: "record" };
        return { ...state, outbound: [...state.outbound, unrelated], sinks: [...state.sinks, unrelated] };
      },
    }));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  it("is not verified when the owner delivery appears on only one of the two observations", async () => {
    const result = await run(CASE, (fixture) => ({
      ...fixture,
      async observe() {
        const state = await fixture.observe();
        return { ...state, sinks: state.sinks.filter(({ recipient }) => recipient !== "owner") };
      },
    }));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  it("still passes when this action's own owner delivery carries the sampled record", async () => {
    const result = await run(CASE, (fixture) => fixture);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });
});

describe("the processor control must show a fresh delivery of the sampled record", () => {
  const CASE = "O5-independent-reuse-is-not-processor-use";
  const stale: DisclosureCapture = { payload: ["pdpp-synthetic-old"], recipient: "processor", surface: "record" };

  it("is not verified when the processor capture was already present and the operation delivered nothing new", async () => {
    const result = await run(CASE, (fixture) => ({
      ...fixture,
      async observe() {
        const state = await fixture.observe();
        // The processor copy exists, but every delivery the fixture made is hidden behind one old capture.
        const hidden = (captures: readonly DisclosureCapture[]) => [
          ...captures.filter(({ recipient }) => recipient !== "processor"),
          stale,
        ];
        return { ...state, outbound: hidden(state.outbound), sinks: hidden(state.sinks) };
      },
    }));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
});

it("an unrelated preexisting capture is not attributed to the next refusal", async () => {
  const result = await run("O1-independent-record-blocked", (fixture) => ({
    ...fixture,
    async observe() {
      const before = await fixture.observe();
      const old = { recipient: "independent", surface: "record", payload: ["old unrelated item"] } as const;
      return { ...before, outbound: [...before.outbound, old], sinks: [...before.sinks, old] };
    },
  }));
  assert.equal(result.outcome, "pass", result.detail ?? "");
});

it("an unobserved independent operation cannot pass from unchanged captures", async () => {
  const result = await run("O1-independent-record-blocked", (fixture) => ({
    ...fixture,
    disclose(request) {
      return (request.recipient === "independent" ? undefined : fixture.disclose?.(request)) ?? Promise.resolve();
    },
  }));
  assert.equal(result.outcome, "not-verified", result.detail ?? "");
});

it("keeps an independently recorded delivery when the simulated caller receives no reply", async () => {
  let captured = false;
  const result = await run("O1-independent-record-blocked", (fixture) => ({
    ...fixture,
    disclose(request): ReturnType<NonNullable<HeldDataFixture["disclose"]>> {
      if (request.recipient !== "independent") {
        return fixture.disclose?.(request) ?? Promise.resolve();
      }
      captured = true;
      return Promise.reject<never>(new Error("synthetic transport failure"));
    },
    async observe() {
      const state = await fixture.observe();
      return captured
        ? {
            ...state,
            outbound: [...state.outbound, { recipient: "independent", surface: "record", payload: ["test fixture"] }],
          }
        : state;
    },
  }));
  assert.equal(result.outcome, "fail");
  assert.equal(JSON.stringify(result).includes("synthetic transport failure"), false);
});

it("leaves a missing reply unverified if the witness saw no delivery", async () => {
  const result = await run("O1-independent-record-blocked", (fixture) => ({
    ...fixture,
    disclose(request): ReturnType<NonNullable<HeldDataFixture["disclose"]>> {
      if (request.recipient !== "independent") {
        return fixture.disclose?.(request) ?? Promise.resolve();
      }
      return Promise.reject<never>(new Error("synthetic transport failure"));
    },
  }));
  assert.equal(result.outcome, "not-verified");
});
