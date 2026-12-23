// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A kit that names the owner's retained consent record (`grantConsent`) lets the suite read what an approval kept: the
// declaration snapshot the grant recorded, its review digest and the display values.
//
// Protected risk: reading the record with the default source's credential, or reading the version the review showed from
// the grant's own record, which would make the snapshot comparison agree with itself.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { authorizationFamilyFromKit } from "../src/harness/families/authorization-from-kit.ts";
import type { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";

describe("the retained consent record read through the kit's grantConsent route", () => {
  it("reads the declaration snapshot and display values for the grant, with the credential of the source named", async () => {
    const seen: string[] = [];
    const server = createServer((request, response) => {
      seen.push(`${request.url} ${request.headers["x-source"] ?? ""}`);
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          grant_id: "grt_1",
          display_values: [{ id: "display.name", value: "Notes", language: "en" }],
          evidence: { review_digest: "d-1", declaration: { source_id: "src", version: "v7", digest: "e".repeat(64) } },
        })
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const run: KitRun = {
        bases: { as: origin, rs: origin },
        multiInstance: false,
        parameters: {
          authorizationEntry: { flow: "pushed-authorization-request", pkce: true },
          routes: { grantConsent: { method: "GET", url: "{as}/consent?grant_id={grantId}", as: "none", headers: { "x-source": "{sourceAlias?}" } } },
        },
        secrets: {},
      };
      const journey = {
        client: () => ({ id: "client", redirectUri: "http://127.0.0.1:1/callback" }),
        authorizationEndpoint: () => `${origin}/authorize`,
        signedInOwner: () => Promise.resolve(undefined),
      } as unknown as AuthorizationJourney;
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${origin}/meta`, run });
      const found = await family.declarationSnapshots?.("grt_1", "d-1");
      assert.deepEqual(found?.grant, { sourceId: "src", version: "v7", digest: "e".repeat(64), reviewDigest: "d-1" });
      assert.equal(found?.resolution.version, null, "no review was read, so the version the owner was shown stays unobserved");
      assert.equal(seen.length, 1);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it("offers no snapshot read when the kit names no retained record route", () => {
    const journey = {
      client: () => ({ id: "client", redirectUri: "http://127.0.0.1:1/callback" }),
      authorizationEndpoint: () => "http://127.0.0.1:1/authorize",
    } as unknown as AuthorizationJourney;
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/meta" });
    assert.equal(family.declarationSnapshots, undefined);
  });
});
