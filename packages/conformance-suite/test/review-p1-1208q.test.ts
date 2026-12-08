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
// wire whether the server treated the class as unknown or as known. Only the wire decides a pass; a provenance
// label the target supplies does not.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { protectedResourceMetadataUrl } from "../src/tests/resource-family-access.ts";

const caseOf = (record: string) => {
  const found = RESOURCE_CASES.find(({ requirements }) => requirements.some(({ id }) => id === record));
  assert.ok(found, record);
  return found;
};

async function judge(record: string, fault?: ResourceFault) {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const results = await runFamilyAssertions(caseOf(record), { families: { resources: peer } });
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

test("RS-17 passes on a refusal of the unrecognized kind, fails the known path, and does not pass a served read", async () => {
  assert.equal((await judge("RS-17")).outcome, "pass");
  assert.equal((await judge("RS-17", "RS-17")).outcome, "fail");
  const served = await judge("RS-17", "serves-unknown-kind-labelled-unknown");
  assert.equal(served.outcome, "not-verified", JSON.stringify(served));
  assert.ok(
    served.outcome === "not-verified" && served.missingInput.includes("named resource-server decision artefact"),
    JSON.stringify(served)
  );
});
