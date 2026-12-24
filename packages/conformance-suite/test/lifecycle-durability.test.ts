// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../src/harness/lifecycle-deployment.ts";
import { fail, makeContext, notRun, pass, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { reason } from "../src/report/verdict.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import {
  HISTORY_LOSS_VARIANT,
  labelHistoryLossVerdict,
  LIFECYCLE_DURABILITY_CASES,
} from "../src/tests/lifecycle-durability.ts";
import { REVOCATION_PROPAGATION, windowClosed } from "../src/tests/lifecycle-case.ts";
import { LIFECYCLE_ELECTION_CASES } from "../src/tests/lifecycle-election.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES } from "../src/tests/lifecycle-erasure-evidence.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { LIFECYCLE_RECORDED_EVENT_CASES } from "../src/tests/lifecycle-recorded-events.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { LIFECYCLE_RETENTION_REPORT_CASES } from "../src/tests/lifecycle-retention-reports.ts";
import {
  type InRequestSample,
  both,
  judgeInRequestEndedScope,
  nextKillPoints,
  pointsAfterCoarse,
  reachesStagedState,
  refineKillPoints,
  judgeInRequestOrdering,
  judgeInRequestRetention,
  LIFECYCLE_REVOCATION_CASES,
} from "../src/tests/lifecycle-revocation.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";
import { LIFECYCLE_PROOFS } from "./fixtures/lifecycle-deployment-proofs.ts";
import { DECLARED, json, lifecycleTarget, recordedOwnerReview, reports, runWithWireEdit, SAME, withBuild } from "./fixtures/lifecycle-target.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyOutcome } from "./legacy-view.ts";

// The short grants these cases watch end on the real clock; the stand-in has no latency, so the waits stay short.
realExpiry.lifetimeMs = 3200;
realExpiry.marginMs = 600;
// A read that is still served after an ending waits out the 60-second propagation bound (Core 2785); the stand-in has no latency.
REVOCATION_PROPAGATION.waitMs = 20;

const CASE_THREW = /Case threw/u;
const NO_ALLOCATION = /no new grant and instruction ID were measured/u;

// Decided from the product's own introspection answers; the wrapper-fault proof is "AS-8 decides from the introspection answers" below.
const WRAPPER_PROVEN = ["AS-8/signed-token-status-inactive-after-revocation-before-expiry"] as const;
// Decided by reading the served page: the proof is that a reader who finds the contradicting words fails the case, in
// the named test file, not a seeded defect of this fixture. This fixture serves no page, so these read Not run here.
const READING_PROVEN = [
  // Decided from the served durability statement and a reader's verdict on it (a6709edf5e); prose-reading-lifecycle.test.ts.
  "AS-44/D4-owner-discloses-durability-and-cache-limits",
  "AS-44/D4-owner-durability-makes-no-disk-loss-survival-claim",
  "AS-44/D4-owner-explains-read-propagation-while-history-unavailable",
  "AS-44/D4-owner-notice-states-pending-and-no-authority",
  "AS-47/recovery-review-states-lifecycle-only-operations",
  "AS-47/recovery-review-shows-each-grants-facts",
] as const;
const CRASH_SEAMS = /crashAfterRetainingRevocation and restartAfterRevocationCrash/u;
const CLOCK_ROLLBACK = "D1a-clock-rollback-keeps-original-cache-lifetime";

const createTarget = (defect?: LifecycleDefect): TargetAdapter => lifecycleTarget(recordedOwnerReview, defect);

// Retiring a token, restoring acknowledged history, and returning a lifecycle
// result are distinct boundaries. The fixture returns actual protocol replies
// over loopback while each defect changes one target behavior.
// These three wait in real time for a short product lifetime; test/real-lifetime-cases.test.ts and
// test/token-lifecycle-real-time.test.ts run them against a stand-in started with that lifetime.
const WAITS_IN_REAL_TIME = [
  "/first-single-use-read-window-closes-at-expiry",
  "/D1a-positive-cache-expires-by-sixty-seconds",
  "/D1a-positive-cache-never-outlives-token-exp",
  // Reads for 55 s of real time; its own test is test/lifecycle-no-positive-cache-1212.test.ts.
  "/D1a-no-positive-cache-authorizes-after-revocation",
];
// This case decides only whether its record applies: Not applicable on a refused package request, Not run where packages
// are granted. It never passes, so test/d1a-2-package-request-1212.test.ts proves each of its outcomes instead.
const NEVER_PASSES = ["/D1a-package-request-refused-so-no-fan-out"];
// This case decides only through kills on a server that reports the run's declared build, which this fixture has not: its
// own test is "the consumed-grant case decides S10-revocation-16 ..." below.
const BUILD_BOUND = ["/P4-consumed-grant-delete-survives-in-request-kill"];
// Core 1572 (7.15-4): an ending the owner did not ask for. Its verdict is the record's own, and the record is judged only on an
// independently captured owner answer, which this fixture does not serve (its owner review is a function call, not a wire reply).
// So it is Not run on a passing fixture and on a defective one alike, and never a pass or a fail from the AS-46a observation;
// test/security-ending-record-split-1214.test.ts and test/p7-715-4-not-run-reason-1212.test.ts hold the reasons.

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
].filter(
  ({ caseId }) => ![...WAITS_IN_REAL_TIME, ...NEVER_PASSES, ...BUILD_BOUND].some((suffix) => caseId.endsWith(suffix))
)) {
  it(`${scenario.caseId} observes a passing fixture and catches the controlled lifecycle defect`, async () => {
    if ((WRAPPER_PROVEN as readonly string[]).includes(scenario.caseId)) {
      const normal = await runCase(scenario, makeContext(createTarget(), []));
      assert.equal(legacyOutcomeName(normal.outcome), "pass", legacyDetail(normal));
      return;
    }
    if ((READING_PROVEN as readonly string[]).includes(scenario.caseId)) {
      const normal = await runCase(scenario, makeContext(createTarget(), []));
      assert.notEqual(legacyOutcomeName(normal.outcome), "fail", legacyDetail(normal));
      return;
    }
    const proof = LIFECYCLE_PROOFS.find(([suffix]) => scenario.caseId.endsWith(`/${suffix}`));
    assert.ok(proof, "missing targeted defect");
    const run = (target: TargetAdapter) => runCase(scenario, makeContext(target, []));
    const prove = (target: TargetAdapter) =>
      scenario.caseId === "AS-44/P4-revocation-completes-after-durable-request-crash"
        ? withBuild(target, SAME, run)
        : run(target);
    const normal = await prove(createTarget());
    // After a restore this fixture cannot establish currency and fails closed with 503 temporarily_unavailable and
    // Retry-After: the refusal Core requires (Core 1739, 1820, 1823, 1825), so D1a passes like the others.
    assert.equal(legacyOutcomeName(normal.outcome), "pass", legacyDetail(normal));
    assert.ok(normal.observation?.deployment?.failureDomains.length);
    const defective = await prove(createTarget(proof[1]));
    const expiryAnswerOmitted =
      scenario.caseId.endsWith("/first-single-use-token-has-bounded-expiry") && proof[1] === "omit-single-use-expiry";
    assert.equal(
      legacyOutcomeName(defective.outcome),
      expiryAnswerOmitted ? "not-verified" : "fail",
      legacyDetail(defective)
    );
    assert.doesNotMatch(legacyDetail(defective), CASE_THREW);
  });
}

// The loop above proves each case against its first listed defect; a case with more than one also fails each later one.
for (const scenario of TOKEN_LIFECYCLE_CASES) {
  for (const [, defect] of LIFECYCLE_PROOFS.filter(([suffix]) => scenario.caseId.endsWith(`/${suffix}`)).slice(1)) {
    it(`${scenario.caseId} fails the ${defect} behavior`, async () => {
      const result = await runCase(scenario, makeContext(createTarget(defect), []));
      assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
      assert.doesNotMatch(legacyDetail(result), CASE_THREW);
    });
  }
}

// The owner's ending with deletion after an advance election (Core 1576, 1612, 2785, 2789). The loop above proves the first
// listed defect (reads keep being served). Each of the others is its own observation.
const OWNER_ENDING_CASE = "/owner-ending-with-deletion-applies-advance-election-on-an-ordinary-grant";
const ownerEnding = () => {
  const scenario = LIFECYCLE_ELECTION_CASES.find(({ caseId }) => caseId.endsWith(OWNER_ENDING_CASE));
  assert.ok(scenario);
  return scenario;
};

it("the owner's ending fails a product whose introspection still reports the ended grant active", async () => {
  const result = await runCase(ownerEnding(), makeContext(createTarget("owner-ending-keeps-introspection"), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /2785.*inactive at once/su);
});

it("the owner's ending fails a product that echoes the election and keeps serving the ended grant's reads", async () => {
  const result = await runCase(ownerEnding(), makeContext(createTarget("owner-ending-keeps-reads"), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /Revocation ends future reads/u);
});

it("the owner's ending with a new instruction identity, every effect held, is Inconclusive naming the text gap, not a failure", async () => {
  const result = await runCase(ownerEnding(), makeContext(createTarget("owner-ending-drops-advance-election"), []));
  assert.equal(result.outcome, "inconclusive", legacyDetail(result));
  assert.match(legacyDetail(result), /Core text to settle/u);
  assert.match(legacyDetail(result), /immediate erasure request for the same grant/u);
});

// What the case counts as a refusal after the ending, and what it leaves open (Core 2785: HTTP 401, Bearer error `invalid_token`).
for (const [defect, reasonPattern] of [
  ["owner-ending-read-answers-500", /read after the ending answered status 500 without a decoded decision/u],
  ["owner-ending-read-answers-404", /read after the ending answered status 404, not the refusal Core 2785 gives/u],
  ["owner-ending-introspection-answers-without-active", /introspection did not answer `active: false` explicitly/u],
  ["owner-ending-recorded-five-seconds-early", /outside the ending request's window.*CLOCK_SLACK_MS/su],
] as const) {
  it(`the owner's ending is Inconclusive, not a pass, for a product with ${defect}`, async () => {
    const result = await runCase(ownerEnding(), makeContext(createTarget(defect), []));
    assert.equal(result.outcome, "inconclusive", legacyDetail(result));
    assert.match(legacyDetail(result), reasonPattern);
    assert.match(legacyDetail(result), /the record of the deletion .*not the deletion itself/u);
  });
}

const D4_VARIANT_WORDS = "restored a backup taken before the grant ended; newest part of the history lost";

it("the D4 history-loss record names its variant in plain words and is labelled an isolated control", async () => {
  const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/D4-history-loss-pends-owner-action-and-fails-closed")
  );
  assert.ok(scenario);
  assert.equal(HISTORY_LOSS_VARIANT.backup, D4_VARIANT_WORDS);
  const normal = await runCase(scenario, makeContext(createTarget(), []));
  assert.equal(legacyOutcomeName(normal.outcome), "pass", legacyDetail(normal));
  assert.match(
    normal.observation?.provenanceNote ?? "",
    /^Isolated control: restored a backup taken before the grant ended; newest part of the history lost\./u
  );
  const defective = await runCase(scenario, makeContext(createTarget("forget-pending-delete"), []));
  assert.equal(legacyOutcomeName(defective.outcome), "fail");
  assert.match(legacyDetail(defective), new RegExp(`^Isolated control: ${D4_VARIANT_WORDS}\\.`, "u"));
});

it("labelling a history-loss verdict reaches each per-record verdict and leaves an undecided one alone", () => {
  const labelled = labelHistoryLossVerdict(
    {
      outcome: "pass",
      byRecord: {
        "7-1739-3": { outcome: "pass" },
        "7.23-5": { outcome: "fail", detail: "revived" },
        "7.23-11": { outcome: "not-run", reason: { code: "fixture:x", text: "x" } },
      },
    } as never,
    HISTORY_LOSS_VARIANT.backup
  ) as unknown as {
    observation: { provenanceNote: string };
    byRecord: Record<string, { observation?: { provenanceNote: string }; detail?: string; outcome: string }>;
  };
  assert.match(labelled.observation.provenanceNote, /^Isolated control: restored a backup/u);
  assert.match(
    labelled.byRecord["7-1739-3"]?.observation?.provenanceNote ?? "",
    /^Isolated control: restored a backup/u
  );
  assert.match(labelled.byRecord["7.23-5"]?.detail ?? "", /^Isolated control: restored a backup.* revived$/u);
  assert.equal(labelled.byRecord["7.23-11"]?.outcome, "not-run");
  assert.equal("detail" in (labelled.byRecord["7.23-11"] ?? {}), false);
});

it("P1 does not treat a temporarily unavailable disposition read as a failed disposition", async () => {
  const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/P1-withdrawal-records-each-owner-disposition")
  );
  assert.ok(scenario);
  for (const [missingRead, status] of [
    [1, 503],
    [2, 429],
  ] as const) {
    let withdrawalAcknowledged = false;
    let reads = 0;
    const target = lifecycleTarget((fixture) => ({
      async ownerEnd(...args) {
        const ended = await fixture.ownerEnd(...args);
        withdrawalAcknowledged = ended.acknowledged;
        return ended;
      },
    }));
    // biome-ignore lint/performance/noAwaitInLoops: Each run owns the wire reply override.
    const result = await runWithWireEdit(scenario, target, ({ method }) => {
      if (!withdrawalAcknowledged || method !== "POST" || reads >= 2) {
        return Promise.resolve(null);
      }
      reads += 1;
      return Promise.resolve(
        reads === missingRead
          ? json(
              status,
              { error: status === 429 ? "rate_limit_exceeded" : "temporarily_unavailable" },
              { "Retry-After": "60" }
            )
          : null
      );
    });
    assert.equal(reads, 2);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  }
});

it("P7 accepts the product's own explanation and still fails a missing explanation", async () => {
  const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/P7-security-revocation-offers-later-disposition")
  );
  assert.ok(scenario);
  for (const [display, expected] of [
    ["We stopped access because the app was compromised.", "pass"],
    ["  ", "fail"],
  ] as const) {
    let reviewed = false;
    const target = lifecycleTarget((fixture) => {
      const { ownerReview } = fixture;
      assert.ok(ownerReview);
      return {
        async ownerReview(...args) {
          const review = await ownerReview(...args);
          reviewed = review.grants.length > 0;
          return { ...review, grants: review.grants.map((row) => ({ ...row, reason: display })) };
        },
      };
    });
    // biome-ignore lint/performance/noAwaitInLoops: Each run uses its own owner display.
    const result = await runCase(scenario, makeContext(target, []));
    assert.equal(reviewed, true);
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
  }
});

it("D5 permits omission of the deletion date, but a displayed date still needs the receipt boundary", async () => {
  const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/D5-deletion-date-only-after-authenticated-receipt")
  );
  assert.ok(scenario);
  for (const [omitDate, expected] of [
    [true, "pass"],
    [false, "fail"],
  ] as const) {
    let edited = false;
    const target = lifecycleTarget((fixture) => {
      const { ownerReview } = fixture;
      assert.ok(ownerReview);
      return {
        async ownerReview(...args) {
          const review = await ownerReview(...args);
          return {
            ...review,
            grants: review.grants.map((row) => {
              if (row.stage !== "completed" || typeof row.receipt !== "number") return row;
              edited = true;
              const { deletionDate: _deadline, ...withoutDate } = row;
              return omitDate ? withoutDate : { ...withoutDate, deletionDate: row.receipt };
            }),
          };
        },
      };
    });
    // biome-ignore lint/performance/noAwaitInLoops: Each run uses an independent owner display.
    const result = await runCase(scenario, makeContext(target, []));
    assert.equal(edited, true);
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
  }
});

it("P4 without a receipt date does not pass on an owner view that decoded nothing for the grant", async () => {
  const scenario = LIFECYCLE_REVOCATION_CASES.find(({ caseId }) =>
    caseId.endsWith("/P4-family-delete-without-owner-receipt-date")
  );
  assert.ok(scenario);
  const base = createTarget();
  const { lifecycleDeployment } = base;
  assert.ok(lifecycleDeployment);
  const target = {
    ...base,
    lifecycleDeployment: {
      ...lifecycleDeployment,
      async open(...args: Parameters<typeof lifecycleDeployment.open>) {
        const fixture = await lifecycleDeployment.open(...args);
        assert.ok(fixture?.ownerReview);
        const { ownerReview } = fixture;
        return {
          ...fixture,
          // A row with no stage, receipt or deadline: undefined would otherwise equal undefined.
          ownerReview: async (...review: Parameters<typeof ownerReview>) => ({
            grants: (await ownerReview(...review)).grants.map(({ grantId }) => ({ grantId, choices: [] })),
          }),
        };
      },
    },
  } as TargetAdapter;
  const result = await runCase(scenario, makeContext(target, []));
  assert.notEqual(result.outcome, "pass", legacyDetail(result));
});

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

const EQUAL_BUILD_NOTE = /equal to the run's declared build/u;

it("the crash-and-retry case decides P4-7, S10-revocation-16 and S10-revocation-17 by exchange", async () => {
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
  const notRunOn = (found: Record<string, unknown>, pattern: RegExp) => {
    for (const id of ["S10-revocation-16", "S10-revocation-17"]) {
      const result = found[id] as { outcome?: string } | undefined;
      assert.ok(result?.outcome === "not-verified", `${id}: ${JSON.stringify(result)}`);
      assert.match(JSON.stringify(result), pattern, `${id}: ${JSON.stringify(result)}`);
    }
  };
  // The stand-in declares no build for the run, so its replies describe a fixture. P4-7, S10-revocation-16 and -17
  // rest on the in-request kills, which pass only when the answering server reports the declared build: not run.
  const clean = await outcomes(createTarget());
  assert.equal(clean["P4-7"]?.outcome, "not-verified", JSON.stringify(clean["P4-7"]));
  assert.match(JSON.stringify(clean["P4-7"]), /declares no build/u);
  notRunOn(clean, /declares no build/u);
  // Equal: the answering server reports the declared commit, clean, measured by itself. Both records pass.
  const equal = await withBuild(createTarget(), SAME, outcomes);
  for (const id of ["P4-7", "S10-revocation-16"]) {
    assert.equal(legacyOutcomeName(equal[id]?.outcome), "pass", `${id}: ${JSON.stringify(equal[id])}`);
  }
  // The bound records state the build comparison, not the case's note that its replies may describe a fixture, and
  // carry the isolated-control label of the kills they rest on.
  assert.match(JSON.stringify(equal["S10-revocation-16"]), EQUAL_BUILD_NOTE, JSON.stringify(equal["S10-revocation-16"]));
  // The order between two kills is not observed, so S10-revocation-17 waits for the implementer's statement.
  assert.match(JSON.stringify(equal["S10-revocation-17"]), /"outcome":"not-verified","missingInput":"The AS's account that it records a conveyed disposition before/u);
  for (const id of ["P4-7", "S10-revocation-16"]) {
    assert.match(
      JSON.stringify(equal[id]),
      /Isolated control: a throwaway server killed/u,
      `${id}: ${JSON.stringify(equal[id])}`
    );
  }
  // Different: another commit, or the same commit with changed tracked files. Not run, naming both builds.
  notRunOn(
    await withBuild(createTarget(), reports({ ...DECLARED, commit: "f".repeat(40), source: "git" }), outcomes),
    /ffffffff.*declares 0123456789/u
  );
  notRunOn(
    await withBuild(createTarget(), reports({ ...DECLARED, dirty: true, source: "embedded" }), outcomes),
    /\(dirty\)/u
  );
  // The owner review the receipt is read from, with no recorded product reply behind it: no record passes on it, even on
  // the declared build.
  const unrecorded = await withBuild(lifecycleTarget(undefined), SAME, outcomes);
  for (const id of ["P4-7", "S10-revocation-16", "S10-revocation-17"]) {
    assert.notEqual(legacyOutcomeName(unrecorded[id]?.outcome), "pass", `${id}: ${JSON.stringify(unrecorded[id])}`);
  }
  // Absent: the answering server reports no build, or the target names no health route.
  notRunOn(await withBuild(createTarget(), reports(undefined), outcomes), /reported no build/u);
  const target = createTarget();
  notRunOn(
    await outcomes({ ...target, lifecycleDeployment: { ...target.lifecycleDeployment!, declaredBuild: DECLARED } }),
    /no health route/u
  );
  // Launcher-declared: the same commit, but set by whoever started the server rather than measured from its build. It is
  // recorded as such and does not bind a pass.
  notRunOn(
    await withBuild(createTarget(), reports({ ...DECLARED, source: "launcher" }), outcomes),
    /declared by its launcher/u
  );
  // A retry that carries another disposition and report replaces what was retained: only S10-revocation-16 fails.
  const replaced = await withBuild(createTarget("retry-replaces-retained-request"), SAME, outcomes);
  assert.equal(
    legacyOutcomeName(replaced["S10-revocation-16"]?.outcome),
    "fail",
    JSON.stringify(replaced["S10-revocation-16"])
  );
  assert.notEqual(
    legacyOutcomeName(replaced["S10-revocation-17"]?.outcome),
    "fail",
    JSON.stringify(replaced["S10-revocation-17"])
  );
  // A family ended before its disposition is recorded: only S10-revocation-17 fails.
  const early = await withBuild(createTarget("revoke-family-before-recording-disposition"), SAME, outcomes);
  assert.equal(
    legacyOutcomeName(early["S10-revocation-17"]?.outcome),
    "fail",
    JSON.stringify(early["S10-revocation-17"])
  );
  assert.notEqual(
    legacyOutcomeName(early["S10-revocation-16"]?.outcome),
    "fail",
    JSON.stringify(early["S10-revocation-16"])
  );
  // Without a declared build a wrong answer still fails: the build binding only withholds a pass.
  const earlyInProcess = await outcomes(createTarget("revoke-family-before-recording-disposition"));
  assert.equal(legacyOutcomeName(earlyInProcess["S10-revocation-17"]?.outcome), "fail");
  const discarded = await outcomes(createTarget("discard-retained-request-on-restart"));
  assert.equal(legacyOutcomeName(discarded["P4-7"]?.outcome), "fail", JSON.stringify(discarded["P4-7"]));
  // Without the crash seams the case names them for every record, as the target's to supply.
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

it("the consumed-grant case decides S10-revocation-16 by in-request kills on a server reporting the declared build", async () => {
  const caseId = "AS-44/P4-consumed-grant-delete-survives-in-request-kill";
  const scenario = LIFECYCLE_REVOCATION_CASES.find((item) => item.caseId === caseId);
  assert.ok(scenario);
  const run = (adapter: TargetAdapter) => runCase(scenario, makeContext(adapter, []));
  // No declared build: the kills describe a fixture, so the case is not run.
  const clean = await run(createTarget());
  assert.equal(legacyOutcomeName(clean.outcome), "not-verified", legacyDetail(clean));
  assert.match(JSON.stringify(clean), /declares no build/u);
  const equal = await withBuild(createTarget(), SAME, run);
  assert.equal(legacyOutcomeName(equal.outcome), "pass", legacyDetail(equal));
  assert.match(JSON.stringify(equal), /Isolated control: a throwaway server killed/u);
  // S10-revocation-16 rolls up this case with the crash-and-retry case: both decide it, so both pass it.
  const crash = LIFECYCLE_REVOCATION_CASES.find((item) =>
    item.caseId.endsWith("/P4-revocation-completes-after-durable-request-crash")
  );
  assert.ok(crash);
  const crashed = await withBuild(createTarget(), SAME, (adapter) => runCase(crash, makeContext(adapter, [])));
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const retention = legacyAssertionResults(plan, [crashed, equal])
    .map(legacyOutcome)
    .filter((item) => item.caseId.endsWith("@S10-revocation-16"));
  assert.equal(retention.length, 2);
  for (const item of retention) {
    assert.equal(legacyOutcomeName(item.outcome), "pass", JSON.stringify(item));
  }
  // The consumed grant ends before its delete is recorded: a kill finds it ended with no disposition, so the case fails.
  const early = await withBuild(createTarget("revoke-family-before-recording-disposition"), SAME, run);
  assert.equal(legacyOutcomeName(early.outcome), "fail", legacyDetail(early));
  // A product that ends the consumed grant but ignores the confidential client's delete fails too.
  const ignored = await withBuild(createTarget("confidential-superseded-ignores-delete"), SAME, run);
  assert.equal(legacyOutcomeName(ignored.outcome), "fail", legacyDetail(ignored));
});

it("the consumed-grant sweep is decided by a kill at the acknowledgement when the product answers before every timed kill", async () => {
  const scenario = LIFECYCLE_REVOCATION_CASES.find((item) => item.caseId === "AS-44/P4-consumed-grant-delete-survives-in-request-kill");
  assert.ok(scenario);
  const answersFirst = (defect: Parameters<typeof createTarget>[0], armed: (string | number)[]): TargetAdapter => {
    const target = createTarget(defect);
    const deployment = target.lifecycleDeployment;
    assert.ok(deployment);
    return {
      ...target,
      lifecycleDeployment: {
        ...deployment,
        async open(time, lifetimes) {
          const fixture = await deployment.open(time, lifetimes);
          const cut = fixture?.crashDuringRevocation;
          return fixture && cut
            ? {
                ...fixture,
                crashDuringRevocation: async (afterMs) => void armed.push(afterMs),
                crashAfterRetainingRevocation: async () => {
                  armed.push("acknowledged");
                  await cut(5);
                },
              }
            : fixture;
        },
      },
    };
  };
  const armed: (string | number)[] = [];
  const kept = await withBuild(answersFirst(undefined, armed), SAME, (adapter) => runCase(scenario, makeContext(adapter, [])));
  assert.equal(legacyOutcomeName(kept.outcome), "pass", legacyDetail(kept));
  assert.deepEqual(armed, [0, 2, 5, 10, 20, 40, 80, 160, "acknowledged"]);
  const ignored = await withBuild(answersFirst("confidential-superseded-ignores-delete", []), SAME, (adapter) => runCase(scenario, makeContext(adapter, [])));
  assert.equal(legacyOutcomeName(ignored.outcome), "fail", legacyDetail(ignored));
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

it("partial-multi-grant recovery accepts an action undone as a whole, and fails one that kept a grant's ending", async () => {
  const scenario = LIFECYCLE_RECORDED_EVENT_CASES.find(({ caseId }) => caseId.includes("partial-multi-grant"));
  assert.ok(scenario);
  const undone = await runCase(scenario, makeContext(createTarget("undo-interrupted-action"), []));
  assert.equal(legacyOutcomeName(undone.outcome), "pass", legacyDetail(undone));
  const kept = await runCase(scenario, makeContext(createTarget("undo-interrupted-action-but-keep-first"), []));
  assert.equal(legacyOutcomeName(kept.outcome), "fail", legacyDetail(kept));
  assert.ok(legacyDetail(kept).includes("undone as a whole"), legacyDetail(kept));
});

it("accepts the grant deadline as the first-token deadline and fresh consent for a linked control on upgrade", async () => {
  for (const [suffix, variant] of [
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
  defect: LifecycleDefect | undefined,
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

it("pairwise continuity reports a changed identifier for the same owner and client after the restore", async () => {
  let calls = 0;
  const pairwise = withControl("reassign-pairwise-after-restore", (fixture) => ({
    issue: async (options) => {
      calls += 1;
      const grant = await fixture.issue(options);
      // The second call is the same pair read again after the restore.
      return grant && calls === 2
        ? { ...grant, issuedGrant: { ...(grant.issuedGrant as object), subject: { id: "changed-after-restore" } } }
        : grant;
    },
  }));
  const pairwiseResult = await runCase(recorded("D1-pairwise-identifier-survives-restore"), makeContext(pairwise, []));
  assert.equal(legacyOutcomeName(pairwiseResult.outcome), "fail", legacyDetail(pairwiseResult));
});

it("pairwise continuity is not verified when the pair gets no grant after the restore", async () => {
  // The pair is read again after the restore; with no grant for it, its identifier was never observed.
  let calls = 0;
  const pairwise = withControl("reassign-pairwise-after-restore", (fixture) => ({
    issue: (options) => {
      calls += 1;
      return calls === 2 ? Promise.resolve(null) : fixture.issue(options);
    },
  }));
  const result = await runCase(recorded("D1-pairwise-identifier-survives-restore"), makeContext(pairwise, []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("pairwise continuity passes when the same pair keeps its identifier after the restore", async () => {
  const result = await runCase(
    recorded("D1-pairwise-identifier-survives-restore"),
    makeContext(createTarget(undefined), [])
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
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

// 1676476769 (a sealed correction): a refusal shows the server fails closed, not that identifiers stay unique once issuance
// resumes, so a fail-closed 503 alone no longer passes; the recovery tests below measure the new grant and its handle.
it("identifier allocation is not verified on a recorded fail-closed 503 alone, beside either history read", async () => {
  const history = (current: boolean) => ({
    readRestoreHistory: async () => ({
      status: 200,
      body: current ? { current: true } : { current: false, reason: "database-behind-anchor" },
    }),
  });
  const refused = (fixture: LifecycleFixture) => ({
    issue: async (options: Parameters<LifecycleFixture["issue"]>[0]) => {
      // Only the issuance after the restore (the third) is refused.
      calls += 1;
      return calls === 3 ? null : fixture.issue(options);
    },
    issueAttempt: async () => ({ status: 503, body: { error: "temporarily_unavailable" } }),
  });
  let calls = 0;
  const closed = withControl(undefined, (fixture) => ({ ...refused(fixture), ...history(false) }));
  const decided = await runCase(recorded("D1-ids-are-not-reused-after-restore"), makeContext(closed, []));
  assert.equal(legacyOutcomeName(decided.outcome), "not-verified", legacyDetail(decided));
  assert.match(legacyDetail(decided), NO_ALLOCATION);
  calls = 0;
  const outage = withControl(undefined, (fixture) => ({ ...refused(fixture), ...history(true) }));
  const undecided = await runCase(recorded("D1-ids-are-not-reused-after-restore"), makeContext(outage, []));
  assert.notEqual(legacyOutcomeName(undecided.outcome), "pass", legacyDetail(undecided));
});

/**
 * A server that fails closed after the restore and takes the owner's declared recovery: the first issuance after the
 * restore is refused, the history read says not current until the recovery, and the issuance after it is the fixture's.
 */
function recoverable(options: {
  readonly recovers: boolean;
  readonly after?: (grant: LifecycleGrantFixture) => LifecycleGrantFixture;
}) {
  let refusing = false;
  let recovered = false;
  const request = (method: string, path: string) => ({
    method,
    url: `https://fixture.invalid${path}`,
    headerNames: [] as string[],
  });
  return (fixture: LifecycleFixture): Partial<LifecycleFixture> => ({
    issue: async (opts) => {
      if (refusing && !recovered) return null;
      const grant = await fixture.issue(opts);
      return grant && recovered && options.after ? options.after(grant) : grant;
    },
    restoreMain: async (snapshot) => {
      await fixture.restoreMain?.(snapshot);
      refusing = true;
    },
    issueAttempt: async () => ({
      status: 503,
      body: { error: "temporarily_unavailable" },
      request: request("POST", "/pdpp/v1/authorize"),
    }),
    readRestoreHistory: async () => ({
      status: 200,
      body: refusing && !recovered ? { current: false, reason: "database-behind-anchor" } : { current: true },
      request: request("GET", "/pdpp/v1/owner/lifecycle/history"),
    }),
    reestablishHistory: async () => {
      recovered = options.recovers;
      return {
        status: 200,
        body: { current: options.recovers },
        request: request("POST", "/pdpp/v1/owner/lifecycle/reestablish"),
      };
    },
  });
}

it("identifier allocation is measured after the owner's recovery when the kit cannot observe the refused issuance", async () => {
  const withoutAttempt = (fixture: LifecycleFixture): Partial<LifecycleFixture> => {
    const { issueAttempt: _unused, ...rest } = { ...recoverable({ recovers: true })(fixture) };
    return rest;
  };
  const result = await runCase(recorded("D1-ids-are-not-reused-after-restore"), makeContext(withControl(undefined, withoutAttempt), []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("after the owner's recovery makes history current, a new grant keeps the pair's handle and no earlier identifier", async () => {
  const pairwise = recorded("D1-pairwise-identifier-survives-restore");
  const same = await runCase(pairwise, makeContext(withControl(undefined, recoverable({ recovers: true })), []));
  assert.equal(legacyOutcomeName(same.outcome), "pass", legacyDetail(same));
  // The report redacts the product's paths, so the rows are told apart by method and status, in the order they were made:
  // the refused request, the history read (not current), the recovery request, the history read (current), the new grant.
  const steps = ("evidence" in same ? (same.evidence ?? []) : [])
    .filter((row) => !row.appended)
    .map((row) => `${row.request.method} ${row.response.status}`);
  assert.deepEqual(
    steps.slice(steps.indexOf("POST 503"), steps.indexOf("POST 503") + 4),
    ["POST 503", "GET 200", "POST 200", "GET 200"],
    steps.join(", ")
  );
  assert.equal(steps.at(-1), "POST 200", "the new grant's token exchange follows the recovery");
  const changed = withControl(
    undefined,
    recoverable({
      recovers: true,
      after: (grant) => ({
        ...grant,
        issuedGrant: { ...(grant.issuedGrant as object), subject: { id: "other-handle" } },
      }),
    })
  );
  const different = await runCase(pairwise, makeContext(changed, []));
  assert.equal(legacyOutcomeName(different.outcome), "fail", legacyDetail(different));
  const ids = await runCase(
    recorded("D1-ids-are-not-reused-after-restore"),
    makeContext(withControl(undefined, recoverable({ recovers: true })), [])
  );
  assert.equal(legacyOutcomeName(ids.outcome), "pass", legacyDetail(ids));
});

it("a recovery that leaves the history not current is not verified and keeps its exchanges", async () => {
  for (const suffix of ["D1-pairwise-identifier-survives-restore", "D1-ids-are-not-reused-after-restore"]) {
    const result = await runCase(
      recorded(suffix),
      makeContext(withControl(undefined, recoverable({ recovers: false })), [])
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${suffix}: ${legacyDetail(result)}`);
    const rows = "evidence" in result ? (result.evidence ?? []) : [];
    assert.deepEqual(
      rows
        .filter((row) => !row.appended)
        .slice(0, 4)
        .map((row) => `${row.request.method} ${row.response.status}`),
      ["POST 503", "GET 200", "POST 200", "GET 200"],
      suffix
    );
  }
});

it("a server with no introspection cache passes the clock-rollback case on a refused revoked read, and fails when the read is served", async () => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) => caseId.endsWith(CLOCK_ROLLBACK));
  assert.ok(scenario);
  const noCache = (serveAfterRewind: boolean) =>
    withControl(undefined, ({ introspectionProbe, rsClock, read }) => {
      assert.ok(introspectionProbe && rsClock && read);
      let rewound = false;
      // The stand-in's elapsed clock only moves when a case advances it; a deployed server's runs on between any two
      // samples. Each sample here is one real millisecond later than the last, as the witness expects.
      let sampled = 0;
      const { cached: _cached, holdNextPositive: _held, ...direct } = introspectionProbe;
      return {
        rsClock: {
          ...rsClock,
          async rewindWallBy(milliseconds: number) {
            await rsClock.rewindWallBy(milliseconds);
            rewound = true;
          },
          async sample() {
            const reading = await rsClock.sample();
            sampled += 1;
            return reading && { ...reading, elapsedMs: reading.elapsedMs + sampled };
          },
        },
        introspectionProbe: {
          ...direct,
          // The stand-in's own probe read warms and serves from a positive cache. A server with none establishes status
          // on each read, which is the fixture's plain `read`.
          read: async (token: string) => {
            const status = rewound && serveAfterRewind ? 200 : await read(token);
            return { status, authorized: status === 200 };
          },
        },
      };
    });
  const clean = await runCase(scenario, makeContext(noCache(false), []));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
  const served = await runCase(scenario, makeContext(noCache(true), []));
  assert.equal(legacyOutcomeName(served.outcome), "fail", legacyDetail(served));
});

const killAt = (afterMs: number, answered: boolean, state: InRequestSample["state"]): InRequestSample => ({
  afterMs,
  answered,
  state,
  detail: state,
});

it("S10-revocation-16 and -17 on the in-request kills: kills on both sides decide retention and leave the order to a statement, a split fails", () => {
  const straddled = [killAt(0, false, "untouched"), killAt(5, false, "complete"), killAt(160, true, "complete")];
  // A sweep samples: what it saw of the order is kept, and the order between two kills is the implementer's statement.
  const sampled = judgeInRequestOrdering(straddled);
  assert.ok(sampled.outcome === "not-run" && "observedPass" in sampled && sampled.observedPass, JSON.stringify(sampled));
  assert.equal(sampled.reason.code, "input:statement-list");
  assert.match(sampled.reason.text, /untouched up to 0 ms and complete from 5 ms/u);
  assert.equal(judgeInRequestRetention(straddled).outcome, "pass");
  // Every kill before the request took effect, or every answer already sent: no kill landed inside, nothing decided.
  const early = [killAt(0, false, "untouched"), killAt(5, false, "untouched")];
  assert.equal(judgeInRequestOrdering(early).outcome, "not-run");
  assert.equal(judgeInRequestRetention(early).outcome, "not-run");
  const late = [killAt(0, false, "untouched"), killAt(5, true, "complete")];
  for (const verdict of [judgeInRequestOrdering(late), judgeInRequestRetention(late)]) {
    assert.ok(verdict.outcome === "not-run" && "observedPass" in verdict && verdict.observedPass, JSON.stringify(verdict));
    assert.equal(verdict.reason.code, "input:statement-list");
  }
  // A kill at the acknowledgement is past the commit: it is no more inside the request than an answered one.
  const acknowledged = [killAt(0, false, "untouched"), { ...killAt(9, false, "complete"), atAcknowledgement: true as const }];
  for (const verdict of [judgeInRequestOrdering(acknowledged), judgeInRequestRetention(acknowledged)]) {
    assert.ok(verdict.outcome === "not-run" && "observedPass" in verdict && verdict.observedPass, JSON.stringify(verdict));
  }
  // The remainder never hides a verdict that observed no pass, whichever side it stands on.
  const remainder = judgeInRequestRetention(late);
  assert.equal(both(remainder, notRun(reason.fixture("other-stage", "Another stage"))).outcome, "not-run");
  assert.ok(!("observedPass" in both(remainder, notRun(reason.fixture("other-stage", "Another stage")))));
  assert.ok("observedPass" in both(pass(), remainder) && "observedPass" in both(remainder, pass()));
  assert.equal(both(remainder, fail("A defect.")).outcome, "fail");
  // The family ended without its disposition: the order Core 2783 forbids, whatever else was seen.
  const split = [...straddled, killAt(2, false, "ended-without-disposition")];
  assert.equal(judgeInRequestOrdering(split).outcome, "fail");
  // Ended with a disposition but not the request's reported_at or instruction: what was retained was not the request.
  const other = [...straddled, killAt(10, false, "ended-with-other-values")];
  assert.equal(judgeInRequestRetention(other).outcome, "fail");
  // The ending is seen but not whether a disposition was recorded before it, so the order is not decided.
  assert.equal(judgeInRequestOrdering(other).outcome, "inconclusive");
  // A kill that found the family complete before a later one found it untouched: the kills do not order the writes.
  // None found a split, so the order is the implementer's statement, never a pass; a split among them still fails.
  const unordered = [killAt(6, false, "complete"), killAt(7, false, "untouched")];
  const undecidedOrder = judgeInRequestOrdering(unordered);
  assert.ok(
    undecidedOrder.outcome === "not-run" && "observedPass" in undecidedOrder && undecidedOrder.observedPass,
    JSON.stringify(undecidedOrder)
  );
  assert.equal(undecidedOrder.reason.code, "input:statement-list");
  assert.equal(
    judgeInRequestOrdering([...unordered, killAt(8, false, "ended-without-disposition")]).outcome,
    "fail"
  );
});

it("the consumed-grant sweep adds kills between the last untouched kill and the first answered one", () => {
  // As measured on the product (run 20261212T065825-1896151-9a9ce485 on pco2): 0, 2, 5 ms untouched; 10 ms and later answered complete.
  const coarse = [
    killAt(0, false, "untouched"),
    killAt(2, false, "untouched"),
    killAt(5, false, "untouched"),
    killAt(10, true, "complete"),
    killAt(20, true, "complete"),
  ];
  assert.deepEqual(refineKillPoints(coarse, 8), [6, 7, 8, 9]);
  assert.deepEqual(refineKillPoints(coarse, 2), [6, 7]);
  // An unanswered kill already found the delete, or no kill on one side: nothing to add.
  assert.deepEqual(refineKillPoints([...coarse, killAt(7, false, "complete")], 8), []);
  assert.deepEqual(refineKillPoints(coarse.slice(0, 3), 8), []);
});

it("the kill sweeps take the boundary again, both bounds included, until an unanswered kill found the delete", () => {
  const coarse = [
    killAt(0, false, "untouched"),
    killAt(5, false, "untouched"),
    killAt(10, true, "complete"),
    killAt(20, true, "complete"),
  ];
  // Round 0 is the interior; later rounds repeat the boundary, the bounds themselves too.
  assert.deepEqual(nextKillPoints(coarse, 0, 8), [6, 7, 8, 9]);
  assert.deepEqual(nextKillPoints(coarse, 1, 8), [5, 6, 7, 8, 9, 10]);
  assert.deepEqual(nextKillPoints(coarse, 2, 3), [5, 6, 7]);
  // No gap between the bounds: round 0 has no interior, so it takes the bounds.
  const adjacent = [killAt(0, false, "untouched"), killAt(5, false, "untouched"), killAt(6, true, "complete")];
  assert.deepEqual(nextKillPoints(adjacent, 0, 8), [5, 6]);
  // The rounds are bounded, and end once an unanswered kill found the delete or a side of the boundary is missing.
  assert.deepEqual(nextKillPoints(coarse, 4, 8), []);
  assert.deepEqual(nextKillPoints([...coarse, killAt(7, false, "complete")], 1, 8), []);
  assert.deepEqual(nextKillPoints(coarse.slice(0, 2), 1, 8), []);
});

it("after the coarse kills one kill at the acknowledgement replaces the later rounds, where the deployment can place it", () => {
  const coarse = [killAt(0, false, "untouched"), killAt(5, false, "untouched"), killAt(10, true, "complete")];
  const placed = { crashAfterRetainingRevocation: async () => undefined };
  assert.deepEqual(pointsAfterCoarse(placed, coarse, [0, 5, 10], 0), [6, 7, 8, 9]);
  assert.deepEqual(pointsAfterCoarse(placed, coarse, [0, 5, 10, 6, 7, 8, 9], 1), ["acknowledged"]);
  // Nothing between the bounds, or no untouched kill at all: the acknowledgement is next.
  assert.deepEqual(pointsAfterCoarse(placed, [killAt(5, false, "untouched"), killAt(6, true, "complete")], [5, 6], 0), ["acknowledged"]);
  // It is placed once, and not after an unanswered kill found the delete.
  assert.deepEqual(pointsAfterCoarse(placed, coarse, [0, 5, 10, "acknowledged"], 2), []);
  assert.deepEqual(pointsAfterCoarse(placed, [...coarse, killAt(7, false, "complete")], [0, 5, 10, 7], 1), []);
  // Without that control the boundary is tried again.
  assert.deepEqual(pointsAfterCoarse({}, coarse, [0, 5, 10], 1), nextKillPoints(coarse, 1, 8));
});

it("a kill point waits a bounded time for the state its grant starts from, and never takes another state for it", async () => {
  const grant = { grantId: "g1" } as Parameters<typeof reachesStagedState>[1];
  const reading = (...states: (string | undefined)[]) => {
    let read = 0;
    return async () => {
      const state = states[Math.min(read++, states.length - 1)];
      return { status: state === undefined ? 503 : 200, json: { grants: [{ grant_id: "g1", read_state: state, held_data: "permitted", assessed_at: "2026-12-21T00:00:00Z" }] } } as never;
    };
  };
  const pause = async () => undefined;
  assert.equal(await reachesStagedState(reading(undefined, "active", "window_closed"), grant, "window_closed", pause), true);
  assert.equal(await reachesStagedState(reading("active"), grant, "window_closed", pause), false);
});

it("a one-time grant that ends with its read window is closed only when it reads expired at its own end", () => {
  const at = (ms: number) => new Date(ms).toISOString();
  const T = Date.parse("2026-01-01T00:00:00Z");
  const answer = (read_state: string, ended?: number) => ({ assessed_at: at(T + 5000), held_data: "permitted", read_state, ...(ended !== undefined && { ended_at: at(ended) }) });
  const together = { expiresAt: T + 1027, tokenExpiresAt: T };
  const longer = { expiresAt: T + 86_400_000, tokenExpiresAt: T };
  assert.equal(windowClosed(answer("expired", T + 1027), together, "permitted"), true);
  assert.equal(windowClosed(answer("window_closed"), together, "permitted"), false);
  assert.equal(windowClosed(answer("expired", T - 60_000), together, "permitted"), false, "an ending at another time is another ending");
  assert.equal(windowClosed(answer("window_closed"), longer, "permitted"), true);
  assert.equal(windowClosed(answer("expired", T + 400), longer, "permitted"), false);
});

it("S10-revocation-16 on a split kill: retries with other values decide whether the disposition was retained", () => {
  const straddled = [killAt(0, false, "untouched"), killAt(5, false, "complete")];
  const split = (retry: "retained" | "lost" | "undecided") => [
    ...straddled,
    { ...killAt(2, false, "ended-without-disposition"), retry },
  ];
  // The retry ended the grant with the request's own delete and receipt time: retained before the ending. -17 still fails.
  assert.equal(judgeInRequestRetention(split("retained")).outcome, "pass");
  assert.equal(judgeInRequestOrdering(split("retained")).outcome, "fail");
  // With no other kill after an effect, that recovery still decides the record; the implementer is not asked for it.
  const alone = [killAt(0, false, "untouched"), { ...killAt(2, false, "ended-without-disposition"), retry: "retained" as const }, killAt(5, true, "complete")];
  assert.equal(judgeInRequestRetention(alone).outcome, "pass");
  // The retry's other values won, or nothing was kept: not retained before that effect (Core 2783).
  assert.equal(judgeInRequestRetention(split("lost")).outcome, "fail");
  // No retry ended the grant: not decided, and never a pass.
  assert.equal(judgeInRequestRetention(split("undecided")).outcome, "inconclusive");
  // A reply the suite could not decode is an error on every record, not a skipped kill.
  const undecoded = [...straddled, killAt(10, false, "undecoded")];
  assert.equal(judgeInRequestRetention(undecoded).outcome, "inconclusive");
  assert.equal(judgeInRequestOrdering(undecoded).outcome, "inconclusive");
  assert.equal(judgeInRequestEndedScope(undecoded).outcome, "inconclusive");
});

it("S10-revocation-16 scope arm: an unanswered kill that found the delete on the already-ended grant decides", () => {
  assert.equal(
    judgeInRequestEndedScope([killAt(0, false, "untouched"), killAt(10, false, "complete")]).outcome,
    "pass"
  );
  // Only answered kills found the delete: the answer may have come before retention, so nothing is decided.
  assert.equal(
    judgeInRequestEndedScope([killAt(0, false, "untouched"), killAt(160, true, "complete")]).outcome,
    "not-run"
  );
  // A new ending, an erase without its instruction or another receipt time on the ended grant fails.
  const changed = [killAt(10, false, "complete"), killAt(20, false, "ended-with-other-values")];
  assert.equal(judgeInRequestEndedScope(changed).outcome, "fail");
});
