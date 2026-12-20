// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Acceptance for the revocation and durability groups (A14, A15). Each record closed here is cited by a registered family
// case that judges it, is no longer a suite gap on the authorization server, and each token fault this change seeds flips
// its case to Fail on the stand-in. On the parent commit these records were suite gaps and the faults were not seeded.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { LEGACY_RECORD_CASES } from "../src/tests/case-judgements.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { peerClock, sharedRealTimeRun } from "./real-time-case.ts";
import { cites } from "./token-family-expectations.ts";

/** Records that were suite gaps on the parent commit and are now judged, by an observed exchange or a named input. */
const CLOSED: readonly string[] = [
  "7-1477-0",
  "7-1477-1",
  "7-1477-2",
  "7-1718-0",
  "7.23-2",
  "7.23-22b",
  "7.23-23b",
  "7.23-30",
  "7.23-31",
  "7.23-32",
  "7.23-36b",
  "AS-26",
  "AS-44a",
  "AS-44b",
  "AS-44d",
  "AS-44e",
  "AS-44g",
  "AS-44h",
  "D1-1",
  "D1-2",
  "D1-4",
  "D1a-1",
  "D1a-2",
  "D1a-3",
  "D1a-4",
  "D1a-6",
  "D1a-8",
  "D4-1",
  "D4-10",
  "D4-2",
  "D4-3",
  "D4-4",
  "D4-6",
  "D4-7",
  "D4-8",
  "D4-9",
  "P4-2",
  "P4-3",
  "P4-4",
  "P4-5",
  "P4-6",
  "P4-7",
  "P4-8",
  "P4-9",
  "P5-1",
  "P5-2",
  "P5-3",
  "P5-4",
  "P8-1",
  "P8-2",
  "P8-3",
  "S10-revocation-10",
  "S10-revocation-12a",
  "S10-revocation-12b",
  "S10-revocation-13",
  "S10-revocation-15",
  "S10-revocation-16",
  "S10-revocation-17",
  "S10-revocation-19",
  "S10-revocation-4",
  "S10-revocation-5",
  "S10-revocation-6",
  "S10-revocation-7",
  "S10-revocation-9",
];

/** Token-family faults this change seeds on the stand-in. */
const NEW_TOKEN_FAULTS: readonly TokenLifecycleFault[] = [
  "P4-5",
  "P5-2",
  "P5-4",
  "P8-2",
  "P8-3",
  "S10-revocation-4",
  "S10-revocation-5",
  "S10-revocation-6",
  "S10-revocation-9",
  "S10-revocation-10",
  "S10-revocation-12a",
  "S10-revocation-12b",
  "S10-revocation-13",
];

const now = Date.parse("2026-12-01T00:00:00Z");
const CONFIDENTIAL = new Set(["AS-25", "AS-44i"]);

/** The record a result decides: the part after the last '@' for a per-record case, else the case's record prefix. */
function decidedRecord(caseId: string): string {
  return caseId.includes("@") ? caseId.slice(caseId.lastIndexOf("@") + 1) : (caseId.split("/")[0] ?? caseId);
}

test("every closed record is no longer a suite gap on the authorization server", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const gaps = new Set(
    plan.entries.filter((entry) => entry.kind === "gap" && entry.cause === "suite").map(({ record }) => record.id)
  );
  for (const id of CLOSED) {
    assert.equal(gaps.has(id), false, `${id} is still a suite gap`);
  }
});

test("every closed record is cited by a registered family case, or judged by a named legacy case", () => {
  // P4-7, S10-revocation-16 and S10-revocation-17 need the lifecycle deployment's crash seams, which only
  // AS-44/P4-revocation-completes-after-durable-request-crash reads (LEGACY_RECORD_CASES).
  const cited = new Set([
    ...registeredFamilyCaseList().flatMap((testCase) => testCase.requirements.map(({ id }) => id)),
    ...Object.keys(LEGACY_RECORD_CASES),
  ]);
  for (const id of CLOSED) {
    assert.ok(cited.has(id), `${id} is not cited by any registered family case`);
  }
});

// Each fault waits on the real clock for about a minute, and the waits do not depend on each other, so the faults run side by
// side: one after another they alone would take most of a CI job.
test("each new token fault flips a token-family case to Fail", { concurrency: true }, async (parent) => {
  await Promise.all(NEW_TOKEN_FAULTS.map((fault) => parent.test(`the ${fault} fault flips a token-family case to Fail`, async () => {
    const perCase = await Promise.all(
      TOKEN_LIFECYCLE_CASES.map((testCase) =>
        sharedRealTimeRun(testCase, fault, cites(testCase, fault), async (injected) => {
          const registration = CONFIDENTIAL.has(testCase.requirements[0]?.id ?? "")
            ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
            : undefined;
          const peer = await startClientFixture(
            undefined,
            registration,
            undefined,
            undefined,
            peerClock(testCase, now)
          );
          try {
            peer.tokenLifecycle.fault(injected);
            return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
          } finally {
            await peer.close();
          }
        })
      )
    );
    const failed = perCase
      .flat()
      .filter(({ outcome }) => outcome === "fail")
      .map(({ caseId }) => caseId);
    assert.ok(
      failed.some((caseId) => decidedRecord(caseId) === fault || caseId.startsWith(`${fault}/`)),
      `no case failed on ${fault}: ${JSON.stringify(failed)}`
    );
  })));
});

test("the AS-21a fault flips the persisted-state records that the case judges, 7-1477-0 and 7-1477-2 among them", async () => {
  const testCase = registeredFamilyCaseList().find(({ caseId }) => caseId.startsWith("AS-21a/"));
  assert.ok(testCase);
  assert.ok(testCase.requirements.some(({ id }) => id === "7-1477-0"));
  assert.ok(testCase.requirements.some(({ id }) => id === "7-1477-2"));
  const clean = (
    await runFamilyAssertions(testCase, { families: { authorization: createAuthorizationStandIn() } })
  );
  assert.ok(clean.length > 0 && clean.every(({ outcome }) => outcome === "pass"), JSON.stringify(clean));
  const faulted = createAuthorizationStandIn();
  faulted.fault("AS-21a");
  const failed = (await runFamilyAssertions(testCase, { families: { authorization: faulted } }))
    .filter(({ outcome }) => outcome === "fail")
    .map(({ caseId }) => caseId);
  assert.ok(
    failed.some((caseId) => caseId.endsWith("@7-1477-0")),
    JSON.stringify(failed)
  );
  assert.ok(
    failed.some((caseId) => caseId.endsWith("@7-1477-2")),
    JSON.stringify(failed)
  );
  // A reader that rebuilds a missing binding from configuration keeps honouring the token: 7-1477-1 fails on its own.
  assert.ok(
    failed.some((caseId) => caseId.endsWith("@7-1477-1")),
    JSON.stringify(failed)
  );
});
