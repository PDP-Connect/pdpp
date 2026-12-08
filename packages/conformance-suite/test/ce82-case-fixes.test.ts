// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Case defects an independent review of the Vana adapter fixes found. Each test pins what a published report reader
// is told: a record is blamed or passed only for what the suite observed.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { assertionId, MissingFamilyInput, makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { PROFILE_EVIDENCE_CASE } from "../src/tests/resource-family-evidence-profile.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";

const OLD_CLAIM = /No evidence was delivered\./u;
const SECOND_INSTANCE = /second stored instance/u;
const ONE_READ = /ordinary client read of record/u;
const NOT_OBSERVED = /not observed/u;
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
      return Promise.reject(new MissingFamilyInput("A second stored instance of the source", { owner: "target" }));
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
  assert.equal(instance.outcome, "not-verified");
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

// Item 5: evidence delivery without a profile is a sample, and its Not applicable records say what the sample showed.
test("without an evidence profile the delivery records are sampled and the Not applicable evidence names the one read", async () => {
  const testCase = PROFILE_EVIDENCE_CASE;
  const peer = await startResourceStandIn();
  try {
    const { openEvidenceProfile: _open, ...rest } = peer;
    const results = await runFamilyAssertions(testCase, { families: { resources: rest as ResourcesFamily } });
    const result = (id: string) => {
      const record = testCase.requirements.find((entry) => entry.id === id);
      assert.ok(record, id);
      const found = results.find((entry) => entry.caseId === assertionId(testCase, record));
      assert.ok(found, id);
      return found;
    };
    for (const id of ["4.7-28.1", "4.7-28.2a", "4.7-28.2b", "4.7-28.3", "4.7-28.4", "RS-28a"]) {
      const sampled = result(id);
      assert.equal(sampled.outcome, "pass", id);
      assert.ok("testedOn" in sampled && (sampled.testedOn?.length ?? 0) > 0, `${id} is a sampled pass`);
    }
    for (const id of ["4.7-8a", "4.7-8b", "4.7-29a", "RS-28b"]) {
      const applicability = result(id);
      assert.equal(applicability.outcome, "not-applicable", id);
      const text = JSON.stringify(applicability);
      assert.match(text, ONE_READ, id);
      assert.match(text, NOT_OBSERVED, id);
      assert.doesNotMatch(text, OLD_CLAIM, id);
    }
  } finally {
    await peer.close();
  }
});

// Item 4: 8.3-10 states its own Core condition. On a co-located deployment with topology evidence it is Not applicable
// under that condition, not Not verified for a mismatched citation.
test("8.3-10 is Not applicable on a co-located deployment, citing the target's topology evidence", async () => {
  const separated = SEPARATED_INTROSPECTION_CASES.find(
    ({ caseId }) => caseId === "RS-30/separated-sparse-read-follows-frozen-introspected-floor"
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
  assert.equal(legacy.outcome, "not-applicable", JSON.stringify(legacy));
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
    ({ caseId }) => caseId === "RS-30/separated-sparse-read-follows-frozen-introspected-floor"
  );
  assert.ok(separated);
  const adapter = { capabilities: { separatedDeployment: false } } as unknown as TargetAdapter;
  const legacy = await runCase(separated, makeContext(adapter, []));
  assert.equal(legacy.outcome, "not-verified", JSON.stringify(legacy));
});
