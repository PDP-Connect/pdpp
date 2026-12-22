// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { unreadableApprovalStreamRows } from "../src/tests/consent-artifact.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { cacheLapse, RESOURCE_GRANT_METADATA_CASES } from "../src/tests/resource-family-separated.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("unrecognized approval stream row keys are missing review evidence", () => {
  assert.equal(unreadableApprovalStreamRows([{ stream_name: "orders" }], { stream_name: "orders" }), true);
  assert.equal(unreadableApprovalStreamRows([{ name: "orders", fields: [] }], { name: "orders", fields: [] }), true);
  assert.equal(unreadableApprovalStreamRows([{ name: "orders", required_fields: [] }], { name: "orders", required_fields: [] }), false);
  assert.equal(unreadableApprovalStreamRows([{ name: "orders", requiredFields: [] }], { name: "orders", requiredFields: [] }), false);
});

// The stand-in caches introspection for 1 s here, so the preset case waits 1.5 s for the cache to lapse, not 63 s.
const SHORT_CACHE_SECONDS = 1;
cacheLapse.seconds = 1.5;
const MISSING_AS_INPUT = /nullable .* field|classified client registration inventory/u;
const MISSING_RS_INPUT = /preset change shown in effect|attach an unrecognized URI/u;

for (const [id, sibling] of [
  ["5.6-13", "5.R879-1"],
  ["6.R1041-1", "7-1692-0"],
] as const) {
  test(`${id} decides the captured owner or discovery exchange`, async () => {
    const find = (record: string) => {
      const scenario = AUTHORIZATION_CASES.find(({ requirements }) =>
        requirements.some((requirement) => requirement.id === record)
      );
      // The lifecycle discovery case is registered on its own family, which needs no owner review.
      const registered = [...(FAMILY_CASES.authorization ?? []), ...(FAMILY_CASES.authorizationDiscovery ?? [])];
      assert.ok(scenario && registered.some(({ caseId }) => caseId === scenario.caseId));
      return scenario;
    };
    const peer = createAuthorizationStandIn();
    const probe = find(id);
    const check = async (scenario = probe, authorization = peer) => {
      const results = await runLegacyFamilyAssertions(scenario, { families: { authorization } });
      return results.find(({ caseId }) => caseId.endsWith(`@${id}`)) ?? results[0];
    };
    const clean = await check();
    assert.equal(clean?.outcome, "pass", JSON.stringify(clean));

    peer.fault(id);
    const broken = await check();
    assert.equal(broken?.outcome, "fail", JSON.stringify(broken));
    const siblingResults = await runLegacyFamilyAssertions(find(sibling), { families: { authorization: peer } });
    const other = siblingResults.find(({ caseId }) => caseId.endsWith(`@${sibling}`)) ?? siblingResults[0];
    assert.equal(other?.outcome, "pass", JSON.stringify(other));

    const { publicRegistrationInventory: _inventory, ...absent } = createAuthorizationStandIn();
    const { declareNullableConsentTime: _declaration, ...controls } = absent.controls;
    const missing = await check(probe, { ...absent, controls });
    assert.equal(missing?.outcome, "not-verified", JSON.stringify(missing));
    assert.equal(missing.cause, "target");
    assert.match(missing.missingInput, MISSING_AS_INPUT);
  });
}

const [preset, extension] = RESOURCE_GRANT_METADATA_CASES;
for (const [probe, sibling, fault] of [
  [preset, extension, "resolve-live-preset"],
  [extension, preset, "interpret-unknown-extension"],
] as const) {
  test(`${probe.caseId} reports only the altered read`, async (t) => {
    assert.ok(FAMILY_CASES.resources?.includes(probe));
    const clean = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: SHORT_CACHE_SECONDS });
    t.after(clean.close);
    const run = (scenario = probe, resources = clean) =>
      runLegacyFamilyAssertions(scenario, { families: { resources } });
    const [passing] = await run();
    assert.equal(passing?.outcome, "pass", JSON.stringify(passing));
    assert.ok(
      passing.testedOn?.some(({ exchanges }) => exchanges.length > 0),
      JSON.stringify(passing)
    );

    const broken = await startResourceStandIn(undefined, undefined, {
      positiveCacheSeconds: SHORT_CACHE_SECONDS,
      separated: fault,
    });
    t.after(broken.close);
    const [failed] = await run(probe, broken);
    assert.equal(failed?.outcome, "fail", JSON.stringify(failed));
    const [other] = await run(sibling, broken);
    assert.equal(other?.outcome, "pass", JSON.stringify(other));

    const open = clean.openSeparatedResources;
    assert.ok(open);
    const absent = {
      ...clean,
      async openSeparatedResources() {
        const { publishPreset: _preset, presentUnknownExtension: _extension, ...facet } = await open();
        return facet;
      },
    };
    const [missing] = await runLegacyFamilyAssertions(probe, { families: { resources: absent } });
    assert.equal(missing?.outcome, "not-verified", JSON.stringify(missing));
    assert.equal(missing.cause, "target");
    assert.match(missing.missingInput, MISSING_RS_INPUT);
  });
}

// A co-located deployment has no introspection facet: it supplies the two preset controls on the family, and the case
// judges the read from the issued grant record and the read's own projection (Core 1387, 1407, 1317).
test(`${preset.caseId} judges a co-located deployment from family preset controls`, async (t) => {
  const colocated = async (separated?: "resolve-live-preset") => {
    const peer = await startResourceStandIn(undefined, undefined, {
      positiveCacheSeconds: SHORT_CACHE_SECONDS,
      ...(separated && { separated }),
    });
    t.after(peer.close);
    const facet = await peer.openSeparatedResources?.();
    assert.ok(facet?.publishPreset && facet.grantFromPreset);
    const { openSeparatedResources: _fixture, ...rest }: ResourcesFamily = peer;
    return {
      ...rest,
      resourceTopology: "co-located" as const,
      publishPreset: facet.publishPreset,
      grantFromPreset: facet.grantFromPreset,
    };
  };
  const run = async (resources: ResourcesFamily) => {
    const [result] = await runLegacyFamilyAssertions(preset, { families: { resources } });
    return result;
  };

  const passing = await run(await colocated());
  assert.equal(passing?.outcome, "pass", JSON.stringify(passing));
  assert.ok(
    passing.testedOn?.some(({ exchanges }) => exchanges.length > 0),
    JSON.stringify(passing)
  );

  const failed = await run(await colocated("resolve-live-preset"));
  assert.equal(failed?.outcome, "fail", JSON.stringify(failed));

  const { publishPreset: _publish, ...withoutPublish } = await colocated();
  const missing = await run(withoutPublish);
  assert.equal(missing?.outcome, "not-verified", JSON.stringify(missing));
  assert.equal(missing.cause, "target");
  assert.match(missing.missingInput, MISSING_RS_INPUT);
});

test("6.R1041-1 is Not applicable when issuer metadata advertises no public pre-registration and publishes no entry", async () => {
  const scenario = AUTHORIZATION_CASES.find(({ requirements }) =>
    requirements.some((requirement) => requirement.id === "6.R1041-1")
  );
  assert.ok(scenario);
  const peer = createAuthorizationStandIn();
  const { publicRegistrationInventory: _inventory, ...bare } = peer;
  const stripped = {
    ...bare,
    request: async (request: Request) => {
      const response = await peer.request(request);
      if (request.url !== peer.metadataUrl) {
        return response;
      }
      const {
        pdpp_registration_modes_supported: _modes,
        pdpp_pre_registered_public_clients: _entries,
        ...rest
      } = (await response.json()) as Record<string, unknown>;
      return Response.json(rest, { status: response.status });
    },
  };
  const [result] = await runLegacyFamilyAssertions(scenario, { families: { authorization: stripped } });
  assert.equal(result?.outcome, "not-applicable", JSON.stringify(result));
});

test("an empty pre-registered public client list is the same absence: 6.R1041-1 is Not applicable when issuer metadata advertises no public pre-registration and publishes no entry", async () => {
  const scenario = AUTHORIZATION_CASES.find(({ requirements }) =>
    requirements.some((requirement) => requirement.id === "6.R1041-1")
  );
  assert.ok(scenario);
  const peer = createAuthorizationStandIn();
  const { publicRegistrationInventory: _inventory, ...bare } = peer;
  const stripped = {
    ...bare,
    request: async (request: Request) => {
      const response = await peer.request(request);
      if (request.url !== peer.metadataUrl) {
        return response;
      }
      const {
        pdpp_registration_modes_supported: _modes,
        pdpp_pre_registered_public_clients: _entries,
        ...rest
      } = (await response.json()) as Record<string, unknown>;
      return Response.json({ ...rest, pdpp_pre_registered_public_clients: [] }, { status: response.status });
    },
  };
  const [result] = await runLegacyFamilyAssertions(scenario, { families: { authorization: stripped } });
  assert.equal(result?.outcome, "not-applicable", JSON.stringify(result));
});

test("6.R1041-1 passes an entry with an extra non-secret member and still fails one missing a named member", async () => {
  const scenario = AUTHORIZATION_CASES.find(({ requirements }) =>
    requirements.some((requirement) => requirement.id === "6.R1041-1")
  );
  assert.ok(scenario);
  const peer = createAuthorizationStandIn();
  const withEntries = (change: (entry: Record<string, unknown>) => Record<string, unknown>) => ({
    ...peer,
    request: async (request: Request) => {
      const response = await peer.request(request);
      if (request.url !== peer.metadataUrl) {
        return response;
      }
      const body = (await response.json()) as { pdpp_pre_registered_public_clients: Record<string, unknown>[] };
      return Response.json(
        { ...body, pdpp_pre_registered_public_clients: body.pdpp_pre_registered_public_clients.map(change) },
        { status: response.status }
      );
    },
  });
  const outcome = async (authorization: ReturnType<typeof withEntries>) => {
    const results = await runLegacyFamilyAssertions(scenario, { families: { authorization } });
    return (results.find(({ caseId }) => caseId.endsWith("@6.R1041-1")) ?? results[0])?.outcome;
  };
  assert.equal(await outcome(withEntries((entry) => ({ ...entry, logo_uri: "https://client.example/logo.png" }))), "pass");
  assert.equal(
    await outcome(withEntries(({ client_name: _name, ...entry }) => entry)),
    "fail"
  );
});
