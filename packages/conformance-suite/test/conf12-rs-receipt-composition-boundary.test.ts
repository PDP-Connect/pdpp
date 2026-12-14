// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { reviewResourceReadProvenance, type ResourceReadProvenance } from "../src/harness/resource-read-provenance.ts";
import { familyPlanItems, runFamilyAssertions, type FamilyCase } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { topologyDecision, type ApplicabilityTarget } from "../src/requirements/applicability.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";

// The case IDs and separation of roles are the already sealed Plan 11 stand-in contract.
// Nothing imports or runs the active sparse case. This tests the downstream report boundary only.
const grantCase = "RS-2a/grant-constraints-bound-every-read";
const sparseCase = "8.3-11/co-located-sparse-read-follows-the-local-required-field-set";
const grantRecords = requirementRecords(["RS-2a"]);
const sparseRecords = requirementRecords(["8.3-11"]);
const plan = buildAssessmentPlan({
  roles: ["resource-server"],
  records: [...grantRecords, ...sparseRecords],
  cases: [
    ...familyPlanItems({ caseId: grantCase, requirements: grantRecords }),
    ...familyPlanItems({ caseId: sparseCase, requirements: sparseRecords }),
  ],
  notTested: [],
});

type GrantCapture = NonNullable<ResourceReadProvenance["grants"]>;
const label = (tag: string) => tag.repeat(64);
const release = "disposable-composition";
const grantDigest = label("1");
const key = { build: release, role: "client", route: "fixture-read", scopeDigest: label("2"),
  recordDigest: label("3"), snapshotDigest: label("4") } as const;
const frozen = { stream: label("5"), instances: label("6"), fields: label("7"), requiredFields: label("8"),
  sortField: null, timeConstraint: null, resources: null } as const;
const route = {
  request: { provenance: "independent-frozen-grant", grantDigest, key, frozen },
  result: { provenance: "independent-routed-read", grantDigest, key, applied: frozen },
} as const;
const grantCapture = {
  release, provenance: "release-approved-route-inventory", complete: true,
  supportedRoutes: [key.route], samples: [route],
} as const satisfies GrantCapture;

const manifest = { kind: "verified-metadata", source: "fictional topology file", observedState: "separated",
  sha256: label("9") } as const;
const separated = { capabilities: { separatedDeployment: true },
  applicability: { topology: { state: "separated", evidence: [manifest] } } } as const satisfies ApplicabilityTarget;
const local = { capabilities: { separatedDeployment: false } } as const satisfies ApplicabilityTarget;
const noLocalWitness: AssertionOutcome = {
  outcome: "not-run",
  reason: reason.control("fixture.localRequiredFields", "Separately attributed local required-field witness."),
};
const adverseProjection: AssertionOutcome = {
  outcome: "fail", detail: "An already recorded synthetic sparse observation was adverse.",
  evidence: [{ source: "fictional sparse observation file", observation: "Recorded only a sparse projection discrepancy." }],
};

function sparseInput(topology: ApplicabilityTarget, observed: AssertionOutcome = noLocalWitness): AssertionOutcome {
  const { trigger } = sparseRecords[0];
  assert.equal(trigger.kind, "core-condition");
  if (trigger.kind !== "core-condition") assert.fail("the local-only condition is required");
  const decision = topologyDecision("co-located-deployment", topology, trigger);
  return decision.outcome === "applies" ? observed : decision;
}

function fixtureCase(caseId: string, requirements: FamilyCase<"resources">["requirements"],
  observed: AssertionOutcome): FamilyCase<"resources"> {
  return { caseId, family: "resources", requirements, receiptOnly: true, run: async () => observed };
}

async function readReport(grants: GrantCapture | undefined, sparse: AssertionOutcome) {
  // Only decode this test-owned serialization. This is not an intake parser or a target manifest.
  const exported = JSON.stringify({ grants, sparse });
  const input = JSON.parse(exported) as { grants?: GrantCapture; sparse: AssertionOutcome };
  const tripwire = (): never => assert.fail("receipt composition cannot arrange or contact a target");
  const resources = { beforeCase: tripwire } as unknown as ResourcesFamily;
  const adapter = { families: { resources }, disposableTarget: { matches: tripwire, open: tripwire } };
  const grant = reviewResourceReadProvenance(input.grants === undefined ? undefined : { grants: input.grants })["RS-2a"];
  const cases = [fixtureCase(grantCase, grantRecords, grant), fixtureCase(sparseCase, sparseRecords, input.sparse)];
  const results = (await Promise.all(cases.map((entry) => runFamilyAssertions(entry, adapter)))).flat();
  const report = assessPlan({ subject: { id: "synthetic-report-only", version: "fixture", limits: [] }, plan, results });
  return Object.fromEntries(report.records.map((row) => [row.record.id,
    [row.state, row.state === "selected" ? row.verdict : row.state]]));
}

test("the fixture report keeps absent local evidence distinct from independently sourced separation", async () => {
  assert.deepEqual(await readReport(undefined, sparseInput(local)), {
    "RS-2a": ["selected", "not-run"], "8.3-11": ["selected", "not-run"],
  });
  assert.deepEqual(await readReport(undefined, sparseInput(separated)), {
    "RS-2a": ["selected", "not-run"], "8.3-11": ["not-applicable", "not-applicable"],
  });
  const wrongObserver: ApplicabilityTarget = { ...separated, applicability: {
    topology: { state: "separated", evidence: [{ ...manifest, observedState: "co-located" }] },
  } };
  assert.deepEqual(await readReport(undefined, sparseInput(wrongObserver)), {
    "RS-2a": ["selected", "not-run"], "8.3-11": ["selected", "not-run"],
  });
});

test("paired routed grant evidence cannot stand in for a local witness, and adverse sparse evidence cannot stand in for grant context", async () => {
  assert.deepEqual(await readReport(grantCapture, sparseInput(local)), {
    "RS-2a": ["selected", "pass"], "8.3-11": ["selected", "not-run"],
  });
  const crossGrant = { ...grantCapture, samples: [{ ...route, result: { ...route.result, grantDigest: label("a") } }] };
  assert.deepEqual(await readReport(crossGrant, sparseInput(local, adverseProjection)), {
    "RS-2a": ["selected", "not-run"], "8.3-11": ["selected", "fail"],
  });
  assert.deepEqual(await readReport(grantCapture, sparseInput(local, adverseProjection)), {
    "RS-2a": ["selected", "pass"], "8.3-11": ["selected", "fail"],
  });
});
