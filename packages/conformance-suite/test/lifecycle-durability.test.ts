// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import { inRequestWindow } from "../src/tests/lifecycle-case.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ELECTION_CASES } from "../src/tests/lifecycle-election.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES } from "../src/tests/lifecycle-erasure-evidence.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import { LIFECYCLE_RECORDED_EVENT_CASES } from "../src/tests/lifecycle-recorded-events.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { LIFECYCLE_RETENTION_REPORT_CASES } from "../src/tests/lifecycle-retention-reports.ts";
import { LIFECYCLE_REVOCATION_CASES } from "../src/tests/lifecycle-revocation.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";
import { LIFECYCLE_PROOFS } from "./fixtures/lifecycle-deployment-proofs.ts";
import {
  lifecycleTarget,
  rewriteGrants,
  runWithWireEdit,
  wallClockLifecycleTarget,
} from "./fixtures/lifecycle-target.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyOutcome } from "./legacy-view.ts";

const CASE_THREW = /Case threw/u;
const CRASH_SEAMS = /crashAfterRetainingRevocation and restartAfterRevocationCrash/u;
const RETENTION_STATEMENT = /statement of the complete grant scope/u;
const ORDERING_STATEMENT = /statement of the transaction ordering/u;
const POSITIVE_LIFETIME = /cache lifetime of 600000 ms/u;
const CLOCK_ROLLBACK = "D1a-clock-rollback-keeps-original-cache-lifetime";
const CONVEYED = "AS-39/D5-conveyed-delete-records-owner-choice-time";
const NO_RECEIPT = "AS-39/D5-conveyed-delete-without-receipt-date";
const NORMAL_REOPEN = "AS-44/acknowledged-instruction-survives-disposable-service-reopen";
const MAIN_STORE_RESTORE = "AS-44/D1-main-store-restore-never-revives-erased-grant";
const AUTHENTICATED_RECEIPT = "AS-43/D5-deletion-date-only-after-authenticated-receipt";
const REAL_CLOCK_ROWS = new Set([CONVEYED, NO_RECEIPT, NORMAL_REOPEN, MAIN_STORE_RESTORE, AUTHENTICATED_RECEIPT]);

const createTarget = (defect?: LifecycleDefect): TargetAdapter => ({
  baseUrl: "https://fixture.invalid",
  targetId: "lifecycle-proof",
  targetVersion: "1",
  roles: ["authorization-server"],
  capabilities: {
    blobs: false,
    incrementalSync: false,
    ownerTokens: false,
    refreshTokens: true,
    selfExport: false,
    separatedDeployment: false,
    singleUseGrants: true,
    views: false,
  },
  lifecycleDeployment: createLifecycleDeployment(defect),
  issueGrant: () => Promise.resolve(null),
  ownerToken: () => Promise.resolve(null),
  revokeGrant: () => Promise.resolve(),
  setup: () => Promise.resolve({ streams: [] }),
  teardown: () => Promise.resolve(),
});

// Retiring a token, restoring acknowledged history, and returning a lifecycle
// result are distinct boundaries. The fixture returns actual protocol replies
// over loopback while each defect changes one target behavior.
for (const scenario of [
  ...LIFECYCLE_DURABILITY_CASES,
  ...LIFECYCLE_CACHE_CASES,
  ...LIFECYCLE_ISSUANCE_CASES,
  ...TOKEN_LIFECYCLE_CASES,
  ...LIFECYCLE_REVOCATION_CASES,
  ...LIFECYCLE_RETENTION_REPORT_CASES,
  ...LIFECYCLE_ELECTION_CASES,
  ...LIFECYCLE_ERASURE_EVIDENCE_CASES,
  ...LIFECYCLE_ORDERING_CASES,
  ...LIFECYCLE_RECOVERY_EVIDENCE_CASES,
  ...LIFECYCLE_RECORDED_EVENT_CASES,
]) {
  it(`${scenario.caseId} observes a passing fixture and catches the controlled lifecycle defect`, async (t) => {
    const proof = LIFECYCLE_PROOFS.find(([suffix]) => scenario.caseId.endsWith(`/${suffix}`));
    assert.ok(proof, "missing targeted defect");
    const withRealClock = REAL_CLOCK_ROWS.has(scenario.caseId);
    const now = Date.now();
    if (withRealClock) {
      t.mock.method(Date, "now", () => now);
    }
    const targetFor = (defect?: LifecycleDefect) => {
      const target = createTarget(defect);
      return withRealClock ? wallClockLifecycleTarget(target, now) : target;
    };
    const normal = await runCase(scenario, makeContext(targetFor(), []));
    // After a restore this fixture cannot establish currency and fails closed with 503 temporarily_unavailable and
    // Retry-After: the refusal Core requires (Core 1739, 1820, 1823, 1825), so D1a passes like the others.
    assert.equal(legacyOutcomeName(normal.outcome), "pass", legacyDetail(normal));
    assert.ok(normal.observation?.deployment?.failureDomains.length);
    const defective = await runCase(scenario, makeContext(targetFor(proof[1]), []));
    const localExpiryIsIndependentOfRfcExp =
      scenario.caseId.endsWith("/first-single-use-token-has-bounded-expiry") && proof[1] === "omit-single-use-expiry";
    assert.equal(
      legacyOutcomeName(defective.outcome),
      localExpiryIsIndependentOfRfcExp ? "pass" : "fail",
      legacyDetail(defective)
    );
    assert.doesNotMatch(legacyDetail(defective), CASE_THREW);
  });
}

it("request windows tolerate whole-second wire precision but reject an invalid or out-of-window time", () => {
  assert.ok(inRequestWindow("1970-01-01T00:00:05.000Z", 5123, 5888));
  assert.ok(inRequestWindow("1970-01-01T00:00:06.000Z", 5123, 5888));
  assert.equal(inRequestWindow("1970-01-01T00:00:06.001Z", 5123, 5888), false);
  assert.equal(inRequestWindow("not a timestamp", 5123, 5888), false);
});

for (const id of [CONVEYED, NO_RECEIPT]) {
  it(`${id} reports no verdict when a valid ending is outside the request window`, async (t) => {
    const now = Date.now();
    t.mock.method(Date, "now", () => now);
    const scenario = LIFECYCLE_DURABILITY_CASES.find((item) => item.caseId === id);
    assert.ok(scenario);
    let observedWrite = false;
    const result = await runWithWireEdit(
      scenario,
      wallClockLifecycleTarget(lifecycleTarget(), now),
      async (request, forward) => {
        const fields = new URLSearchParams(request.body);
        if (fields.get("pdpp_disposition") !== "delete") {
          return null;
        }
        observedWrite = true;
        const expected = new Date((Math.floor(now / 1000) - 1) * 1000).toISOString();
        assert.equal(fields.get("reported_at"), id === CONVEYED ? expected : null);
        return rewriteGrants(await forward(), (grant) => {
          grant.ended_at = new Date(now - 60_000).toISOString();
        });
      }
    );
    assert.ok(observedWrite);
    assert.equal(result.outcome, "not-run");
    assert.equal(result.reason?.code, "fixture:product-clock-window");
  });
}

it("held-data lifecycle records cite their own observed answer and isolate each fault", async () => {
  const records = [
    ["P1-4", "AS-42/P1-keep-permits-held-data", "withdrawal-erases"],
    ["P6-2", "AS-42/P6-expired-grant-permits-held-data", "expiry-erases"],
    ["P6-3", "AS-42/P6-advance-election-effective-at-expiry", "advance-election-wrong-effective-at"],
  ] as const;
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  await Promise.all(
    records.map(async ([id, caseId]) => {
      const planned = plan.entries.find(({ record }) => record.id === id);
      assert.ok(planned?.kind === "cases");
      const assertionId = `${caseId}@${id}`;
      assert.deepEqual(
        planned.cases.map((item) => item.caseId),
        [assertionId]
      );
      const scenario = LIFECYCLE_DURABILITY_CASES.find((item) => item.caseId === caseId);
      assert.ok(scenario);
      await Promise.all(
        records.map(async ([faultedRecord, , fault]) => {
          const result = await runCase(scenario, makeContext(createTarget(fault), []));
          const assertion = legacyAssertionResults(plan, [result]).find((item) => item.caseId === assertionId);
          assert.equal(
            legacyOutcomeName(assertion?.outcome),
            faultedRecord === id ? "fail" : "pass",
            `${id}: ${fault}`
          );
        })
      );
    })
  );
});

it("the crash-and-retry case states P4-7, and leaves S10-revocation-16 and -17 to the implementer's statement", async () => {
  const caseId = "AS-44/P4-revocation-completes-after-durable-request-crash";
  const scenario = LIFECYCLE_REVOCATION_CASES.find((item) => item.caseId === caseId);
  assert.ok(scenario);
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const outcomes = async (adapter: TargetAdapter) => {
    const result = await runCase(scenario, makeContext(adapter, []));
    const assertions = legacyAssertionResults(plan, [result]).map(legacyOutcome);
    return Object.fromEntries(
      ["P4-7", "S10-revocation-16", "S10-revocation-17"].map((id) => [
        id,
        assertions.find((item) => item.caseId === `${caseId}@${id}`),
      ])
    );
  };
  const clean = await outcomes(createTarget());
  assert.equal(legacyOutcomeName(clean["P4-7"]?.outcome), "pass", JSON.stringify(clean["P4-7"]));
  for (const [id, statement] of [
    ["S10-revocation-16", RETENTION_STATEMENT],
    ["S10-revocation-17", ORDERING_STATEMENT],
  ] as const) {
    const result = clean[id];
    assert.ok(result?.outcome === "not-verified" && result.cause === "target", JSON.stringify(result));
    assert.match(result.missingInput, statement, id);
  }
  const discarded = await outcomes(createTarget("discard-retained-request-on-restart"));
  assert.equal(legacyOutcomeName(discarded["P4-7"]?.outcome), "fail", JSON.stringify(discarded["P4-7"]));
  // Without the crash seams the case names them for every record, as the target's to supply.
  const target = createTarget();
  const deployment = target.lifecycleDeployment;
  assert.ok(deployment);
  const seamless = await outcomes({
    ...target,
    lifecycleDeployment: {
      ...deployment,
      async open(time) {
        const fixture = await deployment.open(time);
        if (!fixture) {
          return fixture;
        }
        const { crashAfterRetainingRevocation: _crash, ...rest } = fixture;
        return rest;
      },
    },
  });
  for (const id of ["P4-7", "S10-revocation-16", "S10-revocation-17"]) {
    const result = seamless[id];
    assert.ok(result?.outcome === "not-verified" && result.cause === "target", JSON.stringify(result));
    assert.match(result.missingInput, CRASH_SEAMS, id);
  }
});

for (const scenario of LIFECYCLE_RECORDED_EVENT_CASES) {
  for (const [, defect] of LIFECYCLE_PROOFS.filter(([suffix]) => scenario.caseId.endsWith(`/${suffix}`))) {
    it(`${scenario.caseId} fails the ${defect} behavior`, async () => {
      const result = await runCase(scenario, makeContext(createTarget(defect), []));
      assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
      assert.doesNotMatch(legacyDetail(result), CASE_THREW);
    });
  }
}

it("partial-multi-grant recovery accepts a committed but unacknowledged delete and preserves its instruction on retry", async () => {
  const scenario = LIFECYCLE_RECORDED_EVENT_CASES.find(({ caseId }) => caseId.includes("partial-multi-grant"));
  assert.ok(scenario);
  const committed = await runCase(scenario, makeContext(createTarget("commit-interrupted-child-write"), []));
  assert.equal(legacyOutcomeName(committed.outcome), "pass", legacyDetail(committed));
  const replaced = await runCase(scenario, makeContext(createTarget("replace-interrupted-instruction-on-retry"), []));
  assert.equal(legacyOutcomeName(replaced.outcome), "fail", legacyDetail(replaced));
  assert.ok(legacyDetail(replaced).includes("retry changed a recorded result"), legacyDetail(replaced));
});

it("fails a cache that reports a lifetime over 60 seconds even when its reads still stop in time", async () => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) =>
    caseId.endsWith("/D1a-positive-cache-expires-by-sixty-seconds")
  );
  assert.ok(scenario);
  const result = await runCase(scenario, makeContext(createTarget("report-cache-lifetime-over-sixty-seconds"), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), POSITIVE_LIFETIME);
});

it("accepts the grant deadline as the first-token deadline and fresh consent for a linked control on upgrade", async () => {
  for (const [suffix, variant] of [
    ["first-single-use-read-window-closes-at-expiry", "single-use-token-ends-with-grant"],
    ["upgrade-requires-fresh-consent-for-unlinked-family", "require-fresh-consent-for-all-families"],
  ] as const) {
    const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith(suffix));
    assert.ok(scenario);
    // biome-ignore lint/performance/noAwaitInLoops: Each adapter opens and closes a separate test service.
    const result = await runCase(scenario, makeContext(createTarget(variant), []));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  }
});

it("leaves an unwitnessed version upgrade unverified even when both legacy families are usable", async () => {
  const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.includes("upgrade-requires-fresh-consent"));
  assert.ok(scenario);
  const adapter = createTarget();
  const deployment = adapter.lifecycleDeployment;
  assert.ok(deployment);
  const result = await runCase(
    scenario,
    makeContext(
      {
        ...adapter,
        lifecycleDeployment: {
          ...deployment,
          open: async (time) => {
            const fixture = await deployment.open(time);
            return fixture && { ...fixture, upgradeFamilies: () => Promise.resolve(null) };
          },
        },
      },
      []
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
});

// The sentinel's absence is only evidence when the record read is this grant's complete terminal
// state. An empty object or another grant's record would pass a bare "does not contain" check.
for (const [label, terminalRecord] of [
  ["an empty object", () => ({})],
  [
    "another grant's terminal record",
    () => ({ grantId: "unrelated-grant", endedAt: 1, instruction: { completedAt: 1 } }),
  ],
] as const) {
  it(`AS-44 does not pass when the terminal record read returns ${label}`, async () => {
    const scenario = LIFECYCLE_ERASURE_EVIDENCE_CASES.find(({ caseId }) =>
      caseId.endsWith("/terminal-record-omits-deleted-source-value")
    );
    assert.ok(scenario);
    const adapter = createTarget();
    const deployment = adapter.lifecycleDeployment;
    assert.ok(deployment);
    const result = await runCase(
      scenario,
      makeContext(
        {
          ...adapter,
          lifecycleDeployment: {
            ...deployment,
            open: async (time) => {
              const fixture = await deployment.open(time);
              const evidence = fixture?.erasureEvidence;
              if (!(fixture && evidence)) {
                return null;
              }
              return {
                ...fixture,
                erasureEvidence: { ...evidence, readTerminalRecord: () => Promise.resolve(terminalRecord()) },
              };
            },
          },
        },
        []
      )
    );
    assert.notEqual(result.outcome, "pass", legacyDetail(result));
  });
}

const incompleteObservations: readonly {
  suffix: string;
  arrange: (fixture: LifecycleFixture) => Partial<LifecycleFixture>;
  detail: string;
  hook?: keyof LifecycleFixture;
  condition?: string;
}[] = [
  {
    suffix: "D1-in-flight-introspection-rechecks-history-at-takeover",
    arrange: () => ({ servingInstance: () => Promise.resolve("unchanged") }),
    detail: "intact successor",
  },
  {
    suffix: "P4-family-delete-survives-takeover-and-reopen",
    arrange: () => ({ restartFromDurableHistory: () => Promise.resolve() }),
    detail: "new serving process",
  },
  {
    suffix: "P1a-partial-multi-grant-action-records-each-grant",
    hook: "failNextChildWrite",
    arrange: () => ({ failNextChildWrite: () => Promise.resolve() }),
    detail: "independent witness",
  },
  {
    suffix: "P1a-partial-multi-grant-action-records-each-grant",
    hook: "observeChildWriteInterruption",
    arrange: () => ({ observeChildWriteInterruption: () => Promise.resolve(null) }),
    detail: "independent witness",
  },
  {
    suffix: "P1a-partial-multi-grant-action-records-each-grant",
    hook: "restartFromDurableHistory",
    arrange: () => ({ restartFromDurableHistory: () => Promise.resolve() }),
    detail: "after the durable reopen",
  },
  {
    suffix: "P1a-partial-multi-grant-action-records-each-grant",
    hook: "ownerReview",
    arrange: () => ({ ownerReview: () => Promise.resolve({ grants: [] }) }),
    detail: "baseline lifecycle and owner readback",
  },
  {
    suffix: "D1a-late-introspection-past-token-expiry-records",
    arrange: (fixture) => {
      const probe = fixture.introspectionProbe;
      assert.ok(probe);
      return {
        introspectionProbe: {
          ...probe,
          async read(token, surface) {
            const response = await probe.read(token, surface);
            if (!response.authorized) {
              throw new Error("simulated lost response");
            }
            return response;
          },
        },
      };
    },
    detail: "explicit RS refusal",
  },
  {
    suffix: CLOCK_ROLLBACK,
    condition: "the clock sample is absent",
    arrange: ({ rsClock }) => {
      assert.ok(rsClock);
      return { rsClock: { ...rsClock, sample: () => Promise.resolve(null) } };
    },
    detail: "independent clock witness",
  },
  {
    suffix: CLOCK_ROLLBACK,
    condition: "the wall clock does not move back",
    arrange: ({ rsClock }) => {
      assert.ok(rsClock);
      return { rsClock: { ...rsClock, rewindWallBy: () => Promise.resolve() } };
    },
    detail: "independent clock witness",
  },
  {
    suffix: CLOCK_ROLLBACK,
    condition: "elapsed time moves back with wall time",
    arrange: ({ rsClock }) => {
      assert.ok(rsClock);
      return {
        rsClock: {
          ...rsClock,
          async sample() {
            const reading = await rsClock.sample();
            return reading && { ...reading, elapsedMs: reading.wallTimeMs };
          },
        },
      };
    },
    detail: "independent clock witness",
  },
  {
    suffix: CLOCK_ROLLBACK,
    condition: "a new introspection result accounts for the read",
    arrange: ({ introspectionProbe, rsClock }) => {
      assert.ok(introspectionProbe && rsClock);
      return {
        introspectionProbe: {
          ...introspectionProbe,
          async read(token, surface) {
            const response = await introspectionProbe.read(token, surface);
            if (response.authorized) {
              return response;
            }
            const reading = await rsClock.sample();
            assert.ok(reading);
            // A fresh positive for a revoked grant would be a different defect.
            return { status: 200, authorized: true, introspectionRequestedAtElapsedMs: reading.elapsedMs };
          },
        },
      };
    },
    detail: "did not identify the original introspection result",
  },
  {
    suffix: CLOCK_ROLLBACK,
    condition: "the independent active grant stops working",
    arrange: ({ introspectionProbe, rsClock }) => {
      assert.ok(introspectionProbe && rsClock);
      let rewound = false;
      return {
        rsClock: {
          ...rsClock,
          async rewindWallBy(milliseconds) {
            await rsClock.rewindWallBy(milliseconds);
            rewound = true;
          },
        },
        introspectionProbe: {
          ...introspectionProbe,
          read: (token, surface) =>
            rewound ? Promise.resolve({ status: 503, authorized: false }) : introspectionProbe.read(token, surface),
        },
      };
    },
    detail: "independent active grant was unreadable",
  },
];

for (const { suffix, arrange, detail, hook, condition } of incompleteObservations) {
  const expectation = condition
    ? `is unverified when ${condition}`
    : `leaves an incomplete ${hook ?? "deployment"} observation unverified`;
  it(`${suffix} ${expectation}`, async () => {
    const scenario = [...LIFECYCLE_RECORDED_EVENT_CASES, ...LIFECYCLE_REVOCATION_CASES, ...LIFECYCLE_CACHE_CASES].find(
      ({ caseId }) => caseId.endsWith(suffix)
    );
    assert.ok(scenario);
    const target = createTarget();
    const deployment = target.lifecycleDeployment;
    assert.ok(deployment);
    const result = await runCase(
      scenario,
      makeContext(
        {
          ...target,
          lifecycleDeployment: {
            ...deployment,
            async open(time) {
              const fixture = await deployment.open(time);
              return fixture && { ...fixture, ...arrange(fixture) };
            },
          },
        },
        []
      )
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.ok(legacyDetail(result).includes(detail), legacyDetail(result));
  });
}

it("recovery isolation needs a healthy same-surface read and contract-specific denials", async () => {
  const scenario = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) =>
    caseId.endsWith("/recovery-does-not-create-or-reopen-data-grant")
  );
  assert.ok(scenario);
  const clean = await runCase(scenario, makeContext(createTarget(), []));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
  // A failing read subsystem or a service error is not evidence that recovery left authority closed.
  for (const defect of ["recovery-read-outage", "recovery-denial-server-error"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each defect needs its own fixture transaction.
    const result = await runCase(scenario, makeContext(createTarget(defect), []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${defect}: ${legacyDetail(result)}`);
  }
  // An observed reopened credential still fails.
  const reopened = await runCase(scenario, makeContext(createTarget("recovery-token-reads"), []));
  assert.equal(legacyOutcomeName(reopened.outcome), "fail", legacyDetail(reopened));
});

it("a retried multi-grant action fails when it rewrites any member of a recorded erasure instruction", async () => {
  const scenario = LIFECYCLE_RECORDED_EVENT_CASES.find(({ caseId }) =>
    caseId.endsWith("/P1a-partial-multi-grant-action-records-each-grant")
  );
  assert.ok(scenario);
  const clean = await runCase(scenario, makeContext(createTarget(), []));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
  const rewritten = await runCase(scenario, makeContext(createTarget("retry-rewrites-recorded-erasure"), []));
  assert.equal(legacyOutcomeName(rewritten.outcome), "fail", legacyDetail(rewritten));
});

/** The proof fixture with one control replaced, so a case sees a failure and a missing control together. */
function withControl(
  defect: LifecycleDefect,
  patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>
): TargetAdapter {
  const target = createTarget(defect);
  const deployment = target.lifecycleDeployment;
  assert.ok(deployment);
  return {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      async open(now) {
        const fixture = await deployment.open(now);
        return fixture && { ...fixture, ...patch(fixture) };
      },
    },
  };
}

const recorded = (suffix: string) => {
  const found = LIFECYCLE_RECORDED_EVENT_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found);
  return found;
};

it("pairwise continuity reports a changed identifier even when the new-pair grant is missing", async () => {
  // Pairwise identifiers: a changed identifier for a known pair is observed before the new-pair grant fails to issue.
  let calls = 0;
  const pairwise = withControl("reassign-pairwise-after-restore", (fixture) => ({
    issue: async (options) => {
      calls += 1;
      if (options.ownerId === "owner-3") {
        return null;
      }
      const grant = await fixture.issue(options);
      // The sixth call is the first known pair read again after the restore.
      return grant && calls === 6
        ? { ...grant, issuedGrant: { ...(grant.issuedGrant as object), subject: { id: "changed-after-restore" } } }
        : grant;
    },
  }));
  const pairwiseResult = await runCase(recorded("D1-pairwise-identifier-survives-restore"), makeContext(pairwise, []));
  assert.equal(legacyOutcomeName(pairwiseResult.outcome), "fail", legacyDetail(pairwiseResult));
});

it("identifier allocation reports a reused grant id even when the later erasure is unacknowledged", async () => {
  // Identifiers: a reused grant id is observed before the post-restore erasure fails to acknowledge.
  let erasures = 0;
  const identifiers = withControl("reuse-grant-id-after-restore", (fixture) => ({
    ownerErase: async (grantId, when) => {
      erasures += 1;
      const result = await fixture.ownerErase(grantId, when);
      return erasures > 1 ? { ...result, acknowledged: false } : result;
    },
  }));
  const identifierResult = await runCase(recorded("D1-ids-are-not-reused-after-restore"), makeContext(identifiers, []));
  assert.equal(legacyOutcomeName(identifierResult.outcome), "fail", legacyDetail(identifierResult));
});

it("a multi-grant retry reports completion with a pending grant even when the reopen is unobserved", async () => {
  // Multi-grant: completion reported with a grant pending is observed before the reopen shows no new session.
  const multi = withControl("report-multi-grant-complete-with-pending", () => ({
    restartFromDurableHistory: async () => undefined,
  }));
  const multiResult = await runCase(
    recorded("P1a-partial-multi-grant-action-records-each-grant"),
    makeContext(multi, [])
  );
  assert.equal(legacyOutcomeName(multiResult.outcome), "fail", legacyDetail(multiResult));
});
