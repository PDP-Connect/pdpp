// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CapturedTokenIntrospectionLifecycle, TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import type { LifecycleDeployment, LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { fail, makeContext, pass, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { deploymentCase } from "../src/tests/lifecycle-case.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { lacking } from "./fixtures/lacking.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const DIGEST = "a".repeat(64);
const NO_RELEASE = /supplied fixture.*not the deployed product/u;
const ELAPSED = 1_800_000_000_000;

function capture(status: number, active: boolean, at: number) {
  return { status, active, at };
}

function ending(status = 200, active = false) {
  return {
    sameCredential: true,
    endedAt: ELAPSED,
    before: capture(200, true, ELAPSED - 1),
    after: capture(status, active, ELAPSED + 1000),
  };
}

function closedLifecycle() {
  return {
    revokedAccess: ending(),
    expiredAccess: ending(),
    revokedRefresh: ending(),
    companion: { kind: "known-absent", inventoryObserved: true } as const,
  };
}

async function tokenCase(prefix: string, record: string, evidence: CapturedTokenIntrospectionLifecycle) {
  const probe = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith(`${prefix}/`));
  assert.ok(probe, prefix);
  const family = {
    kind: "tokens",
    limits: [],
    metadataUrl: "https://offline.invalid",
    client: { id: "fixture-client", redirectUri: "https://offline.invalid/callback", authentication: "public" },
    ordinaryDetail: {},
    introspect: () => Promise.reject(new Error("The offline classifier must not make requests.")),
    read: () => Promise.reject(new Error("The offline classifier must not make requests.")),
    capturedIntrospectionLifecycle: () => Promise.resolve(evidence),
  } satisfies TokenLifecycleFamily;
  const outcomes = await runFamilyAssertions(probe, { families: { tokens: family } });
  const chosen = outcomes.find(({ caseId }) => caseId.endsWith(`@${record}`));
  assert.ok(chosen, record);
  return chosen;
}

// 0036125218 made AS-8 judge revocation from the case's own introspection before and after an owner revocation, and
// stopped it reading lifecycle observations the deployment supplied. Supplied observations can therefore neither pass
// nor fail AS-8; without the owner revocation control the case stays Not run and names that control.
test("AS-8 is not decided by supplied lifecycle observations, whatever they report", async () => {
  const closed = closedLifecycle();
  const one = { revokedAccess: closed.revokedAccess };
  const companion = { kind: "declared", coveredGrants: 2, allCoveredGrantsEnded: true, status: ending(200, true) } as const;
  for (const evidence of [
    closed,
    one,
    { ...closed, expiredAccess: ending(503, true) },
    { ...one, revokedRefresh: ending(200, true) },
    { ...closed, companion },
  ]) {
    for (const record of ["AS-8", "S10-revocation-20"]) {
      // biome-ignore lint/performance/noAwaitInLoops: each offline observation is classified on its own.
      const outcome = await tokenCase("AS-8", record, evidence);
      assert.equal(outcome.outcome, "not-run", record);
      assert.equal(outcome.reason.code, "control:tokens.controls.endGrant", record);
    }
  }
});

test("only a read-window observation at least one second past reported exp can contradict a fractional deadline", async () => {
  const observed = (at: number, active: boolean, status = 200) => ({
    singleUse: {
      sameCredential: true,
      initial: capture(200, true, ELAPSED - 5000),
      reportedExp: ELAPSED / 1000,
      after: capture(status, active, at),
    },
  });
  assert.equal(legacyOutcomeName((await tokenCase("AS-10", "AS-10", observed(ELAPSED, true))).outcome), "not-verified");
  assert.equal((await tokenCase("AS-10", "8.L2000a", observed(ELAPSED, true))).outcome, "pass");
  assert.equal((await tokenCase("AS-10", "AS-10", observed(ELAPSED + 1000, true))).outcome, "fail");
  assert.equal(
    legacyOutcomeName((await tokenCase("AS-10", "AS-10", observed(ELAPSED + 1000, true, 429))).outcome),
    "not-verified"
  );
});

async function deploymentVerdict(digest: string | undefined, contradiction: boolean) {
  const fixture = { close: () => Promise.resolve() } as LifecycleFixture;
  const deployment = {
    adapterId: "offline-fixture",
    failureDomains: ["captured records"],
    operationSurfaces: ["recorded status"],
    storageSurfaces: ["recorded history"],
    ...(digest && { configurationDigest: digest }),
    open: () => Promise.resolve(fixture),
  } satisfies LifecycleDeployment & { configurationDigest?: string };
  const adapter = Object.assign(new SelfTestAdapter(), { lifecycleDeployment: deployment });
  const probe = deploymentCase("AS-44", "fixture-provenance", "A stored readback", "adapter-observed", () =>
    Promise.resolve(contradiction ? fail("A decided contradiction") : pass())
  );
  return await runCase(probe, makeContext(adapter, []));
}

test("a deployment pass without a valid digest describes only its fixture; a proven violation stays a failure", async () => {
  const fixtureOnly = await deploymentVerdict(undefined, false);
  assert.equal(fixtureOnly.outcome, "pass");
  assert.match(JSON.stringify(fixtureOnly.observation), NO_RELEASE);
  const invalid = await deploymentVerdict("not-a-configuration-digest", false);
  assert.match(JSON.stringify(invalid.observation), NO_RELEASE);
  const tied = await deploymentVerdict(DIGEST, false);
  assert.equal(tied.outcome, "pass");
  assert.ok(JSON.stringify(tied.observation).includes(DIGEST));
  assert.equal((await deploymentVerdict(DIGEST, true)).outcome, "fail");
});

test("owner wording with equivalent durations can be reviewed without treating unknown words as a violation", async () => {
  const probe = OWNER_ENDING_CASES.find(({ caseId }) => caseId.startsWith("P1-1/"));
  assert.ok(probe);
  const sections = {
    scope: "All data received, copies, backups and derivatives including model examples.",
    exceptions:
      "Legally required retention, learned parameters, non-identifiable data and independently acquired copies.",
    delivery:
      "The app learns only when the server answers. It checks once a day while it runs. A try is not a receipt. There is no maximum delay.",
    outage:
      "If it shuts down permanently, use for the approved purpose can continue until the retention ceiling or indefinitely.",
    stopUse:
      "Stop use as soon as practicable within a 48-hour stop-use window from the effective time, or at once if late.",
    deletion: "Delete within PT720H of first authenticated receipt or the retention limit, whichever comes first.",
    proof: "These are duties of conforming clients and not proof of remote deletion.",
  };
  const family = {
    kind: "tokens",
    limits: [],
    metadataUrl: "https://offline.invalid",
    client: { id: "fixture-client", redirectUri: "https://offline.invalid/callback", authentication: "public" },
    ordinaryDetail: {},
    introspect: () => Promise.reject(new Error("No authorization traffic in this evidence check.")),
    read: () => Promise.reject(new Error("No authorization traffic in this evidence check.")),
  } satisfies TokenLifecycleFamily;
  async function check(text: Record<string, string>) {
    const supplied = {
      ...family,
      capturedOwnerDeleteNotices: () => Promise.resolve([{ grantId: "synthetic-grant", sections: text }]),
    };
    const rows = await runFamilyAssertions(probe as NonNullable<typeof probe>, { families: { tokens: supplied } });
    return rows.find(({ caseId }) => caseId.endsWith("@7.15-12"));
  }
  assert.equal((await check(sections))?.outcome, "pass");
  assert.equal((await check({ ...sections, deletion: "The app need not delete the data." }))?.outcome, "fail");
  const unknown = await check({ ...sections, proof: "See the explanation." });
  assert.equal(unknown?.outcome, "not-run");
  assert.ok(lacking(unknown).includes("needs review of the captured page"));
  assert.ok(unknown && "reason" in unknown && unknown.reason.code === "input:review:owner-notice");
  assert.equal((await check({ ...sections, scope: "" }))?.outcome, "fail");
});
