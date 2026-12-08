// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { AUTHORIZATION_FAULTS } from "../src/harness/families/authorization.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

// Core Section 10 makes PAR a SHOULD. A server without it still owes every MUST, and the suite
// must reach them through the authorization endpoint.
const PRODUCTION_DEPLOYMENT = /production deployment/u;
const OWNER_REVIEW = /owner review/u;
const SOURCE_PATTERN = /source/u;
const PAR_RECOMMENDATION = "S10-grant-integrity-2";
const mustCases = AUTHORIZATION_CASES.filter(({ requirements }) =>
  requirements.every(({ id }) => id !== PAR_RECOMMENDATION)
);
const cites = (testCase: FamilyCase<"authorization">, fault: string) =>
  testCase.requirements.some(({ id }) => id === fault);

async function run(testCase: FamilyCase<"authorization">, fault?: AuthorizationFault) {
  // Only the case that issues a permission needs a target that supports one; AS-14a assumes none is advertised.
  const authorization = createAuthorizationStandIn(undefined, {
    pushedRequests: false,
    supportsProcessingPermission: testCase.requirements[0]?.id === "AS-36d",
  });
  authorization.fault(fault);
  if (testCase.verdict !== "per-record" && !testCase.unjudged) {
    return await runFamilyCase(testCase, { families: { authorization } });
  }
  // A case that states its records apart fails when any record fails and passes only when every one passes.
  // A record the case declares it does not judge is Not verified by design; it neither passes nor fails the case.
  const results = (await runFamilyAssertions(testCase, { families: { authorization } })).filter(
    ({ caseId }) => !Object.keys(testCase.unjudged ?? {}).some((id) => caseId.endsWith(`@${id}`))
  );
  const chosen =
    results.find(({ outcome }) => outcome === "fail") ??
    results.find(({ outcome }) => outcome !== "pass") ??
    results[0];
  return chosen
    ? { ...chosen, caseId: testCase.caseId }
    : {
        caseId: testCase.caseId,
        outcome: "not-verified" as const,
        missingInput: "Every cited duty has a named fixture evidence gap.",
      };
}

test("a server with no pushed endpoint publishes none, and the stand-in refuses the route", async () => {
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const metadata = (await (await authorization.request(new Request(authorization.metadataUrl))).json()) as Record<
    string,
    unknown
  >;
  assert.equal("pushed_authorization_request_endpoint" in metadata, false);
  assert.ok(!authorization.entryPoints?.includes("pushed"));
});

test("every authorization MUST case passes on the clean stand-in without PAR", async () => {
  const results = await Promise.all(mustCases.map((testCase) => run(testCase)));
  for (const [index, result] of results.entries()) {
    const selected = mustCases[index];
    assert.ok(selected);
    const judgesNone = selected.requirements.every(({ id }) => selected.unjudged?.[id] !== undefined);
    assert.equal(result.outcome, judgesNone ? "not-verified" : "pass", JSON.stringify(result));
  }
});

test("the PAR recommendation fails without PAR and passes with it", async () => {
  const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
  assert.ok(recommendation);
  assert.equal((await run(recommendation)).outcome, "fail");
  const withPar = createAuthorizationStandIn();
  assert.equal((await runFamilyCase(recommendation, { families: { authorization: withPar } })).outcome, "pass");
});

// Dropping the minimum leaves a below-minimum selection accepted, which the AS-30d case also observes.
const ALSO_OBSERVED_BY: Readonly<Record<string, readonly string[]>> = {
  // The binding-neutral AS-5a record stays unjudged; AS-5b and AS-5c observe its OAuth refusal (Core 2518).
  "AS-5a": ["AS-5a/authorization-family-one-selection-form"],
  "AS-30a": ["AS-30d/authorization-family-unmet-minimum-is-access-denied"],
  // The AS-27b fault accepts a publicly invalid time bound, which is the probe AS-27c refuses, so AS-27c also sees it.
  "AS-27b": ["AS-27c/authorization-family-public-validation-error-only-for-public-invalidity"],
  // The AS-29a record is unjudged for its pass, but a shared identifier between clients still fails it (fail wins).
  "AS-29a": ["AS-29a/authorization-family-pairwise-identifiers"],
  // Answering the owner-dependent request with the public error also tells the client the owner's private state.
  "AS-27c": ["AS-27d/authorization-family-owner-declaration-failure-is-eligibility"],
  // The fixture's historical AS-46a switch removes the narrowing disposition disclosure
  // in Core 2562; it is witnessed under AS-46c, not the security-revocation duty AS-46a.
  "AS-46a": ["AS-46a/authorization-family-narrowing-by-revoke-and-reissue"],
  // The AS-14a fault accepts an unsupported permission, which the AS-33 metadata case refuses (Core 6.9).
  "AS-14a": ["AS-33/authorization-family-detail-metadata"],
  // The 6.9-7 fault advertises and accepts the reserved identifier, which the AS-14a processing case also observes.
  "6.9-7": ["AS-14a/authorization-family-closed-processing-permissions"],
  // Review-side and grant-side faults that change terms the grant also carries: the cases that compare the
  // review with the issued grant, or the artifact with the review, observe the same disagreement.
  "7.2-6": [
    "AS-4/authorization-family-expanded-wildcard-and-preset",
    "AS-16a/authorization-family-retained-declaration-through-issuance",
  ],
  "6.16-11": ["AS-31a/authorization-family-request-commitments-and-retention-shape"],
  "6.16-21": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "7.2-8": ["AS-31a/authorization-family-request-commitments-and-retention-shape"],
  "7.2-9": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "7.2-12": ["AS-15a/authorization-family-exact-review-and-stale-approval"],
  // AS-5c sends a stream with neither fields nor view, the same invalid shape the 6.R1210-1 fault accepts (Core 6.R1210-1).
  "6.R1210-1": ["AS-5a/authorization-family-one-selection-form"],
  // Core 6.R1091-2: a review that omits the purpose description also loses the purpose text the inert-sink case reads.
  // It also changes the reviewed description: the exact-review case sees the review change between approval and retention, and
  // the commitments case sees a recipient commitment missing from the review.
  "6.R1091-2": [
    "5.10-8/authorization-family-inert-client-review-text",
    "AS-15a/authorization-family-exact-review-and-stale-approval",
    "AS-31a/authorization-family-request-commitments-and-retention-shape",
  ],
  // Core 7-1379-5: a retained client_display that differs from the reviewed one also breaks the exact-review case.
  "7-1379-5": ["AS-15a/authorization-family-exact-review-and-stale-approval"],
  // Core 6.R1034-2 renders the client's logo in consent; the trust case judges that logo as Core 6.R1034-1 does.
  "6.R1034-2": ["6.R1032-1/authorization-family-trust-signal-and-logo-rendering"],
};

// Cases that cite a record but read another surface than the fault changes (see authorization-family.test.ts).
const READS_ANOTHER_SURFACE: Readonly<Record<string, readonly string[]>> = {
  "7-1379-5": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "7-1379-7": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
};

for (const fault of AUTHORIZATION_FAULTS.filter((id) => id !== PAR_RECOMMENDATION)) {
  test(`without PAR the ${fault} fault fails exactly the cases that cite it`, async () => {
    const results = await Promise.all(mustCases.map((testCase) => run(testCase, fault)));
    for (const [index, result] of results.entries()) {
      const testCase = mustCases[index];
      assert.ok(testCase);
      // No-PAR does not add the omitted, named controls (for example Core 2515 and 2550).
      const observes =
        (cites(testCase, fault) &&
          testCase.unjudged?.[fault] === undefined &&
          READS_ANOTHER_SURFACE[fault]?.includes(testCase.caseId) !== true) ||
        ALSO_OBSERVED_BY[fault]?.includes(testCase.caseId) === true;
      const judgesNone = testCase.requirements.every(({ id }) => testCase.unjudged?.[id] !== undefined);
      const baseline = judgesNone ? "not-verified" : "pass";
      assert.equal(result.outcome, observes ? "fail" : baseline, `${testCase.caseId}: ${JSON.stringify(result)}`);
    }
  });
}

test("a claimed test deployment is Not applicable for the PAR recommendation, with the Core condition and the claim", async () => {
  const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
  assert.ok(recommendation);
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false, deploymentPurpose: "test" });
  Object.assign(authorization, {
    deployment: { purpose: "test", source: "https://fixture.invalid/deployment.json" },
  });
  const [result] = await runFamilyAssertions(recommendation, { families: { authorization } });
  assert.equal(result?.outcome, "not-applicable", JSON.stringify(result));
  assert.ok(result?.outcome === "not-applicable" && result.condition.coreLine === 2751);
  assert.ok(result?.outcome === "not-applicable" && result.evidence.length > 0);
});

test("an unresolvable test-deployment source cannot waive the PAR recommendation", async () => {
  const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
  assert.ok(recommendation);
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false, deploymentPurpose: "test" });
  Object.assign(authorization, { deployment: { purpose: "test", source: "trust me" } });
  const result = await runFamilyCase(recommendation, { families: { authorization } });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), SOURCE_PATTERN);
});

test("with no deployment claim the PAR recommendation is Not verified and names the claim", async () => {
  const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
  assert.ok(recommendation);
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false, deploymentPurpose: null });
  const result = await runFamilyCase(recommendation, { families: { authorization } });
  assert.equal(result.outcome, "not-verified");
  assert.match(JSON.stringify(result), PRODUCTION_DEPLOYMENT);
});

const hostedCase = () => {
  const found = AUTHORIZATION_CASES.find((testCase) => testCase.caseId.includes("hosted-identity-and-policy"));
  assert.ok(found);
  return found;
};

test("without PAR, an arbitrary redirect for the valid hosted identity is not an accepted request", async () => {
  const stand = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const authorization = {
    ...stand,
    request: (request: Request) => {
      const url = new URL(request.url);
      const hosted = url.searchParams.get("client_id") === stand.hostedClients?.valid.id;
      return hosted && url.pathname !== "/.well-known/oauth-authorization-server" && request.method === "GET"
        ? Promise.resolve(Response.redirect("https://errors.conformance.invalid/oops", 302))
        : stand.request(request);
    },
  };
  const result = await runFamilyCase(hostedCase(), { families: { authorization } });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), OWNER_REVIEW);
});

test("without PAR, the accepted valid-identity redirect is the one the owner review is read from", async () => {
  const stand = createAuthorizationStandIn(undefined, { pushedRequests: false });
  let seen = 0;
  const authorization = {
    ...stand,
    request: (request: Request) => {
      const url = new URL(request.url);
      const hosted = url.searchParams.get("client_id") === stand.hostedClients?.valid.id;
      if (hosted && url.pathname !== "/.well-known/oauth-authorization-server" && request.method === "GET") {
        seen += 1;
        // The first valid request gets a generic redirect that is not an owner handoff; only a later one is genuine.
        return seen === 1
          ? Promise.resolve(Response.redirect("https://errors.conformance.invalid/page", 302))
          : stand.request(request);
      }
      return stand.request(request);
    },
  };
  const result = await runFamilyCase(hostedCase(), { families: { authorization } });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

for (const advertised of ["", "   ", "not a url", "/par", "ftp://as.example/par"]) {
  test(`the PAR recommendation fails a production server advertising an unusable endpoint (${JSON.stringify(advertised)})`, async () => {
    const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
    assert.ok(recommendation);
    const stand = createAuthorizationStandIn();
    const authorization = {
      ...stand,
      request: async (request: Request) => {
        const response = await stand.request(request);
        if (request.method !== "GET" || request.url !== stand.metadataUrl) {
          return response;
        }
        const metadata = (await response.json()) as Record<string, unknown>;
        return Response.json({ ...metadata, pushed_authorization_request_endpoint: advertised });
      },
    };
    const result = await runFamilyCase(recommendation, { families: { authorization } });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
}
