// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client self-test target (`--target self-test-client`) runs client cases against the suite's own
// conforming client and held-data stand-in. These three cases pin one outcome of each kind it reaches:
// a case on the client directly, a held-data family case, and a case whose hook the target leaves absent.

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeContext, runCase, runFamilyCase } from "../src/harness/runner.ts";
import { SelfTestClientAdapter } from "../src/targets/self-test-client.ts";
import { clientFaultsFor } from "../src/targets/self-test-client-faults.ts";
import { CLIENT_CUSTODY_CASES } from "../src/tests/client-custody.ts";
import { CLIENT_RECORD_CASES } from "../src/tests/client-records.ts";
import { HELD_DATA_CLIENT_CASES } from "../src/tests/held-data-family-client.ts";
import { LIFECYCLE_WIRE_OBSERVATION_CASES } from "../src/tests/lifecycle-wire-observation.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

async function withTarget<T>(
  run: (adapter: SelfTestClientAdapter) => Promise<T>,
  target = "self-test-client"
): Promise<T> {
  const faults = clientFaultsFor(target);
  const adapter = faults ? new SelfTestClientAdapter(faults.defects, faults.label) : new SelfTestClientAdapter();
  await adapter.setup();
  try {
    return await run(adapter);
  } finally {
    await adapter.teardown();
  }
}

test("the client self-test claims only the client role and supplies the stand-in's client", async () => {
  await withTarget((adapter) => {
    assert.deepEqual(adapter.roles, ["client"]);
    assert.equal(typeof adapter.clientUnderTest.openRecordReader, "function");
    assert.equal(adapter.clientUnderTest.surfacesPeerOutcome, true);
    // A client action the stand-in does not implement stays absent, so the cases that need it read not run and name it.
    assert.equal(adapter.clientUnderTest.disconnectAtApi, undefined);
    return Promise.resolve();
  });
});

test("3.0-2a passes: the reference client keeps the token from its application", async () => {
  await withTarget(async (adapter) => {
    const testCase = CLIENT_CUSTODY_CASES.find(
      ({ caseId }) => caseId === "3.0-2/token-is-not-given-to-the-application"
    );
    assert.ok(testCase);
    const result = await runCase(testCase, { ...makeContext(adapter, []), client: adapter.clientUnderTest });
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });
});

test("a held-data family case runs against the target's stand-in and passes", async () => {
  await withTarget(async (adapter) => {
    const testCase = HELD_DATA_CLIENT_CASES.find(
      ({ caseId }) => caseId === "CL-14/accepts-projected-record-against-full-schema"
    );
    assert.ok(testCase);
    await adapter.beginFamilyCase("heldData");
    const result = await runFamilyCase(testCase, adapter);
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });
});

const lifecycleCase = (suffix: string) => {
  const testCase = LIFECYCLE_WIRE_OBSERVATION_CASES.find(({ caseId }) => caseId === `CL-21/${suffix}`);
  assert.ok(testCase, suffix);
  return testCase;
};

test("lifecycle duties are judged from the requests the suite's own authorization server received", async () => {
  await withTarget(async (adapter) => {
    const context = { ...makeContext(adapter, []), client: adapter.clientUnderTest };
    // The suite's issuer has one confidential session, so the case that judges a public client's request has no request to
    // read and is not run. It is not a pass.
    const grants = await runCase(lifecycleCase("observed-client-names-grants-as-lifecycle-requires"), context);
    assert.equal(grants.outcome, "not-run", JSON.stringify(grants));
    const authentication = await runCase(lifecycleCase("observed-client-authentication-and-assertions"), context);
    assert.equal(authentication.outcome, "not-run", JSON.stringify(authentication));
    // The session holds no recovery request, which the reference client never sends: nothing to read, so not run.
    const recovery = await runCase(lifecycleCase("observed-client-recovery-request-carries-only-the-recovery-detail"), context);
    assert.equal(recovery.outcome, "not-run", JSON.stringify(recovery));
    // The stand-in authenticates with HTTP Basic and sends no JWT assertion, so the assertion duties are not exercised.
    const audience = await runCase(lifecycleCase("observed-client-assertion-audience"), context);
    assert.equal(audience.outcome, "not-run");
    assert.ok(JSON.stringify(audience).includes("assertion audience"));
  });
});

const REPORT_CASE = "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant";

const MULTI_GRANT_CASE = "CL-13/multi-grant-disclosure-requires-an-interpretable-grant";
const MULTI_GRANT_REFRESH_CASE = "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant";
const FIELD_FLOOR_CASE = "CL-33/required-fields-follow-the-result-and-allow-stored-absence";

async function fieldFloorOutcome(adapter: SelfTestClientAdapter) {
  const testCase = CLIENT_RECORD_CASES.find(({ caseId }) => caseId === FIELD_FLOOR_CASE);
  assert.ok(testCase);
  const result = await runCase(testCase, { ...makeContext(adapter, []), client: adapter.clientUnderTest });
  return legacyOutcomeName(result.outcome);
}

async function outcomeOf(adapter: SelfTestClientAdapter, caseId: string) {
  const testCase = HELD_DATA_CLIENT_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  await adapter.beginFamilyCase("heldData");
  return (await runFamilyCase(testCase, adapter)).outcome;
}

test("the reference client reports to the issuer that delivered the grant and interprets issued and refreshed grants", async () => {
  await withTarget(async (adapter) => {
    for (const caseId of [REPORT_CASE, MULTI_GRANT_CASE, MULTI_GRANT_REFRESH_CASE]) {
      assert.equal(await outcomeOf(adapter, caseId), "pass", caseId);
    }
    assert.equal(await fieldFloorOutcome(adapter), "pass");
  });
});

test("each seeded fault fails the duty it breaks, and the conforming client does not", async () => {
  await withTarget(async (adapter) => {
    assert.equal(await outcomeOf(adapter, REPORT_CASE), "fail");
  }, "self-test-client-faulty:report-issuer-from-grant-id");
  await withTarget(async (adapter) => {
    assert.equal(await outcomeOf(adapter, MULTI_GRANT_CASE), "fail");
  }, "self-test-client-faulty:accept-extra-core-grant");
  await withTarget(async (adapter) => {
    const testCase = CLIENT_CUSTODY_CASES.find(
      ({ caseId }) => caseId === "3.0-2/token-is-not-given-to-the-application"
    );
    assert.ok(testCase);
    const result = await runCase(testCase, { ...makeContext(adapter, []), client: adapter.clientUnderTest });
    assert.equal(legacyOutcomeName(result.outcome), "fail");
  }, "self-test-client-faulty:echo-token-to-app");
});

test("a faulty target name selects a known family, an individual defect, or none", () => {
  assert.ok(clientFaultsFor("self-test-client-faulty:wrong-issuer")?.defects.length);
  assert.ok(clientFaultsFor("self-test-client-faulty")?.defects.length);
  assert.deepEqual(clientFaultsFor("self-test-client-faulty:report-issuer-from-grant-id"), {
    defects: ["report-issuer-from-grant-id"],
    label: "report-issuer-from-grant-id",
  });
  assert.equal(clientFaultsFor("self-test-client-faulty:no-such-family"), undefined);
  assert.equal(clientFaultsFor("self-test-client"), undefined);
});
