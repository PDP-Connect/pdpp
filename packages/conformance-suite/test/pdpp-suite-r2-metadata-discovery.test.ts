// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The authorization-server metadata records that the one metadata exchange (the detail-metadata case, AS-33) decides:
// the lifecycle endpoint (7-1692-0), the published UI languages (6.5-2) and the advertised release permissions (O7-2).
// Each record has its own seeded fault, and each fault flips only the record it names.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { legacyOutcomeName, runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const RECORDS = ["7-1692-0", "6.5-2", "O7-2"] as const;

const detailMetadata = () => {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-33/"));
  assert.ok(testCase, "the detail-metadata case is registered");
  return testCase;
};

/** The outcome of each record the detail-metadata case reports, keyed by record id. */
async function outcomesOf(family: AuthorizationFamily) {
  const results = await runLegacyFamilyAssertions(detailMetadata(), { families: { authorization: family } });
  return new Map(results.map((result) => [result.caseId.split("@").at(-1), result]));
}

/** The stand-in with one member removed from its metadata document, the way a server without it would answer. */
function metadataWithout(member: string): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (request.url !== base.metadataUrl) {
        return response;
      }
      const document = (await response.json()) as Record<string, unknown>;
      delete document[member];
      return new Response(JSON.stringify(document), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  };
}

test("the detail-metadata case cites each metadata record this group closes", () => {
  const cited = detailMetadata().requirements.map(({ id }) => id);
  for (const record of RECORDS) {
    assert.ok(cited.includes(record), `${record} is cited by the detail-metadata case`);
  }
});

test("each metadata record passes on the conforming stand-in", async () => {
  const outcomes = await outcomesOf(createAuthorizationStandIn());
  for (const record of RECORDS) {
    assert.equal(
      legacyOutcomeName(outcomes.get(record)?.outcome),
      "pass",
      `${record}: ${JSON.stringify(outcomes.get(record))}`
    );
  }
});

// Each seeded fault breaks the one record it is named for; the two neighbouring metadata records must still pass.
for (const record of RECORDS) {
  test(`the ${record} fault fails ${record} and leaves its neighbours passing`, async () => {
    const stand = createAuthorizationStandIn();
    stand.fault(record);
    const outcomes = await outcomesOf(stand);
    assert.equal(
      legacyOutcomeName(outcomes.get(record)?.outcome),
      "fail",
      `${record}: ${JSON.stringify(outcomes.get(record))}`
    );
    for (const neighbour of RECORDS.filter((other) => other !== record)) {
      assert.equal(
        legacyOutcomeName(outcomes.get(neighbour)?.outcome),
        "pass",
        `${neighbour} under the ${record} fault`
      );
    }
  });
}

test("an AS that publishes no ui_locales_supported is Not verified for 6.5-2, not failed or passed", async () => {
  const outcomes = await outcomesOf(metadataWithout("ui_locales_supported"));
  const result = outcomes.get("6.5-2");
  assert.equal(legacyOutcomeName(result?.outcome), "not-verified", JSON.stringify(result));
});

test("an AS that publishes no pdpp_grant_lifecycle_endpoint fails 7-1692-0", async () => {
  const outcomes = await outcomesOf(metadataWithout("pdpp_grant_lifecycle_endpoint"));
  assert.equal(legacyOutcomeName(outcomes.get("7-1692-0")?.outcome), "fail");
});

test("public-client discovery judges only the issuer's own metadata and requires complete client entries", async () => {
  const testCase = AUTHORIZATION_SERVER_CASES.find(({ caseId }) =>
    caseId.endsWith("/pre-registered-public-clients-carry-no-private-state")
  );
  assert.ok(testCase);
  const issuer = "https://authority.invalid/tenant";
  const adapter = Object.defineProperty(new SelfTestAdapter(), "authorizationServerUrl", { value: issuer });
  const originalFetch = globalThis.fetch;
  let pathMetadata: object | undefined;
  const modes = { pdpp_registration_modes_supported: ["pre_registered_public"] };
  const goodEntry = { client_id: "fixture", client_name: "Fixture", token_endpoint_auth_method: "none" };
  globalThis.fetch = (input, init) => {
    const url = new URL(new Request(input, init).url);
    if (url.pathname.endsWith("/tenant")) {
      return Promise.resolve(pathMetadata ? Response.json(pathMetadata) : new Response(null, { status: 404 }));
    }
    return Promise.resolve(Response.json({ ...modes, pdpp_pre_registered_public_clients: [{ private_state: true }] }));
  };
  try {
    const run = () => runCase(testCase, makeContext(adapter, []));
    const bareFallback = legacyOutcomeName((await run()).outcome);
    pathMetadata = { ...modes, issuer: "https://authority.invalid", pdpp_pre_registered_public_clients: [goodEntry] };
    const differentIssuer = legacyOutcomeName((await run()).outcome);
    pathMetadata = { ...modes, issuer, pdpp_pre_registered_public_clients: [{}] };
    const incompleteClient = legacyOutcomeName((await run()).outcome);
    pathMetadata = { ...modes, issuer, pdpp_pre_registered_public_clients: [goodEntry] };
    const completeClient = legacyOutcomeName((await run()).outcome);
    assert.deepEqual(
      { bareFallback, differentIssuer, incompleteClient, completeClient },
      {
        bareFallback: "not-verified",
        differentIssuer: "not-verified",
        incompleteClient: "fail",
        completeClient: "pass",
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("public-client discovery cannot attribute metadata without an issuer even at the root", async (t) => {
  const probe = AUTHORIZATION_SERVER_CASES.find(({ caseId }) =>
    caseId.endsWith("/pre-registered-public-clients-carry-no-private-state")
  );
  assert.ok(probe);
  const adapter = Object.defineProperty(new SelfTestAdapter(), "authorizationServerUrl", {
    value: "https://authority.invalid",
  });
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(
      Response.json({
        pdpp_registration_modes_supported: ["pre_registered_public"],
        pdpp_pre_registered_public_clients: [
          {
            client_id: "fixture",
            client_name: "Fixture",
            token_endpoint_auth_method: "none",
          },
        ],
      })
    )
  );
  assert.equal(legacyOutcomeName((await runCase(probe, makeContext(adapter, []))).outcome), "not-verified");
});
