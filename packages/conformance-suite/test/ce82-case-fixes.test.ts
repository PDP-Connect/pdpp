// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Case defects an independent review of the Vana adapter fixes found. Each test pins what a published report reader
// is told: a record is blamed or passed only for what the suite observed.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { stop } from "../src/harness/case-stop.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { assertionId, makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { PROFILE_EVIDENCE_CASE } from "../src/tests/resource-family-evidence-profile.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const OLD_CLAIM = /No evidence was delivered\./u;
const SECOND_INSTANCE = /second stored instance/u;
const MANIFEST = /role-manifest: boot file/u;

const caseOf = (caseId: string) => {
  const found = RESOURCE_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};

/** The stand-in for a target that keeps one stored instance per source: a grant naming the second instance has no store. */
async function oneInstanceRun(caseId: string, tamper?: (url: URL, response: Response) => Response | undefined) {
  const testCase = caseOf(caseId);
  const peer = await startResourceStandIn();
  const { second } = peer.fixture.cast.instances;
  const { origin } = new URL(peer.queryBase);
  const original = globalThis.fetch;
  if (tamper) {
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const response = await original(request);
      return request.url.startsWith(origin) ? (tamper(new URL(request.url), response) ?? response) : response;
    };
  }
  const grant: ResourcesFamily["grant"] = (selections) => {
    if (selections.some(({ instanceIds }) => instanceIds.includes(second))) {
      return Promise.reject(stop.fixture("second-stored-instance", "A second stored instance of the source"));
    }
    return peer.grant(selections);
  };
  const family = new Proxy(peer, { get: (target, key) => (key === "grant" ? grant : Reflect.get(target, key)) });
  try {
    const results = await runFamilyAssertions(testCase, { families: { resources: family } });
    return (id: string) => {
      const record = testCase.requirements.find((entry) => entry.id === id);
      assert.ok(record, id);
      const result = results.find((entry) => entry.caseId === assertionId(testCase, record));
      assert.ok(result, id);
      return result;
    };
  } finally {
    globalThis.fetch = original;
    await peer.close();
  }
}

const ENFORCEMENT = "RS-2a/grant-constraints-bound-every-read";

test("without a second stored instance only RS-2a's instance leg is unobserved; Core 1959 and 1962 are still judged", async () => {
  const result = await oneInstanceRun(ENFORCEMENT);
  assert.equal(result("8.L1959b").outcome, "pass", JSON.stringify(result("8.L1959b")));
  assert.equal(result("8.L1962a").outcome, "pass", JSON.stringify(result("8.L1962a")));
  const instance = result("RS-2a");
  assert.equal(legacyOutcomeName(instance.outcome), "not-verified");
  assert.match(JSON.stringify(instance), SECOND_INSTANCE);
});

test("a server that serves an outside stream fails 8.L1959b and leaves 8.L1962a's resources filter on its own evidence", async () => {
  const result = await oneInstanceRun(ENFORCEMENT, (url, response) =>
    url.pathname.includes("/streams/") && response.status === 403
      ? Response.json({ object: "list", data: [], has_more: false }, { status: 200 })
      : undefined
  );
  assert.equal(result("8.L1959b").outcome, "fail");
  assert.equal(result("8.L1962a").outcome, "pass");
  assert.equal(result("RS-2a").outcome, "fail");
});

test("a server that ignores the resources filter fails 8.L1962a and leaves 8.L1959b's refusal on its own evidence", async () => {
  // A record outside the resources filter reads as found instead of not_found.
  const result = await oneInstanceRun(ENFORCEMENT, (_url, response) =>
    response.status === 404 ? Response.json({ object: "record", id: "x", data: {} }, { status: 200 }) : undefined
  );
  assert.equal(result("8.L1962a").outcome, "fail");
  assert.equal(result("8.L1959b").outcome, "pass");
});

// Item 5: without a profile the delivery duties (Core 459, 2607) are Not applicable only because the client and owner
// reads served no evidence item (Core 466); the conditions of 4.7-8a, 4.7-8b, 4.7-29a and RS-28b stay Not verified,
// even with an empty inventory the adapter supplies.
test("without an evidence profile the delivery duties are Not applicable from observed reads, and the other conditions stay Not verified", async () => {
  const testCase = PROFILE_EVIDENCE_CASE;
  const peer = await startResourceStandIn();
  try {
    const { openEvidenceProfile: _open, ...rest } = peer;
    const run = async (family: ResourcesFamily) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      return (id: string) => {
        const record = testCase.requirements.find((entry) => entry.id === id);
        assert.ok(record, id);
        const found = results.find((entry) => entry.caseId === assertionId(testCase, record));
        assert.ok(found, id);
        return found;
      };
    };
    const without = await run(rest as ResourcesFamily);
    for (const id of ["4.7-28.1", "4.7-28.2a", "4.7-28.2b", "4.7-28.3", "4.7-28.4", "RS-28a", "RS-28c", "RS-28e"]) {
      assert.equal(legacyOutcomeName(without(id).outcome), "not-applicable", id);
    }
    for (const id of ["4.7-8a", "4.7-8b", "4.7-29a", "RS-28b"]) {
      assert.equal(legacyOutcomeName(without(id).outcome), "not-verified", id);
    }
    const inventory = { types: [], source: "Independent evidence-type inventory", sha256: "b".repeat(64) } as const;
    const empty = await run({
      ...rest,
      fixture: { ...rest.fixture, evidenceTypeInventory: inventory },
    } as ResourcesFamily);
    for (const id of ["4.7-8a", "4.7-8b", "4.7-29a", "RS-28b"]) {
      assert.equal(legacyOutcomeName(empty(id).outcome), "not-verified", id);
      assert.doesNotMatch(JSON.stringify(empty(id)), OLD_CLAIM, id);
    }
    for (const id of ["4.7-28.1", "RS-28a"]) {
      assert.equal(legacyOutcomeName(empty(id).outcome), "not-applicable", id);
    }
  } finally {
    await peer.close();
  }
});

// Item 4: 8.3-10 states its own Core condition. On a co-located deployment with topology evidence it is Not applicable
// under that condition, not Not verified for a mismatched citation.
test("8.3-10 is Not applicable on a co-located deployment, citing the target's topology evidence", async () => {
  const separated = SEPARATED_INTROSPECTION_CASES.find(
    ({ caseId }) => caseId === "RS-30/separated-sparse-read-takes-the-floor-only-from-the-introspected-grant"
  );
  assert.ok(separated);
  const sha256 = "a".repeat(64);
  const adapter = {
    capabilities: { separatedDeployment: false },
    applicability: {
      topology: {
        state: "co-located",
        evidence: [
          {
            kind: "role-manifest",
            source: "boot file: one process serves both roles",
            observedState: "co-located",
            sha256,
          },
        ],
      },
    },
  } as unknown as TargetAdapter;
  const legacy = await runCase(separated, makeContext(adapter, []));
  // The case cites 8.3-10 alone (8.3-16, which every deployment owes, has its own case), so its verdict is 8.3-10's.
  assert.equal(legacyOutcomeName(legacy.outcome), "not-applicable", JSON.stringify(legacy));
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const results = legacyAssertionResults(plan, [legacy]);
  const result = results.find(({ caseId }) => caseId === `${separated.caseId}@8.3-10`);
  assert.ok(result, "8.3-10 is planned on this case");
  assert.equal(result.outcome, "not-applicable", JSON.stringify(result));
  assert.match(JSON.stringify(result), MANIFEST);
  assert.match(JSON.stringify(result), new RegExp(sha256, "u"));
});

test("8.3-10 stays Not verified when the co-located claim has no topology evidence", async () => {
  const separated = SEPARATED_INTROSPECTION_CASES.find(
    ({ caseId }) => caseId === "RS-30/separated-sparse-read-takes-the-floor-only-from-the-introspected-grant"
  );
  assert.ok(separated);
  const adapter = { capabilities: { separatedDeployment: false } } as unknown as TargetAdapter;
  const legacy = await runCase(separated, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(legacy.outcome), "not-verified", JSON.stringify(legacy));
});
