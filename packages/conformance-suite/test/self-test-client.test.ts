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
import { CLIENT_CUSTODY_CASES } from "../src/tests/client-custody.ts";
import { HELD_DATA_CLIENT_CASES } from "../src/tests/held-data-family-client.ts";
import { LIFECYCLE_WIRE_OBSERVATION_CASES } from "../src/tests/lifecycle-wire-observation.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

async function withTarget<T>(run: (adapter: SelfTestClientAdapter) => Promise<T>): Promise<T> {
  const adapter = new SelfTestClientAdapter();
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
    // A hook the stand-in does not implement stays absent, so its cases read not run and name it.
    assert.equal(adapter.clientUnderTest.lifecycleWireTrace, undefined);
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

test("a case that needs the lifecycle wire trace stays not run and names it", async () => {
  await withTarget(async (adapter) => {
    const testCase = LIFECYCLE_WIRE_OBSERVATION_CASES.find(
      ({ caseId }) => caseId === "CL-21/observed-client-assertion-audience"
    );
    assert.ok(testCase);
    const result = await runCase(testCase, { ...makeContext(adapter, []), client: adapter.clientUnderTest });
    assert.equal(result.outcome, "not-run");
    assert.ok(JSON.stringify(result).includes("lifecycleWireTrace"));
  });
});
