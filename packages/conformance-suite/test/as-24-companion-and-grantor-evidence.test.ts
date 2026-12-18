// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

async function caseResults(id: string, authorization: AuthorizationFamily) {
  const selected = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(`${id}/authorization-family-`));
  assert.ok(selected);
  const results = await runFamilyAssertions(selected, { families: { authorization } });
  return (record: string) => {
    const own = results.find(({ caseId }) => caseId.endsWith(`@${record}`));
    assert.ok(own, record);
    return own.outcome;
  };
}


/** An AS with no companion credential: a request that carries more than one authorization detail is refused (Core 1333). */
function refusingTwoDetails(family: AuthorizationFamily, advertise?: Record<string, unknown>): AuthorizationFamily {
  const { companionAuthorization: _absent, ...ordinaryOnly } = family;
  const count = (raw: string | null) => {
    try {
      const parsed: unknown = JSON.parse(raw ?? "");
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  };
  return {
    ...ordinaryOnly,
    request: async (request) => {
      if (request.url === ordinaryOnly.metadataUrl && advertise) {
        const body = (await (await ordinaryOnly.request(request)).json()) as Record<string, unknown>;
        return Response.json({ ...body, ...advertise });
      }
      const sent = new URL(request.url).searchParams.get("authorization_details");
      const body = request.method === "POST" ? new URLSearchParams(await request.clone().text()).get("authorization_details") : null;
      if (count(sent) > 1 || count(body) > 1) {
        return Response.json({ error: "invalid_authorization_details" }, { status: 400 });
      }
      return ordinaryOnly.request(request);
    },
  };
}

test("one companion review can approve one detail and decline another; separate grants also have separate lifecycle", async () => {
  const verdict = await caseResults("AS-24a", createAuthorizationStandIn());
  assert.equal(verdict("AS-24a"), "pass");
  assert.equal(verdict("AS-24b"), "pass");
  assert.equal(verdict("AS-24c"), "pass");
  assert.equal(verdict("AS-24a-mn"), "pass");
  assert.equal(verdict("AS-24b-mn"), "pass");
});

test("an observed companion decline with a code still fails AS-24a independently of AS-24b", async () => {
  const family = createAuthorizationStandIn();
  family.fault("AS-24a");
  const verdict = await caseResults("AS-24a", family);
  // The ordinary single-detail decline is unchanged; the companion's decline with a code fails the multi-detail record.
  assert.equal(verdict("AS-24a-mn"), "fail");
  assert.equal(verdict("AS-24b-mn"), "pass");
  assert.equal(verdict("AS-24c"), "fail");
});

test("a shared grant identifier fails only the companion grant-independence check", async () => {
  const family = createAuthorizationStandIn();
  family.fault("AS-24b");
  const verdict = await caseResults("AS-24a", family);
  assert.equal(verdict("AS-24a-mn"), "pass");
  assert.equal(verdict("AS-24b-mn"), "fail");
  assert.equal(verdict("AS-24c"), "pass");
});

test("missing fixture and indeterminate lifecycle are not passes", async () => {
  const absent = await caseResults("AS-24a", refusingTwoDetails(createAuthorizationStandIn()));
  // Core 1333: without a companion credential a request carries one detail, which the ordinary approval and decline decide.
  assert.equal(absent("AS-24a"), "pass");
  assert.equal(absent("AS-24b"), "pass");
  // The AS refuses two details and advertises no package endpoint, so no companion credential exists to observe.
  assert.equal(absent("AS-24a-mn"), "not-applicable");
  assert.equal(absent("AS-24b-mn"), "not-applicable");
  const another = createAuthorizationStandIn();
  const companion = another.companionAuthorization;
  assert.ok(companion);
  const incomplete = await caseResults("AS-24a", {
    ...another,
    companionAuthorization: { ...companion, read: () => Promise.resolve(null) },
  });
  assert.equal(incomplete("AS-24a-mn"), "pass");
  assert.equal(incomplete("AS-24b-mn"), "inconclusive");
});

test("an AS that advertises a package endpoint keeps the companion records not run without a companion fixture", async () => {
  const advertising = await caseResults(
    "AS-24a",
    refusingTwoDetails(createAuthorizationStandIn(), { pdpp_package_disconnect_endpoint: "/disconnect" })
  );
  assert.equal(advertising("AS-24a-mn"), "not-run");
  assert.equal(advertising("AS-24b-mn"), "not-run");
});

test("an AS that accepts two details with no companion fixture keeps the companion records not run", async () => {
  const standIn = createAuthorizationStandIn();
  const { companionAuthorization: _absent, ...ordinaryOnly } = standIn;
  const accepting = await caseResults("AS-24a", ordinaryOnly);
  assert.equal(accepting("AS-24a-mn"), "not-run");
  assert.equal(accepting("AS-24b-mn"), "not-run");
});

test("two client sectors and repeated representative approval establish the observed pairwise identifiers", async () => {
  const verdict = await caseResults("AS-29a", createAuthorizationStandIn());
  assert.equal(verdict("7.4-1"), "pass");
  assert.equal(verdict("7.4-2"), "pass");
  assert.equal(verdict("7-1378-6"), "pass");
  assert.equal(verdict("AS-29a"), "pass");
});

test("shared representative identifiers are a failure, independently of the ordinary subject identifier", async () => {
  const family = createAuthorizationStandIn();
  family.fault("7.4-1");
  const verdict = await caseResults("AS-29a", family);
  assert.equal(verdict("7.4-1"), "fail");
  assert.equal(verdict("AS-29a"), "fail");
  assert.equal(verdict("7-1378-6"), "pass");
});

test("a representative grant with no independently observed token subject does not prove AS-29a", async () => {
  const family = createAuthorizationStandIn();
  const capture = family.observeRepresentativeIdentities;
  assert.ok(capture);
  const verdict = await caseResults("AS-29a", {
    ...family,
    async observeRepresentativeIdentities(reply) {
      const receipt = await capture(reply);
      return receipt && { grantors: receipt.grantors };
    },
  });
  assert.equal(verdict("7.4-1"), "pass");
  assert.equal(verdict("7.4-2"), "pass");
  assert.equal(verdict("AS-29a"), "not-run");
});

test("when representative review is unavailable the ordinary subject verdict remains independent", async () => {
  const family = createAuthorizationStandIn();
  const verdict = await caseResults("AS-29a", {
    ...family,
    review(location, choice) {
      return choice?.representativeSessions
        ? Promise.resolve(null)
        : (family.review?.(location, choice) ?? Promise.resolve(null));
    },
  });
  assert.equal(verdict("7-1378-6"), "pass");
  assert.equal(verdict("7.4-1"), "not-run");
  assert.equal(verdict("7.4-2"), "not-run");
  assert.equal(verdict("AS-29a"), "not-run");
});
