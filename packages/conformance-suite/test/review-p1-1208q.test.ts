// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proofs for two verdicts that could pass while Core was broken.
//
// Core 2038: a resource server that serves several sources publishes one metadata document per resource
// identifier rather than one document listing them. The fault serves one combined document, with the correct
// `resource` member, at every metadata URL. Only 8.L2038b may turn red (the full resource family runs in
// resource-family.test.ts); a sibling metadata record stays green.
//
// Core 2596 (RS-17): a resource server does not interpret an unrecognized grant `source.kind` as a known
// provenance class. Core requires no refusal, so a served read of the unrecognized kind looks the same on the
// wire whether the server treated the class as unknown or as known. The server's own decision record for the
// read decides it; without one, only a refusal does.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { protectedResourceMetadataUrl } from "../src/tests/resource-family-access.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const caseOf = (record: string) => {
  const found = RESOURCE_CASES.find(({ requirements }) => requirements.some(({ id }) => id === record));
  assert.ok(found, record);
  return found;
};

async function judge(record: string, fault?: ResourceFault) {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const results = await runLegacyFamilyAssertions(caseOf(record), { families: { resources: peer } });
    const result = results.find(({ caseId }) => caseId.includes(record)) ?? results[0];
    assert.ok(result, record);
    return result;
  } finally {
    await peer.close();
  }
}

test("metadata-lists-every-source serves each correct `resource` member and still lists every source", async () => {
  const peer = await startResourceStandIn();
  try {
    peer.fault("metadata-lists-every-source");
    const opened = await peer.openProtectedSources?.();
    assert.ok(opened);
    try {
      const documents = await Promise.all(
        opened.sources.map(async ({ resource }) => {
          const url = protectedResourceMetadataUrl(resource);
          return {
            resource,
            document: (await (await fetch(url)).json()) as { resource?: string; resources?: string[] },
          };
        })
      );
      for (const { resource, document } of documents) {
        assert.equal(document.resource, resource);
        assert.deepEqual(
          document.resources,
          opened.sources.map((source) => source.resource)
        );
      }
    } finally {
      await opened.close();
    }
  } finally {
    await peer.close();
  }
});

test("8.L2038b fails one combined metadata document and passes one document per resource identifier", async () => {
  assert.equal((await judge("8.L2038b")).outcome, "pass");
  const faulty = await judge("8.L2038b", "metadata-lists-every-source");
  assert.equal(faulty.outcome, "fail", JSON.stringify(faulty));
  // The sibling metadata record reads the same documents and stays green.
  assert.equal((await judge("RS-16a", "metadata-lists-every-source")).outcome, "pass");
});

test("RS-17 is decided by a refusal or by the server's own decision record, and a served read without one names it", async () => {
  assert.equal((await judge("RS-17")).outcome, "pass");
  assert.equal((await judge("RS-17", "RS-17")).outcome, "fail");
  // The server serves the unrecognized kind and records that it applied the unknown class: Core 2596 is met.
  const labelled = await judge("RS-17", "serves-unknown-kind-labelled-unknown");
  assert.equal(labelled.outcome, "pass", JSON.stringify(labelled));
  // The same served read with no decision record: the wire cannot tell unknown from known, so the record is named.
  const served = await judge("RS-17", "serves-unknown-kind-without-decision-record");
  assert.equal(served.outcome, "not-verified", JSON.stringify(served));
  assert.ok(
    served.outcome === "not-verified" && served.missingInput.includes("decision record of the provenance class"),
    JSON.stringify(served)
  );
});

test("8.L2038b measures a one-identifier deployment from two served sources' tokenless challenges, with no control", async () => {
  const peer = await startResourceStandIn();
  try {
    const stream = encodeURIComponent(peer.fixture.cast.streams.primary);
    const family = {
      kind: peer.kind,
      limits: peer.limits,
      queryBase: peer.queryBase,
      resource: peer.resource,
      protectedUrl: peer.protectedUrl,
      fixture: peer.fixture,
      grant: peer.grant,
      servedSourceProbes: async () => [
        { sourceId: "https://connector.example.test/first", path: `/streams/${stream}/records`, query: { source: "first" } },
        { sourceId: "https://connector.example.test/second", path: `/streams/${stream}/records`, query: { source: "second" } },
      ],
    };
    const results = await runLegacyFamilyAssertions(caseOf("8.L2038b"), { families: { resources: family } });
    const result = results.find(({ caseId }) => caseId.includes("8.L2038b")) ?? results[0];
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
    // One served source is not several: the condition is absent, so the measure has nothing to compare.
    const single = await runLegacyFamilyAssertions(caseOf("8.L2038b"), {
      families: {
        resources: { ...family, servedSourceProbes: async () => [(await family.servedSourceProbes())[0]!] },
      },
    });
    assert.notEqual(single[0]?.outcome, "pass", JSON.stringify(single[0]));
  } finally {
    await peer.close();
  }
});
