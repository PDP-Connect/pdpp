// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RECORD_CONTEXT_CASES } from "../src/tests/record-context.ts";
import { SEPARATED_HANDLE_CASE } from "../src/tests/resource-family-introspection.ts";
import { SEPARATED_RESOURCE_CASES } from "../src/tests/resource-family-separated.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const jwt = SEPARATED_RESOURCE_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2018c"));
assert.ok(jwt);
const runJwt = async (resources: ResourcesFamily) =>
  (await runFamilyAssertions(jwt, { families: { resources } })).at(0);

test("an issued signed access token with no exp can still establish revocation by active introspection", async (t) => {
  const resources = await startResourceStandIn(undefined, undefined, { omitSignedTokenExpiry: true });
  t.after(resources.close);
  const result = await runJwt(resources);
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});

test("an opaque declaration plus an unclassified token is not applicability evidence", async (t) => {
  const resources = await startResourceStandIn();
  t.after(resources.close);
  const open = resources.openSeparatedResources;
  assert.ok(open);
  const normal = await open();
  const result = await runJwt({
    ...resources,
    openSeparatedResources: () => Promise.resolve({ ...normal, clientTokenFormat: "opaque" }),
    grant: async (selection) => ({
      ...(await resources.grant(selection)),
      // An unclassified five-part fixture label, never installed as a bearer at the peer.
      token: "unclassified.token.with.five.parts",
    }),
  });
  assert.equal(legacyOutcomeName(result?.outcome), "not-verified", JSON.stringify(result));
});

test("an unavailable owner control does not erase the completed client binding observation", async (t) => {
  const resources = await startResourceStandIn();
  t.after(resources.close);
  const { ownerToken: _absent, ...withoutOwner } = resources;
  const results = await runFamilyAssertions(SEPARATED_HANDLE_CASE, { families: { resources: withoutOwner } });
  const byId = (id: string) => results.find(({ caseId }) => caseId.endsWith(`@${id}`));
  assert.equal(byId("8.3-17a")?.outcome, "pass", JSON.stringify(results));
  assert.equal(legacyOutcomeName(byId("8.L2014c")?.outcome), "not-verified", JSON.stringify(results));
});

test("page order is independent of the 4.7-23 grant and request-fields verdict", async (t) => {
  const subject = new SelfTestAdapter(undefined, new Set(["accept-order-mismatched-cursor"]));
  t.after(() => subject.teardown());
  const { streams } = await subject.setup();
  const caseId = "RS-21/client-page-cursor-binds-grant-stream-fields-and-order";
  const probe = RECORD_CONTEXT_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(probe);
  const observed = await runCase(probe, makeContext(subject, streams));
  assert.equal(observed.outcome, "fail", JSON.stringify(observed).slice(0, 800));
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const row = legacyAssertionResults(plan, [observed]).find((entry) => entry.caseId === `${caseId}@4.7-23`);
  assert.equal(row?.outcome, "pass", JSON.stringify(row));
});
