// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { LifecycleDeployment } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { SeparatedIntrospectionFixture } from "../src/harness/separated-introspection.ts";
import { legacyAssertionResults } from "../src/report/plan.ts";
import type { CaseResult } from "../src/report/result.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import * as tokens from "../src/tests/token-family.ts";
import { lacking } from "./fixtures/lacking.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const EXPIRY_CASE = "8.15-10/positive-client-context-includes-known-expiry";
const MULTI_GRANTS_INPUT = /ordinary grants for repeated consent/iu;
const OWNER_CONTEXT_INPUT = /owner's token for each of two sources/iu;
const CLIENT_CONTEXT_INPUT = /the resources family: an ordinary client grant/iu;
const TOPOLOGY_INPUT = /applicability\.topology/u;
const NO_FIXTURE = /could not arrange an isolated lifecycle fixture/iu;
const EVIDENCE_SOURCE = "Synthetic deployment role manifest";
const TOPOLOGY = {
  topology: {
    state: "co-located",
    evidence: [{ kind: "role-manifest", source: EVIDENCE_SOURCE, observedState: "co-located", sha256: "a".repeat(64) }],
  },
} as const;

function resultAtRecord(result: CaseResult, recordId: string) {
  const caseId = `${result.caseId}@${recordId}`;
  const [judgment] = legacyAssertionResults(
    {
      entries: [],
      outOfScope: [],
      cases: [{ caseId, requirement: requirementRecord(recordId), legacy: { caseId: result.caseId } }],
    },
    [result]
  );
  assert.ok(judgment);
  return judgment;
}

function issuanceCase(path: "device-code" | "token-redelivery" | "authorization-code") {
  const probe = LIFECYCLE_ISSUANCE_CASES.find(
    ({ caseId }) => caseId === `AS-44/D1a-no-${path}-issuance-from-restored-history`
  );
  assert.ok(probe, path);
  return probe;
}

function offlineDeployment(capabilities: LifecycleDeployment["capabilities"], open: LifecycleDeployment["open"]) {
  const deployment: LifecycleDeployment = {
    adapterId: "offline-lifecycle",
    operationSurfaces: ["Synthetic issuance path"],
    failureDomains: ["Synthetic restore"],
    storageSurfaces: [],
    ...(capabilities && { capabilities }),
    open,
  };
  return Object.assign(new SelfTestAdapter(), { lifecycleDeployment: deployment });
}

// 4c7ad87ba0 removed the shortcut that decided a declared absent path before the fixture opened: a declared absence
// is now measured on the fixture (discovery does not offer the path and the AS refuses a request on it), so a
// deployment that cannot open the fixture leaves the case Not verified and the declaration alone exempts nothing.
for (const path of ["device-code", "token-redelivery"] as const) {
  test(`a sourced absent ${path} case needs the lifecycle fixture to measure the absence, and never exempts D1a-1`, async () => {
    let opened = false;
    const target = offlineDeployment({ [path]: { supported: false, source: EVIDENCE_SOURCE } }, () => {
      opened = true;
      return Promise.resolve(null);
    });
    const run = await runCase(issuanceCase(path), makeContext(target, []));
    assert.equal(legacyOutcomeName(run.outcome), "not-verified");
    assert.equal(opened, true);
    assert.equal(run.applicability, undefined);
    const judgment = resultAtRecord(run, "D1a-1");
    assert.equal(judgment.outcome, "not-run");
    assert.match(lacking(judgment), NO_FIXTURE);
  });
}

test("a present or unsourced absent optional path, and unobserved core issuance, stay Not verified", async () => {
  for (const [path, capabilities] of [
    ["device-code", { "device-code": { supported: true, source: EVIDENCE_SOURCE } }],
    ["token-redelivery", { "token-redelivery": { supported: false, source: " " } }],
    ["authorization-code", { "device-code": { supported: false, source: EVIDENCE_SOURCE } }],
  ] as const) {
    const run = await runCase(
      issuanceCase(path),
      makeContext(
        offlineDeployment(capabilities, () => Promise.resolve(null)),
        []
      )
    );
    assert.equal(legacyOutcomeName(run.outcome), "not-verified", path);
  }
});

function separatedCase(caseId: string) {
  const probe = SEPARATED_INTROSPECTION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(probe, caseId);
  return probe;
}

const REMOTE_RECORDS = [
  ["8.3-3", "AS-9/separated-core-client-context-carries-approved-bindings"],
  ["8.3-4", "AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope"],
  ["8.3-5", "AS-9/separated-owner-context-is-grantless-and-unique"],
  ["8.3-6", "AS-9/separated-owner-context-is-grantless-and-unique"],
  ["8.15-10", EXPIRY_CASE],
  ["7.2-5", "AS-9/separated-core-client-context-carries-approved-bindings"],
] as const;

test("co-location evidence never excuses the local-equivalent duties and names the local observation still required", async () => {
  const target = Object.assign(new SelfTestAdapter(), { applicability: TOPOLOGY });
  for (const [record, caseId] of REMOTE_RECORDS) {
    const result = await runCase(separatedCase(caseId), makeContext(target, []));
    // Core 2006 and 2008 admit a local equivalent in a co-located deployment, so topology alone is neither a pass nor
    // an exemption. A case that does not cite the expressly separated condition is Not verified, naming that input.
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", record);
    const judgment = resultAtRecord(result, record);
    assert.equal(judgment.outcome, "not-run", record);
    let missingLocalInput = CLIENT_CONTEXT_INPUT;
    if (record === "8.3-4") {
      missingLocalInput = MULTI_GRANTS_INPUT;
    } else if (record === "8.3-5" || record === "8.3-6") {
      missingLocalInput = OWNER_CONTEXT_INPUT;
    }
    assert.match(lacking(judgment), missingLocalInput, record);
  }
});

test("a bare topology flag tells the operator exactly where the declaration belongs", async () => {
  const result = await runCase(separatedCase(EXPIRY_CASE), makeContext(new SelfTestAdapter(), []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.match(legacyDetail(result), TOPOLOGY_INPUT);
});

function recordedExpiry(reported: number, status = 200): SeparatedIntrospectionFixture {
  return {
    tokenExpiry: 100,
    client: {
      approved: { clientId: "synthetic-client", revision: "r1", sourceId: "urn:synthetic:source", streams: [] },
      tokenResult: { status: 200, body: {} },
      introspection: {
        status,
        body: { active: true, pdpp_token_kind: "client", exp: reported },
        request: { method: "POST", url: "https://synthetic.invalid/introspect" },
      },
    },
  };
}

test("a real observation still runs and judges the expiry value despite a contradictory manifest", async () => {
  const probe = separatedCase(EXPIRY_CASE);
  for (const [reported, expected] of [
    [100, "pass"],
    [99, "fail"],
  ] as const) {
    const standIn = new SelfTestAdapter();
    const target = Object.assign(standIn, {
      applicability: TOPOLOGY,
      // The separated observation is real for this fixture, despite the co-located manifest.
      capabilities: { ...standIn.capabilities, separatedDeployment: true },
      separatedIntrospectionFixture: () => Promise.resolve(recordedExpiry(reported)),
    });
    const result = await runCase(probe, makeContext(target, []));
    assert.equal(legacyOutcomeName(result.outcome), expected);
  }
});

test("an already captured non-decision cannot decide the expiry requirement", async () => {
  const probe = separatedCase(EXPIRY_CASE);
  for (const status of [429, 503]) {
    const standIn = new SelfTestAdapter();
    const target = Object.assign(standIn, {
      applicability: TOPOLOGY,
      // The separated observation is real for this fixture, despite the co-located manifest.
      capabilities: { ...standIn.capabilities, separatedDeployment: true },
      separatedIntrospectionFixture: () => Promise.resolve(recordedExpiry(99, status)),
    });
    const result = await runCase(probe, makeContext(target, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", String(status));
  }
});

test("the existing historical query's observed records are planned separately from its aggregate", () => {
  const probe = tokens.TOKEN_LIFECYCLE_CASES.find(
    ({ caseId }) => caseId === "AS-39/token-family-retired-public-query-only"
  );
  assert.ok(probe);
  assert.deepEqual(
    probe.requirements.map(({ id }) => id),
    ["AS-39", "7.21-6", "7-1714-0", "7-1714-3"]
  );
  const classify: unknown = Reflect.get(tokens, "retiredPublicLifecycleOutcomes");
  assert.equal(typeof classify, "function");
  if (typeof classify !== "function") {
    return;
  }
  const observed = {
    outcome: "pass",
    evidence: [{ source: "Synthetic read", observation: "The same saved grant remained readable." }],
  } as const;
  const denied = {
    outcome: "pass",
    evidence: [{ source: "Synthetic refusal", observation: "The write was refused." }],
  } as const;
  const noChange = {
    outcome: "pass",
    evidence: [{ source: "Synthetic state readback", observation: "Held-data disposition stayed unchanged." }],
  } as const;
  const clean = classify(observed, denied, noChange);
  assert.equal(legacyOutcomeName(clean.byRecord["7.21-6"].outcome), "pass");
  assert.equal(legacyOutcomeName(clean.byRecord["7-1714-3"].outcome), "pass");
  // The observed arms only; the report gates AS-39 on its component records (SUMMARY_RECORD_COMPONENTS).
  assert.equal(legacyOutcomeName(clean.byRecord["AS-39"].outcome), "pass");
  const changed = {
    outcome: "fail",
    detail: "A synthetic captured state read contradicted refusal.",
    evidence: [{ source: "Synthetic state readback", observation: "Disposition changed in the capture." }],
  } as const;
  const violated = classify(observed, denied, changed);
  assert.equal(legacyOutcomeName(violated.byRecord["7.21-6"].outcome), "pass");
  assert.equal(legacyOutcomeName(violated.byRecord["7-1714-0"].outcome), "fail");
  assert.equal(legacyOutcomeName(violated.byRecord["7-1714-3"].outcome), "fail");
  assert.equal(legacyOutcomeName(violated.byRecord["AS-39"].outcome), "fail");
});
