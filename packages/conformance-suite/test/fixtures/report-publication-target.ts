// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import type { TargetAdapter, TargetCapabilities } from "../../src/harness/adapter.ts";
import { SPEC_SOURCE } from "../../src/requirements/catalog.ts";
import { SUITE_SHA256 } from "../../src/suite-identity.ts";
import { HttpTargetAdapter } from "../../src/targets/http-target.ts";

export const SENTINELS = {
  targetId: "PDPPTEST-TARGET-ID",
  targetVersion: "PDPPTEST-TARGET-VERSION",
  endpoint: "PDPPTEST-ENDPOINT-PATH",
  body: "PDPPTEST-PERSONAL-RECORD",
  header: "PDPPTEST-RESPONSE-HEADER",
  cookie: "PDPPTEST-COOKIE",
  redirect: "PDPPTEST-SIGNED-LOCATION",
  query: "PDPPTEST-REQUEST-QUERY",
  detail: "PDPPTEST-CHALLENGE-DETAIL",
  reviewer: "PDPPTEST-REVIEWER-METADATA",
  artifact: "PDPPTEST-ARTIFACT-NAME.txt",
} as const;

const capabilities: TargetCapabilities = {
  blobs: false,
  incrementalSync: false,
  ownerTokens: false,
  refreshTokens: false,
  selfExport: false,
  separatedDeployment: false,
  singleUseGrants: false,
  views: false,
};

/** Bind inside the CLI process so the hermetic guard observes this loopback fixture. */
export default async function target(): Promise<TargetAdapter> {
  const manifest = process.env.PDPP_TEST_REVIEW_MANIFEST;
  if (!manifest) {
    throw new Error("Missing fixture manifest location.");
  }
  const syn = SENTINELS;
  const server = createServer((_request, response) => {
    response.writeHead(401, {
      "content-type": "application/json",
      "x-private-header": syn.header,
      "set-cookie": `session=${syn.cookie}`,
      location: `https://storage.example.invalid/file?sig=${syn.redirect}`,
      "www-authenticate": `Digest realm="${syn.detail}"`,
    });
    response.end(JSON.stringify({ data: [{ data: { private: syn.body } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  server.unref();
  const address = server.address();
  if (!address || typeof address !== "object") {
    throw new Error("Expected a fixture IP endpoint.");
  }
  const baseUrl = `http://127.0.0.1:${address.port}/${syn.endpoint}`;
  const deploymentManifest = '{"schema":"synthetic deployment"}\n';
  const adapterFixtureManifest = '{"schema":"synthetic adapter and fixture"}\n';
  const reviewIdentity = {
    deploymentSha256: createHash("sha256").update(deploymentManifest).digest("hex"),
    adapterFixtureSha256: createHash("sha256").update(adapterFixtureManifest).digest("hex"),
    ignoredCredentialField: syn.reviewer,
  };
  writeFileSync(join(dirname(manifest), "deployment-manifest.json"), deploymentManifest);
  writeFileSync(join(dirname(manifest), "adapter-fixture-manifest.json"), adapterFixtureManifest);

  const artifact = "Synthetic review artifact.";
  writeFileSync(join(dirname(manifest), syn.artifact), artifact);
  writeFileSync(
    manifest,
    JSON.stringify([
      {
        clauseId: "12.4-1",
        role: "resource-server",
        outcome: "pass",
        specSha256: SPEC_SOURCE.sha256,
        suiteSha256: SUITE_SHA256,
        target: { id: syn.targetId, version: syn.targetVersion, baseUrl, reviewIdentity },
        claim: syn.reviewer,
        reviewedBy: syn.reviewer,
        reviewedOn: "2026-11-30",
        evidenceFiles: [
          {
            path: syn.artifact,
            description: syn.reviewer,
            sha256: createHash("sha256").update(artifact).digest("hex"),
          },
        ],
      },
    ])
  );

  const http = new HttpTargetAdapter({
    baseUrl,
    targetId: syn.targetId,
    targetVersion: syn.targetVersion,
    queryBase: "/v1",
    reviewIdentity,
    roles: ["resource-server"],
    capabilities,
    wellKnownPath: `/.well-known/oauth-protected-resource?attachment=${syn.query}`,
    streams: [{ name: "records", fields: ["id"], primaryKey: ["id"], recordCount: 1, semantics: "append_only" }],
  });
  http.teardown = () =>
    new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  return http;
}
