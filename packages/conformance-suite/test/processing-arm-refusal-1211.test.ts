// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Core 7.15-14 and 7.18-27: a server whose metadata advertises no processing permission is read as having no
// processing arm only when it also refuses a request for an unregistered processing permission. The metadata alone
// is a claim, so it must not let the ordinary arm decide the whole record.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { processingArmVerdict } from "../src/tests/processing-arm.ts";

async function withMetadata<T>(run: (url: string) => Promise<T>): Promise<T> {
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ issuer: "https://as.invalid", pdpp_processing_permissions_supported: [] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as { port: number };
    return await run(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`);
  } finally {
    server.close();
  }
}

const fixtureWith = (
  metadataUrl: string,
  authorizeDetails?: LifecycleFixture["authorizeDetails"]
): LifecycleFixture =>
  ({ metadataUrl, authorizeDetails, ordinaryDetail: { type: "pdpp:read" } }) as unknown as LifecycleFixture;

test("metadata with no processing permission, and no refusal probe, leaves the arm Not run", async () => {
  await withMetadata(async (url) => {
    const verdict = await processingArmVerdict({ ...fixtureWith(url), authorizeDetails: undefined } as unknown as LifecycleFixture);
    assert.equal(verdict?.outcome, "not-run");
  });
});

test("a server that answers an unregistered processing permission with a credential is not read as having no arm", async () => {
  await withMetadata(async (url) => {
    const verdict = await processingArmVerdict(
      fixtureWith(url, async () => ({ status: 200, body: { access_token: "t" } }))
    );
    assert.equal(verdict?.outcome, "not-run");
  });
});

test("the arm is read as not applicable only after the measured invalid_authorization_details refusal", async () => {
  await withMetadata(async (url) => {
    const seen: unknown[] = [];
    const verdict = await processingArmVerdict(
      fixtureWith(url, async (details) => {
        seen.push(details);
        return { status: 400, body: { error: "invalid_authorization_details" } };
      })
    );
    assert.equal(verdict, undefined);
    assert.equal(seen.length, 1);
    assert.deepEqual((seen[0] as Record<string, unknown>[])[0]?.processing_permissions, [
      "https://conformance.invalid/processing/unregistered",
    ]);
  });
});
