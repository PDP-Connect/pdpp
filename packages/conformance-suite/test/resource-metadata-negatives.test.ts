// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resource-metadata negatives: a header-only confirmation is not an observation of a served response.

import assert from "node:assert/strict";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { RESOURCE_METADATA_CASES } from "../src/tests/resource-metadata.ts";

async function runMetadataCase(caseId: string) {
  const found = RESOURCE_METADATA_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  const adapter = new ReferenceTargetAdapter();
  const { streams } = await adapter.setup();
  try {
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

const VERSION_CASE = "RS-11/exact-version-and-response-confirmation-variants";

it("RS-11 passes on the clean reference target", async () => {
  const result = await runMetadataCase(VERSION_CASE);
  assert.equal(result.outcome, "pass", result.detail ?? "");
});

for (const status of [404, 405, 500]) {
  // Core 2486 puts PDPP-Version on error responses too, and Core requires HEAD only for blobs (2380), so a
  // failed HEAD on the records endpoint that carries the header breaks no rule: it leaves the HEAD leg unconfirmed.
  it(`RS-11 does not pass a HEAD that answers ${status} with the selected version header and no body`, async (t) => {
    const send = globalThis.fetch;
    t.mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => {
      if (args[1]?.method === "HEAD") {
        return Promise.resolve(new Response(null, { status, headers: { "PDPP-Version": "0.1" } }));
      }
      return send(...args);
    });
    const result = await runMetadataCase(VERSION_CASE);
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
}
