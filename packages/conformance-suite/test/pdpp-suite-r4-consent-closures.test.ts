// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Records 7.2-10, 7.2-16 and 7.3-4: each is decided by a family case, passed by the clean stand-in, failed by a seeded
// fault on that duty alone, and left Not verified (target-caused, naming the input) when the target lacks the input.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationFault } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const caseNamed = (prefix: string) => {
  const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(`${prefix}/`));
  assert.ok(found, prefix);
  return found;
};

function standIn(fault?: AuthorizationFault, supportsProcessingPermission = false): AuthorizationFamily {
  const family = createAuthorizationStandIn(undefined, {
    supportsProcessingPermission,
    // The grant's expiry is the AS's own policy, so the expiry records have one to compare.
    policyExpiry: true,
    offersOwnerExpiry: false,
  });
  family.fault(fault);
  return family;
}

/** Each cited record's outcome, keyed by record id (a case that cites one record is keyed by its case id). */
async function outcomes(prefix: string, family: AuthorizationFamily) {
  const results = await runLegacyFamilyAssertions(caseNamed(prefix), { families: { authorization: family } });
  return Object.fromEntries(
    results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result] as const)
  );
}

const RS_OBSERVATION = /Authenticated RS grant observation/u;
const GRANT_EXPIRY = /grant expiry/u;
const CLAIMS_CASE = "AS-7a";
const SIBLINGS = ["AS-7a", "AS-7b", "6.R1053-1", "6.R1053-2", "7.2-9"] as const;

test("7.2-10 passes on the clean stand-in", async () => {
  const out = await outcomes(CLAIMS_CASE, standIn());
  assert.equal(out["7.2-10"]?.outcome, "pass", JSON.stringify(out["7.2-10"]));
});

test("a review revision that does not move with the claims fails 7.2-10 and no sibling record", async () => {
  const out = await outcomes(CLAIMS_CASE, standIn("7.2-10"));
  assert.equal(out["7.2-10"]?.outcome, "fail", JSON.stringify(out["7.2-10"]));
  for (const id of SIBLINGS) {
    assert.equal(out[id]?.outcome, "pass", `${id}: ${JSON.stringify(out[id])}`);
  }
});

test("an approval artifact that drops the reviewed claims fails 7.2-10 beside its own fault record", async () => {
  const out = await outcomes(CLAIMS_CASE, standIn("6.R1053-1"));
  assert.equal(out["7.2-10"]?.outcome, "fail", JSON.stringify(out["7.2-10"]));
});

const DISPLAY_CASE = "7.2-16";

test("7.2-16 passes on the clean stand-in", async () => {
  const out = await outcomes(DISPLAY_CASE, standIn());
  assert.equal(Object.values(out)[0]?.outcome, "pass", JSON.stringify(out));
});

test("a grant that carries the bound display text fails 7.2-16", async () => {
  const out = await outcomes(DISPLAY_CASE, standIn("7.2-16"));
  assert.equal(Object.values(out)[0]?.outcome, "fail", JSON.stringify(out));
});

test("a grant that carries the reviewed claims fails 7.2-16", async () => {
  const out = await outcomes(DISPLAY_CASE, standIn("AS-3a"));
  assert.equal(Object.values(out)[0]?.outcome, "fail", JSON.stringify(out));
});

test("7.2-16 is Not verified, naming the RS observation, when the target offers none", async () => {
  const base = standIn();
  const { introspect: _introspect, ...withoutObservation } = base;
  const out = await outcomes(DISPLAY_CASE, withoutObservation as AuthorizationFamily);
  const [result] = Object.values(out);
  assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), RS_OBSERVATION);
});

test("7.2-16 is Not verified when the RS does not return the active issued grant", async () => {
  const family: AuthorizationFamily = { ...standIn(), introspect: async () => ({ active: false }) };
  const [result] = Object.values(await outcomes(DISPLAY_CASE, family));
  assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), RS_OBSERVATION);
});

const RESULT_CASE = "7.3-4";

test("7.3-4 passes on a stand-in that supports a processing permission", async () => {
  const out = await outcomes(RESULT_CASE, standIn(undefined, true));
  assert.equal(Object.values(out)[0]?.outcome, "pass", JSON.stringify(out));
});

test("a grant issued without its expiry fails 7.3-4", async () => {
  const out = await outcomes(RESULT_CASE, standIn("7.3-4", true));
  const [result] = Object.values(out);
  assert.equal(result?.outcome, "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), GRANT_EXPIRY);
});

test("7.3-4 is Not verified when redemption issued no grant", async () => {
  const base = standIn(undefined, true);
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      return request.method === "POST" && new URL(request.url).pathname === "/token" && response.status === 200
        ? Response.json({ error: "invalid_grant" }, { status: 400 })
        : response;
    },
  };
  const [result] = Object.values(await outcomes(RESULT_CASE, family));
  assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
});

// Core 1093: processing permissions are optional, so an AS that supports none is judged on the other listed terms and on
// carrying no permission it was not asked for (aa7f01b932). It no longer waits for a permission input.
test("7.3-4 passes on the other listed terms when the target supports no processing permission", async () => {
  const out = await outcomes(RESULT_CASE, standIn());
  const [result] = Object.values(out);
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});
