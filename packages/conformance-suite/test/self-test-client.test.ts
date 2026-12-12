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
import { CLIENT_AUTHORIZATION_RESULT_CASES } from "../src/tests/client-authorization-results.ts";
import { CLIENT_CUSTODY_CASES } from "../src/tests/client-custody.ts";
import { CLIENT_DISCOVERY_CASES } from "../src/tests/client-discovery.ts";
import { CLIENT_RECORD_CASES } from "../src/tests/client-records.ts";
import { HELD_DATA_CLIENT_CASES } from "../src/tests/held-data-family-client.ts";
import {
  CLIENT_RECOVERY_GRANT_IDS,
  LIFECYCLE_WIRE_OBSERVATION_CASES,
} from "../src/tests/lifecycle-wire-observation.ts";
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
    const grants = await runCase(lifecycleCase("observed-client-names-grants-as-lifecycle-requires"), context);
    assert.equal(legacyOutcomeName(grants.outcome), "pass", JSON.stringify(grants));
    assert.equal(grants.observation?.kind, "adapter-observed");
    // The stand-in authenticates with HTTP Basic and sends no JWT assertion, so the assertion duties are not exercised.
    const audience = await runCase(lifecycleCase("observed-client-assertion-audience"), context);
    assert.equal(audience.outcome, "not-run");
    assert.ok(JSON.stringify(audience).includes("assertion audience"));
  });
});

test("a client that names two grants in one lifecycle request fails the duty from the suite's own record", async () => {
  await withTarget(async (adapter) => {
    const context = { ...makeContext(adapter, []), client: adapter.clientUnderTest };
    const result = await runCase(lifecycleCase("observed-client-names-grants-as-lifecycle-requires"), context);
    assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
  }, "self-test-client-faulty:request-construction");
});

test("no hook on the target can supply a lifecycle observation for the client role", async () => {
  await withTarget(async (adapter) => {
    // A target that hands over a trace is ignored: the case reads what its own peer received.
    const supplied = { ...adapter.clientUnderTest, lifecycleWireTrace: () => Promise.resolve(null) };
    const context = { ...makeContext(adapter, []), client: supplied };
    const result = await runCase(lifecycleCase("observed-client-names-grants-as-lifecycle-requires"), context);
    assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
  });
});

const REPORT_CASE = "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant";

test("the optional recovery case judges the peer's received grant identifiers only when recovery is exercised", async () => {
  await withTarget(async (adapter) => {
    const testCase = HELD_DATA_CLIENT_CASES.find(({ caseId }) => caseId === CLIENT_RECOVERY_GRANT_IDS.caseId);
    assert.ok(testCase);
    await adapter.beginFamilyCase("heldData");
    assert.equal((await runFamilyCase(testCase, adapter)).outcome, "pass");
    const client = {
      ...adapter.clientUnderTest,
      requestLifecycleRecovery: () => Promise.resolve({ ok: false, status: 0 }),
    };
    const skipped = await runCase(CLIENT_RECOVERY_GRANT_IDS, { ...makeContext(adapter, []), client });
    assert.equal(skipped.outcome, "not-applicable");
  });
  await withTarget(async (adapter) => {
    const testCase = HELD_DATA_CLIENT_CASES.find(({ caseId }) => caseId === CLIENT_RECOVERY_GRANT_IDS.caseId);
    assert.ok(testCase);
    await adapter.beginFamilyCase("heldData");
    assert.equal((await runFamilyCase(testCase, adapter)).outcome, "fail");
  }, "self-test-client-faulty:recovery-repeats-grant-id");
});
const MULTI_GRANT_CASE = "CL-13/multi-grant-disclosure-requires-an-interpretable-grant";
const MULTI_GRANT_REFRESH_CASE = "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant";
const FIELD_FLOOR_CASE = "CL-33/required-fields-follow-the-result-and-allow-stored-absence";

async function outcomeOf(adapter: SelfTestClientAdapter, cases: typeof CLIENT_DISCOVERY_CASES, caseId: string) {
  const testCase = cases.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const result = await runCase(testCase, { ...makeContext(adapter, []), client: adapter.clientUnderTest });
  return legacyOutcomeName(result.outcome);
}

test("the reference client authenticates reports and interprets issued and refreshed grants", async () => {
  await withTarget(async (adapter) => {
    assert.equal(await outcomeOf(adapter, CLIENT_DISCOVERY_CASES, REPORT_CASE), "pass");
    assert.equal(await outcomeOf(adapter, CLIENT_AUTHORIZATION_RESULT_CASES, MULTI_GRANT_CASE), "pass");
    assert.equal(await outcomeOf(adapter, CLIENT_AUTHORIZATION_RESULT_CASES, MULTI_GRANT_REFRESH_CASE), "pass");
    assert.equal(await outcomeOf(adapter, CLIENT_RECORD_CASES, FIELD_FLOOR_CASE), "pass");
  });
});

test("the seeded-fault twin fails the duty each fault breaks, and the conforming client does not", async () => {
  await withTarget(async (adapter) => {
    assert.equal(await outcomeOf(adapter, CLIENT_DISCOVERY_CASES, REPORT_CASE), "fail");
  }, "self-test-client-faulty:wrong-issuer");
  await withTarget(async (adapter) => {
    assert.equal(await outcomeOf(adapter, CLIENT_AUTHORIZATION_RESULT_CASES, MULTI_GRANT_CASE), "fail");
  }, "self-test-client-faulty:grant-scope");
});

test("one missing authentication defect fails the report the issuer received", async () => {
  await withTarget(async (adapter) => {
    assert.equal(await outcomeOf(adapter, CLIENT_DISCOVERY_CASES, REPORT_CASE), "fail");
  }, "self-test-client-faulty:sends-unauthenticated-report");
});

test("the wrong reader fails grant selection and the refreshed field floor", async () => {
  await withTarget(async (adapter) => {
    assert.equal(await outcomeOf(adapter, CLIENT_AUTHORIZATION_RESULT_CASES, MULTI_GRANT_CASE), "fail");
    assert.equal(await outcomeOf(adapter, CLIENT_AUTHORIZATION_RESULT_CASES, MULTI_GRANT_REFRESH_CASE), "fail");
    assert.equal(await outcomeOf(adapter, CLIENT_RECORD_CASES, FIELD_FLOOR_CASE), "fail");
  }, "self-test-client-faulty:wrong-reader");
});

test("a faulty target name selects a known family, an individual defect, or none", () => {
  assert.ok(clientFaultsFor("self-test-client-faulty:wrong-issuer")?.defects.length);
  assert.ok(clientFaultsFor("self-test-client-faulty")?.defects.length);
  assert.deepEqual(clientFaultsFor("self-test-client-faulty:wrong-reader"), {
    defects: ["wrong-reader"],
    label: "wrong-reader",
  });
  assert.equal(clientFaultsFor("self-test-client-faulty:no-such-family"), undefined);
  assert.equal(clientFaultsFor("self-test-client"), undefined);
});
