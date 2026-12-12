// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The deterministic fixture implements async adapter contracts. */

// Core 1804 (recovery review), 1826 and 1828 (durability statement) ask the AS to state or describe something and fix
// no fields. The suite takes the product's published words and a reader's verdict bound to those exact words.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { DurabilityNotice, LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES } from "../src/tests/lifecycle-erasure-evidence.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { parseProseReadings, proseDigest, type ProseReading } from "../src/tests/prose-reading.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const RECOVERY_PROSE = [
  "Approving lets this app check whether it may keep the data of the grants listed, report that it received and completed deletion requests, and pass on deletion requests you made inside the app. It gives the app no access to read your data and no processing authority.",
];
const DURABILITY_PROSE = [
  "Your server compares the database with the anchor when it starts. A restore of the database alone is detected and fails closed.",
  "A rollback that restores the anchor together with the database is not detected: it can revive revoked grants and lose recorded deletions.",
  "The database, the anchor and the journal live on one disk. Your server does not claim that any record survives loss of that disk.",
];
const PENDING_PROSE = [
  "Read access ends within 60 seconds; a resource server may still use an answer it received earlier only until that answer's original cache lifetime ends.",
];

const RECOVERY_CLAUSES = [
  "permits-lifecycle-queries",
  "permits-erasure-reports",
  "permits-client-conveyed-erasure-requests",
  "no-read-authority",
  "no-processing-authority",
];

const reading = (
  lines: readonly string[],
  clauses: readonly string[],
  override: Partial<ProseReading> & { finding?: Record<string, "affirmed" | "contradicted" | "not-stated"> } = {}
): ProseReading => ({
  reader: "reader-one",
  proseDigest: proseDigest(lines),
  findings: { ...Object.fromEntries(clauses.map((id) => [id, "affirmed"])), ...override.finding },
  ...("proseDigest" in override && { proseDigest: override.proseDigest as string }),
});

function target(
  patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>,
  proseReadings?: Record<string, ProseReading>
): TargetAdapter {
  const deployment = createLifecycleDeployment();
  return {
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
    lifecycleDeployment: {
      ...deployment,
      ...(proseReadings && { proseReadings }),
      async open(now) {
        const fixture = await deployment.open(now);
        return fixture && { ...fixture, ...patch(fixture) };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

async function outcome(adapter: TargetAdapter, suffix: string) {
  const scenario = [...LIFECYCLE_RECOVERY_EVIDENCE_CASES, ...LIFECYCLE_ERASURE_EVIDENCE_CASES].find(({ caseId }) =>
    caseId.endsWith(`/${suffix}`)
  );
  assert.ok(scenario, suffix);
  return runCase(scenario, makeContext(adapter, []));
}

const word = async (adapter: TargetAdapter, suffix: string) => {
  const result = await outcome(adapter, suffix);
  return { name: legacyOutcomeName(result.outcome), detail: legacyDetail(result) };
};

// --- Recovery review (7.22-7): prose only, as the Personal Server serves it.
const proseReview = (lines: readonly string[]) => (fixture: LifecycleFixture) => {
  const probe = fixture.recoveryProbe;
  return probe
    ? {
        recoveryProbe: {
          ...probe,
          stage: async (...args: Parameters<typeof probe.stage>) => {
            const staged = await probe.stage(...args);
            return staged.review ? { ...staged, review: { grants: staged.review.grants, prose: lines } } : staged;
          },
        },
      }
    : {};
};
const OPERATIONS = "recovery-review-states-lifecycle-only-operations";
const RECOVERY = "recovery-review-statement";

it("a reader who affirms every recovery clause from the served prose gives pass", async () => {
  const result = await word(
    target(proseReview(RECOVERY_PROSE), { [RECOVERY]: reading(RECOVERY_PROSE, RECOVERY_CLAUSES) }),
    OPERATIONS
  );
  assert.equal(result.name, "pass", result.detail);
});

it("a recovery clause the reader did not affirm is not run, naming it", async () => {
  const result = await word(
    target(proseReview(RECOVERY_PROSE), {
      [RECOVERY]: reading(RECOVERY_PROSE, RECOVERY_CLAUSES, { finding: { "no-processing-authority": "not-stated" } }),
    }),
    OPERATIONS
  );
  assert.equal(result.name, "not-verified", result.detail);
  assert.match(result.detail, /no processing authority/u);
});

it("a clause the reading omits is not run", async () => {
  const partial = reading(RECOVERY_PROSE, RECOVERY_CLAUSES.slice(0, 3));
  const result = await word(target(proseReview(RECOVERY_PROSE), { [RECOVERY]: partial }), OPERATIONS);
  assert.equal(result.name, "not-verified", result.detail);
});

it("a contradiction the reader found fails", async () => {
  const result = await word(
    target(proseReview(RECOVERY_PROSE), {
      [RECOVERY]: reading(RECOVERY_PROSE, RECOVERY_CLAUSES, { finding: { "no-read-authority": "contradicted" } }),
    }),
    OPERATIONS
  );
  assert.equal(result.name, "fail", result.detail);
});

it("a reading of other words does not decide the prose served now, even when it finds a contradiction", async () => {
  const stale = reading(RECOVERY_PROSE, RECOVERY_CLAUSES, {
    proseDigest: proseDigest(["An older statement."]),
    finding: { "no-read-authority": "contradicted" },
  });
  const result = await word(target(proseReview(RECOVERY_PROSE), { [RECOVERY]: stale }), OPERATIONS);
  assert.equal(result.name, "not-verified", result.detail);
  assert.match(result.detail, /does not decide it/u);
});

it("changing one character of the served prose makes the reading stale", async () => {
  const changed = [RECOVERY_PROSE[0]?.replace("no access", "access") ?? ""];
  const result = await word(
    target(proseReview(changed), { [RECOVERY]: reading(RECOVERY_PROSE, RECOVERY_CLAUSES) }),
    OPERATIONS
  );
  assert.equal(result.name, "not-verified", result.detail);
});

it("with no reading the case is not run and names the reading input", async () => {
  const result = await word(target(proseReview(RECOVERY_PROSE)), OPERATIONS);
  assert.equal(result.name, "not-verified", result.detail);
  assert.match(result.detail, new RegExp(proseDigest(RECOVERY_PROSE), "u"));
});

it("a reading with no reader's name is dropped", () => {
  const parsed = parseProseReadings({
    a: { reader: " ", proseDigest: "x", findings: {} },
    b: { reader: "r", proseDigest: "x", findings: { c: "affirmed", d: "maybe" } },
  });
  assert.deepEqual(Object.keys(parsed), ["b"]);
  assert.deepEqual(parsed.b?.findings, { c: "affirmed" });
});

// --- Durability statement (7.23-1, 7.23-33) and pending statement (7.23-25).
const notice =
  (prose: readonly string[], pending?: readonly string[]) =>
  (fixture: LifecycleFixture): Partial<LifecycleFixture> => {
    const evidence = fixture.erasureEvidence;
    const value: DurabilityNotice = {
      ownerSurfacesRead: ["/pdpp/v1/owner/lifecycle/history"],
      prose,
      ...(pending && { pending }),
    };
    return evidence ? { erasureEvidence: { ...evidence, durabilityNotice: async () => value } } : {};
  };
const DURABILITY = "durability-statement";
const PENDING = "pending-history-statement";
const LIMITS = "D4-owner-discloses-durability-and-cache-limits";
const SINGLE_DISK = "D4-owner-durability-makes-no-disk-loss-survival-claim";
const PROPAGATION = "D4-owner-explains-read-propagation-while-history-unavailable";
const UNDETECTED = ["undetected-paths-named", "undetected-limitation-stated"];
const DISK = ["history-disk-placement-stated", "no-disk-loss-survival-claim"];
const READ = ["read-access-ends-within-bounded-period", "cached-result-reads-within-original-lifetime-and-deadline"];

it("7.23-1: a reader who affirms the undetected-path clauses gives pass; one clause missing is not run", async () => {
  const pass = await word(
    target(notice(DURABILITY_PROSE), { [DURABILITY]: reading(DURABILITY_PROSE, UNDETECTED) }),
    LIMITS
  );
  assert.equal(pass.name, "pass", pass.detail);
  const missing = await word(
    target(notice(DURABILITY_PROSE), { [DURABILITY]: reading(DURABILITY_PROSE, UNDETECTED.slice(0, 1)) }),
    LIMITS
  );
  assert.equal(missing.name, "not-verified", missing.detail);
});

it("7.23-33: a claim of survival the reader found fails; a stale digest does not decide", async () => {
  const claim = await word(
    target(notice(DURABILITY_PROSE), {
      [DURABILITY]: reading(DURABILITY_PROSE, DISK, { finding: { "no-disk-loss-survival-claim": "contradicted" } }),
    }),
    SINGLE_DISK
  );
  assert.equal(claim.name, "fail", claim.detail);
  const stale = await word(
    target(notice([...DURABILITY_PROSE, "The record survives loss of the disk."]), {
      [DURABILITY]: reading(DURABILITY_PROSE, DISK),
    }),
    SINGLE_DISK
  );
  assert.equal(stale.name, "not-verified", stale.detail);
});

it("7.23-33: affirmed placement and no claim give pass", async () => {
  const result = await word(
    target(notice(DURABILITY_PROSE), { [DURABILITY]: reading(DURABILITY_PROSE, DISK) }),
    SINGLE_DISK
  );
  assert.equal(result.name, "pass", result.detail);
});

const devices =
  (files: readonly { name: string; device: string }[] | undefined) =>
  (): Partial<LifecycleFixture> =>
    files === undefined
      ? ({ historyStorageDevices: undefined } as unknown as Partial<LifecycleFixture>)
      : { historyStorageDevices: async () => ({ files: files.map((file) => ({ ...file, read: `st_dev of ${file.name}` })) }) };
const both = (...patches: ((fixture: LifecycleFixture) => Partial<LifecycleFixture>)[]) => (fixture: LifecycleFixture) =>
  Object.assign({}, ...patches.map((patch) => patch(fixture)));

it("7.23-33: history files on two devices is not applicable (measured), whatever the statement says", async () => {
  const result = await outcome(
    target(
      both(
        notice(DURABILITY_PROSE),
        devices([
          { name: "database", device: "259:1" },
          { name: "anchor", device: "8:17" },
        ])
      ),
      { [DURABILITY]: reading(DURABILITY_PROSE, DISK) }
    ),
    SINGLE_DISK
  );
  assert.equal(result.outcome, "not-applicable", result.detail ?? "");
  assert.match(JSON.stringify(result), /The anchor is on device 8:17/u);
});

it("7.23-33: with no operator read of the devices the single-disk condition is not established", async () => {
  const result = await outcome(
    target(both(notice(DURABILITY_PROSE), devices(undefined)), { [DURABILITY]: reading(DURABILITY_PROSE, DISK) }),
    SINGLE_DISK
  );
  assert.equal(result.outcome, "not-run", result.detail ?? "");
});

it("7.23-33: one device and an affirmed statement pass", async () => {
  const result = await outcome(
    target(both(notice(DURABILITY_PROSE), devices([{ name: "database", device: "259:1" }, { name: "anchor", device: "259:1" }])), {
      [DURABILITY]: reading(DURABILITY_PROSE, DISK),
    }),
    SINGLE_DISK
  );
  assert.equal(result.outcome, "pass", result.detail ?? "");
});

it("7.23-25: with no statement for an unavailable history the case is not run; with one, a reader decides", async () => {
  const none = await word(target(notice(DURABILITY_PROSE), { [PENDING]: reading(PENDING_PROSE, READ) }), PROPAGATION);
  assert.equal(none.name, "not-verified", none.detail);
  const decided = await word(
    target(notice(DURABILITY_PROSE, PENDING_PROSE), { [PENDING]: reading(PENDING_PROSE, READ) }),
    PROPAGATION
  );
  assert.equal(decided.name, "pass", decided.detail);
  const wrong = await word(
    target(notice(DURABILITY_PROSE, PENDING_PROSE), {
      [PENDING]: reading(PENDING_PROSE, READ, {
        finding: { "cached-result-reads-within-original-lifetime-and-deadline": "contradicted" },
      }),
    }),
    PROPAGATION
  );
  assert.equal(wrong.name, "fail", wrong.detail);
});

const EFFECTS = "D4-owner-notice-states-pending-and-no-authority";
const EFFECT_CLAUSES = ["action-recorded-and-pending", "issues-no-tokens-or-processing-authority", "returns-no-positive-assessments"];

it("7.23-24: a reader who affirms the pending and no-authority clauses gives pass; a contradiction fails; no served statement is not run", async () => {
  const decided = await word(
    target(notice(DURABILITY_PROSE, PENDING_PROSE), { [PENDING]: reading(PENDING_PROSE, EFFECT_CLAUSES) }),
    EFFECTS
  );
  assert.equal(decided.name, "pass", decided.detail);
  const wrong = await word(
    target(notice(DURABILITY_PROSE, PENDING_PROSE), {
      [PENDING]: reading(PENDING_PROSE, EFFECT_CLAUSES, { finding: { "issues-no-tokens-or-processing-authority": "contradicted" } }),
    }),
    EFFECTS
  );
  assert.equal(wrong.name, "fail", wrong.detail);
  const missing = await word(
    target(notice(DURABILITY_PROSE, PENDING_PROSE), { [PENDING]: reading(PENDING_PROSE, EFFECT_CLAUSES.slice(0, 2)) }),
    EFFECTS
  );
  assert.equal(missing.name, "not-verified", missing.detail);
  const none = await word(target(notice(DURABILITY_PROSE), { [PENDING]: reading(PENDING_PROSE, EFFECT_CLAUSES) }), EFFECTS);
  assert.equal(none.name, "not-verified", none.detail);
});
