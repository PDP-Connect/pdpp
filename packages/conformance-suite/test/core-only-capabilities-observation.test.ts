// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";

import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

test("capabilities on an independently established Core-only resource is a decided failure", async (t) => {
  const caseUnderTest = FAMILY_CASES.resources?.find(
    ({ caseId }) => caseId === "8.L2056a/core-only-metadata-omits-capabilities"
  );
  assert.ok(caseUnderTest);

  let origin = "";
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/.well-known/oauth-protected-resource") {
      response.end(JSON.stringify({
        resource: origin,
        authorization_servers: [origin],
        capabilities: { "unexpected-capability": true },
      }));
    } else {
      response.end(JSON.stringify({ issuer: origin }));
    }
  });
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;

  // Synthetic suite-oracle fixture. The provisioned profile inventory and
  // published metadata represent separate inputs; this is not product evidence.
  const resources = {
    kind: "resources",
    queryBase: origin,
    resource: origin,
    openExtensionDeployment: async () => ({ family: resources, installedProfiles: [], close: async () => {} }),
  } as unknown as ResourcesFamily;
  const result = await runFamilyAssertions(caseUnderTest, { families: { resources } });
  assert.equal(result[0]?.outcome, "fail", JSON.stringify(result));
});

test("publishing capabilities excuses the Core-only rule only where the kit declares extensions", async (t) => {
  const caseUnderTest = FAMILY_CASES.resources?.find(
    ({ caseId }) => caseId === "8.L2056a/core-only-metadata-omits-capabilities"
  );
  assert.ok(caseUnderTest);
  let origin = "";
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ resource: origin, authorization_servers: [origin], capabilities: { "unexpected-capability": true } }));
  });
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  const judge = async (stated: Partial<ResourcesFamily>) => {
    const resources = { kind: "resources", queryBase: origin, resource: origin, ...stated } as unknown as ResourcesFamily;
    return (await runFamilyAssertions(caseUnderTest, { families: { resources } }))[0];
  };

  // Publishing the member does not show that an extension is implemented: a server with none publishes it in breach.
  const undeclared = await judge({});
  assert.equal(undeclared?.outcome, "not-run", JSON.stringify(undeclared));
  assert.equal((await judge({ implementsExtensions: true }))?.outcome, "not-applicable");
});
