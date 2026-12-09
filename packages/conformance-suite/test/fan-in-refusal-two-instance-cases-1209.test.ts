// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1398 and 1184/1210 do not oblige an AS to issue a client grant that lists two instances of one stream
// (fan-in). A server that refuses it must still be judged on the legs a one-instance grant or the owner scope decides,
// and must never pass a record whose deciding leg needs the refused grant.

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { RECORD_READ_CASES } from "../src/tests/resource-family-record-reads.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

/** The family as a server that answers a grant naming two instances of one stream with a refusal. */
function refusingFanIn(peer: ResourcesFamily): ResourcesFamily {
  const grant: ResourcesFamily["grant"] = async (selections) => {
    if (selections.some(({ instanceIds }) => (instanceIds?.length ?? 0) > 1)) {
      throw stop.fixture("unsupported-instance-fan-in", "A grant that lists two instances of one stream");
    }
    return await peer.grant(selections);
  };
  return new Proxy(peer, { get: (target, key) => (key === "grant" ? grant : Reflect.get(target, key)) });
}

const outcomes = (results: readonly { caseId: string; outcome: string }[]) =>
  Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@")[1] ?? caseId, outcome]));

test("RS-23a: a refused two-instance grant decides the one-instance legs and leaves the two-handle legs not run", async () => {
  const testCase = RESOURCE_CASES.find(({ caseId }) => caseId === "RS-23a/instance-handles-on-records-and-reads");
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  try {
    const results = await runFamilyAssertions(testCase, { families: { resources: refusingFanIn(peer) } });
    assert.deepEqual(outcomes(results), {
      "RS-23a": "pass",
      "RS-23d": "not-run",
      "8.L2336a": "not-run",
      "8.L2336d": "not-run",
      "8.13-6": "pass",
    });
  } finally {
    await peer.close();
  }
});

async function selectorOutcome(fault: "delete-selector-code" | undefined, refuse: boolean) {
  const probe = RECORD_READ_CASES.find(({ requirements }) => requirements[0]?.id === "RS-23f");
  assert.ok(probe);
  const peer = await startResourceStandIn(undefined, undefined, fault === undefined ? {} : { readFault: fault });
  try {
    const family: ResourcesFamily = {
      ...peer,
      openRecordReads: async () => {
        const disposable = await peer.openRecordReads?.();
        assert.ok(disposable);
        return { ...disposable, family: refuse ? refusingFanIn(disposable.family) : disposable.family };
      },
    };
    const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
    assert.ok(result);
    return result.outcome;
  } finally {
    await peer.close();
  }
}

test("RS-23f: clean traffic passes with the grant, and the refusal alone leaves the record not verified", async () => {
  assert.equal(await selectorOutcome(undefined, false), "pass");
  assert.equal(await selectorOutcome(undefined, true), "not-verified");
});

test("RS-23f: an owner delete that answers the wrong code fails even when the two-instance grant is refused", async () => {
  assert.equal(await selectorOutcome("delete-selector-code", true), "fail");
});
