// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The authorization-server metadata records that the one metadata exchange (the detail-metadata case, AS-33) decides:
// the lifecycle endpoint (7-1692-0), the published UI languages (6.5-2) and the advertised release permissions (O7-2).
// Each record has its own seeded fault, and each fault flips only the record it names.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const RECORDS = ["7-1692-0", "6.5-2", "O7-2"] as const;

const detailMetadata = () => {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-33/"));
  assert.ok(testCase, "the detail-metadata case is registered");
  return testCase;
};

/** The outcome of each record the detail-metadata case reports, keyed by record id. */
async function outcomesOf(family: AuthorizationFamily) {
  const results = await runFamilyAssertions(detailMetadata(), { families: { authorization: family } });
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
    assert.equal(outcomes.get(record)?.outcome, "pass", `${record}: ${JSON.stringify(outcomes.get(record))}`);
  }
});

// Each seeded fault breaks the one record it is named for; the two neighbouring metadata records must still pass.
for (const record of RECORDS) {
  test(`the ${record} fault fails ${record} and leaves its neighbours passing`, async () => {
    const stand = createAuthorizationStandIn();
    stand.fault(record);
    const outcomes = await outcomesOf(stand);
    assert.equal(outcomes.get(record)?.outcome, "fail", `${record}: ${JSON.stringify(outcomes.get(record))}`);
    for (const neighbour of RECORDS.filter((other) => other !== record)) {
      assert.equal(outcomes.get(neighbour)?.outcome, "pass", `${neighbour} under the ${record} fault`);
    }
  });
}

test("an AS that publishes no ui_locales_supported is Not verified for 6.5-2, not failed or passed", async () => {
  const outcomes = await outcomesOf(metadataWithout("ui_locales_supported"));
  const result = outcomes.get("6.5-2");
  assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
});

test("an AS that publishes no pdpp_grant_lifecycle_endpoint fails 7-1692-0", async () => {
  const outcomes = await outcomesOf(metadataWithout("pdpp_grant_lifecycle_endpoint"));
  assert.equal(outcomes.get("7-1692-0")?.outcome, "fail");
});
