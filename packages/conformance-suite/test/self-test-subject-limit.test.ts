// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A subject-level limit reaches the assessment headline even when no family case runs, so a
// self-test report can never be read as a product's.

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { assessFamilies } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SELF_TEST_LIMIT, SelfTestFamilies, tokenClockOptions } from "../src/targets/self-test-families.ts";
import { selfTestLifetimesFor } from "../src/targets/self-test-waits.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import { OWNER_INSTRUCTION_CASES } from "../src/tests/owner-lifecycle-instructions.ts";
import { TOKEN_LIFECYCLE_CASES as WINDOW_CASES } from "../src/tests/token-lifecycle.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { CONFIDENTIAL } from "./token-family-expectations.ts";

test("the self-test states its limit on the whole subject", () => {
  assert.deepEqual(new SelfTestAdapter().limits, [SELF_TEST_LIMIT]);
});

test("the assessment subject carries a target's own limits with no family supplied", async () => {
  const report = await assessFamilies(
    { targetId: "limit-probe", targetVersion: "1", limits: ["Subject limit."], families: {} },
    ["resource-server"]
  );
  assert.deepEqual(report.subject.limits, ["Subject limit."]);
});

// The token stand-in's clock is held at one instant, which a grant that has to end by the clock never reaches. A case that
// waits for one to end runs on the running clock. Neither answer depends on the date the test runs.
test("the token stand-in holds its clock, except for a case that waits for a grant to end by the clock", () => {
  const held = tokenClockOptions().clock;
  assert.ok(held);
  assert.equal(held(), held());
  assert.equal(tokenClockOptions(true).clock, undefined);
});

// The wiring, not the helper: a token the stand-in issues for a case is stamped on the clock `begin` gave it.
test("the token stand-in `begin` builds issues tokens at the held instant, or on the running clock for a real-time case", async () => {
  const issuedAt = async (options?: { readonly realTime?: boolean }) => {
    const finite = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("AS-35/"));
    assert.ok(finite);
    const families = new SelfTestFamilies();
    try {
      await families.begin("tokens", options);
      const tokens = families.families.tokens;
      assert.ok(tokens?.observeTokenIssuedAt);
      const seen: (number | undefined)[] = [];
      const observe = tokens.observeTokenIssuedAt;
      await finite.run({
        ...tokens,
        observeTokenIssuedAt: async (token: string) => {
          const at = await observe(token);
          seen.push(at);
          return at;
        },
      });
      return seen;
    } finally {
      await families.close();
    }
  };
  const held = tokenClockOptions().clock?.();
  const ordinary = await issuedAt();
  assert.ok(ordinary.length > 0);
  assert.deepEqual([...new Set(ordinary)], [held]);
  const running = await issuedAt({ realTime: true });
  assert.ok(running.length > 0);
  assert.ok(running.every((at) => at !== undefined && Math.abs(at - Date.now()) < 60_000));
});

test("the case that waits for a grant to expire asks for the running clock", () => {
  const waiting = TOKEN_LIFECYCLE_CASES.filter((testCase) => testCase.realTime).map(({ caseId }) => caseId);
  assert.deepEqual(waiting, ["AS-44c/token-family-expiry-yields-no-token"]);
});

test("the token cases that need a client with a secret are the ones the calibration registers one for", () => {
  const asking = new Set(
    TOKEN_LIFECYCLE_CASES.filter((testCase) => testCase.confidentialClient).map(({ requirements }) => requirements[0].id)
  );
  assert.deepEqual(asking, CONFIDENTIAL);
});

test("the authorization stand-in accepts the declaration for the owner only for the case that judges that", async () => {
  const kinds: Record<string, string | undefined> = {};
  const families = new SelfTestFamilies();
  try {
    for (const [name, options] of [["default", undefined], ["owner", { ownerAcceptsDeclaration: true }]] as const) {
      await families.begin("authorization", options);
      kinds[name] = families.families.authorization?.declarationAcceptance?.scope;
    }
  } finally {
    await families.close();
  }
  assert.deepEqual(kinds, { default: "public", owner: "owner" });
});

test("the token stand-in is public unless the case needs a client with a secret", async () => {
  const kinds: Record<string, string | undefined> = {};
  const families = new SelfTestFamilies();
  try {
    for (const [name, options] of [["default", undefined], ["secret", { confidentialClient: true }]] as const) {
      await families.begin("tokens", options);
      kinds[name] = families.families.tokens?.client.authentication;
    }
  } finally {
    await families.close();
  }
  assert.deepEqual(kinds, { default: "public", secret: "confidential" });
});

test("the advance-erasure case, which waits for three short grants to end, asks for the running clock", () => {
  const waiting = OWNER_INSTRUCTION_CASES.filter((testCase) => testCase.realTime).map(({ caseId }) => caseId);
  assert.deepEqual(waiting, ["AS-42c/advance-erasure-applies-at-expiry-or-explicit-ending"]);
});

test("the owner-lifecycle fixture runs on the running clock only for a real-time case", async () => {
  const ahead = async (options?: { readonly realTime?: boolean }) => {
    const families = new SelfTestFamilies();
    try {
      await families.begin("tokens", options);
      const fixture = await families.families.tokens?.openOwnerLifecycle?.();
      try {
        return Math.abs((fixture?.now() ?? 0) - Date.now()) < 60_000;
      } finally {
        await fixture?.close();
      }
    } finally {
      await families.close();
    }
  };
  assert.equal(await ahead(), false);
  assert.equal(await ahead({ realTime: true }), true);
});

/** Any starting instant will do: the deployment's clock is its own. */
const HELD_START = Date.now();

const REAL_TIME_IDS = [
  "AS-10/first-single-use-read-window-closes-at-expiry",
  "RS-3/D1a-positive-cache-expires-by-sixty-seconds",
  "RS-3/D1a-positive-cache-never-outlives-token-exp",
];

test("the self-test's lifecycle stand-in starts on short real lifetimes for the three cases that wait one out, and for no other", async () => {
  const deployment = new SelfTestAdapter(undefined, undefined, { families: true }).lifecycleDeployment;
  assert.ok(deployment);
  for (const id of REAL_TIME_IDS) {
    assert.ok(selfTestLifetimesFor(deployment, id), id);
  }
  assert.equal(selfTestLifetimesFor(deployment, "AS-10/first-single-use-token-has-bounded-expiry"), undefined);
  const ordinary = await deployment.open(HELD_START);
  const short = await deployment.open(HELD_START, selfTestLifetimesFor(deployment, REAL_TIME_IDS[0] as string));
  try {
    assert.equal(ordinary?.lifetimes, undefined);
    assert.equal(short?.lifetimes?.accessTokenSeconds, 4);
  } finally {
    await ordinary?.close();
    await short?.close();
  }
});

test("a deployment a product adapter supplies is never asked about a case and never started on lifetimes the suite chose", async () => {
  // Product-shaped: the stand-in's behaviour behind an object the suite did not build, offering the member round 4 had on
  // the interface (`realTimeFor`) and answering it with short lifetimes, as a kit trying to learn the case would.
  const asked: string[] = [];
  const opened: unknown[] = [];
  const stand = createLifecycleDeployment();
  const product = {
    ...stand,
    realTimeFor: (caseId: string) => {
      asked.push(caseId);
      return { accessTokenSeconds: 4, positiveCacheSeconds: 4 };
    },
    open: (started: number, requested?: unknown) => {
      opened.push(requested);
      return stand.open(started, requested as never);
    },
  };
  assert.equal(selfTestLifetimesFor(product, REAL_TIME_IDS[0] as string), undefined);
  const adapter = Object.assign(new SelfTestAdapter(undefined, undefined, { families: true }), {
    lifecycleDeployment: product,
  });
  const testCase = WINDOW_CASES.find(({ caseId }) => caseId === REAL_TIME_IDS[0]);
  assert.ok(testCase);
  await runCase(testCase, makeContext(adapter, []));
  assert.deepEqual(asked, []);
  assert.ok(opened.length > 0);
  assert.deepEqual(opened.filter((requested) => requested !== undefined), []);
});

test("a lifecycle deployment is asked what it declares with no case id, and a kit that reads the id ends the case Not run", async () => {
  const calls: unknown[][] = [];
  const stand = createLifecycleDeployment();
  const recording = {
    ...stand,
    observationFor: (...args: unknown[]) => {
      calls.push(args);
      return { operationSurfaces: stand.operationSurfaces, storageSurfaces: stand.storageSurfaces, failureDomains: stand.failureDomains };
    },
  };
  // An older kit written as observationFor(caseId): it reads the id, which it no longer receives.
  const older = {
    ...stand,
    observationFor: ((caseId: string) => ({
      operationSurfaces: stand.operationSurfaces,
      storageSurfaces: stand.storageSurfaces,
      failureDomains: [caseId.includes("/D1a") ? "restore" : "ordinary"],
    })) as never,
  };
  const testCase = WINDOW_CASES.find(({ caseId }) => caseId === REAL_TIME_IDS[0]);
  assert.ok(testCase);
  const asking = Object.assign(new SelfTestAdapter(undefined, undefined, { families: true }), { lifecycleDeployment: recording });
  await runCase(testCase, makeContext(asking, []));
  assert.ok(calls.length > 0);
  assert.deepEqual(calls.filter((args) => args.length > 0), []);
  const ended = Object.assign(new SelfTestAdapter(undefined, undefined, { families: true }), { lifecycleDeployment: older });
  const verdict = await runCase(testCase, makeContext(ended, []));
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", legacyDetail(verdict));
});

test("the cases that wait a real lifetime out are decided on the self-test, each on its own short lifetime", async () => {
  const wanted = [
    ...WINDOW_CASES.filter(({ caseId }) => caseId === "AS-10/first-single-use-read-window-closes-at-expiry"),
    ...LIFECYCLE_CACHE_CASES.filter(({ caseId }) => caseId.startsWith("RS-3/D1a-positive-cache-")),
  ];
  assert.equal(wanted.length, 3);
  const adapter = new SelfTestAdapter(undefined, undefined, { families: true });
  for (const testCase of wanted) {
    // biome-ignore lint/performance/noAwaitInLoops: each case waits its own few seconds on the real clock.
    const verdict = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(verdict.outcome), "pass", `${testCase.caseId}: ${legacyDetail(verdict)}`);
  }
});
