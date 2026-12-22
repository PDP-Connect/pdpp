// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { AUTHORIZATION_FAULTS } from "../src/harness/families/authorization.ts";
import { usableEndpoint } from "../src/tests/authorization-family-pushed-requests.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import {
  ALSO_OBSERVED_BY,
  chooseCaseResult,
  isIdentifierElectionGapOnStandIn,
  isNotObservableOnStandIn,
  ownerAcceptsDeclarationForCase,
  policyExpiryForCase,
  READS_ANOTHER_SURFACE,
  reportsReviewedRevisionForCase,
  UNOBSERVABLE_UNDER,
} from "./authorization-family-expectations.ts";
import { runLegacyFamilyAssertions, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

// Core Section 10 makes PAR a SHOULD. A server without it still owes every MUST, and the suite
// must reach them through the authorization endpoint.
const PRODUCTION_DEPLOYMENT = /production deployment/u;
const OWNER_REVIEW = /owner review/u;
const SOURCE_PATTERN = /source/u;
const PAR_RECOMMENDATION = "S10-grant-integrity-2";
// The pushed-request answers case has no endpoint to judge here: it is Not applicable, checked in its own test below.
const PUSHED_ANSWERS = "6.12-25/authorization-family-pushed-request-binding-answers";
const mustCases = AUTHORIZATION_CASES.filter(
  ({ requirements, caseId }) => caseId !== PUSHED_ANSWERS && requirements.every(({ id }) => id !== PAR_RECOMMENDATION)
);
const cites = (testCase: FamilyCase<"authorization">, fault: string) =>
  testCase.requirements.some(({ id }) => id === fault);

async function run(testCase: FamilyCase<"authorization">, fault?: AuthorizationFault) {
  // Only the case that issues a permission needs a target that supports one; AS-14a assumes none is advertised.
  const authorization = createAuthorizationStandIn(undefined, {
    pushedRequests: false,
    supportsProcessingPermission: ["AS-36d", "7.3-4"].includes(testCase.requirements[0]?.id ?? ""),
    ...(policyExpiryForCase(testCase.caseId) && { policyExpiry: true, offersOwnerExpiry: false }),
    ...(ownerAcceptsDeclarationForCase(testCase.caseId) && { declarationAcceptance: "owner" as const }),
    ...(reportsReviewedRevisionForCase(testCase.caseId) && { reportsReviewedRevision: true }),
  });
  authorization.fault(fault);
  if (testCase.verdict !== "per-record" && !testCase.unjudged) {
    return await runLegacyFamilyCase(testCase, { families: { authorization } });
  }
  // A case that states its records apart fails when any record fails and passes only when every one passes.
  // A record the case declares it does not judge is Not verified by design; it neither passes nor fails the case.
  const results = (await runLegacyFamilyAssertions(testCase, { families: { authorization } })).filter(
    ({ caseId }) =>
      !Object.keys(testCase.unjudged ?? {}).some((id) => caseId.endsWith(`@${id}`)) && !isNotObservableOnStandIn(caseId)
  );
  const chosen = chooseCaseResult(results);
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
    // A record pinned as not observable on the stand-in is filtered out of a per-record case's result (see run()).
    assert.equal(
      result.outcome,
      judgesNone || isNotObservableOnStandIn(selected.caseId) ? "not-verified" : "pass",
      JSON.stringify(result)
    );
  }
});

test("the pushed-request answers case is not applicable without a pushed-request endpoint", async () => {
  const pushed = AUTHORIZATION_CASES.find(({ caseId }) => caseId === PUSHED_ANSWERS);
  assert.ok(pushed);
  assert.equal((await run(pushed)).outcome, "not-applicable");
});

test("the PAR recommendation fails without PAR and passes with it", async () => {
  const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
  assert.ok(recommendation);
  assert.equal((await run(recommendation)).outcome, "fail");
  const withPar = createAuthorizationStandIn();
  assert.equal((await runLegacyFamilyCase(recommendation, { families: { authorization: withPar } })).outcome, "pass");
});

for (const fault of AUTHORIZATION_FAULTS.filter((id) => id !== PAR_RECOMMENDATION)) {
  test(`without PAR the ${fault} fault fails exactly the cases that cite it`, async () => {
    const results = await Promise.all(mustCases.map((testCase) => run(testCase, fault)));
    for (const [index, result] of results.entries()) {
      const testCase = mustCases[index];
      assert.ok(testCase);
      // No-PAR does not add the omitted, named controls (for example Core 2515 and 2550).
      const observes =
        (cites(testCase, fault) &&
          !isIdentifierElectionGapOnStandIn(testCase.caseId) &&
          testCase.unjudged?.[fault] === undefined &&
          READS_ANOTHER_SURFACE[fault]?.includes(testCase.caseId) !== true &&
          UNOBSERVABLE_UNDER[fault]?.includes(testCase.caseId) !== true) ||
        ALSO_OBSERVED_BY[fault]?.includes(testCase.caseId) === true;
      const judgesNone = testCase.requirements.every(({ id }) => testCase.unjudged?.[id] !== undefined);
      const baseline = judgesNone || isNotObservableOnStandIn(testCase.caseId) ? "not-verified" : "pass";
      const unobservableOutcome =
        UNOBSERVABLE_UNDER[fault]?.includes(testCase.caseId) === true ? "not-verified" : baseline;
      const expected = observes ? "fail" : unobservableOutcome;
      assert.equal(result.outcome, expected, `${testCase.caseId}: ${JSON.stringify(result)}`);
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
  const [result] = await runLegacyFamilyAssertions(recommendation, { families: { authorization } });
  assert.equal(result?.outcome, "not-applicable", JSON.stringify(result));
  assert.ok(result?.outcome === "not-applicable" && result.condition.coreLine === 2751);
  assert.ok(result?.outcome === "not-applicable" && result.evidence.length > 0);
});

test("an unresolvable test-deployment source cannot waive the PAR recommendation", async () => {
  const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
  assert.ok(recommendation);
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false, deploymentPurpose: "test" });
  Object.assign(authorization, { deployment: { purpose: "test", source: "trust me" } });
  const result = await runLegacyFamilyCase(recommendation, { families: { authorization } });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), SOURCE_PATTERN);
});

test("with no deployment claim the PAR recommendation is Not verified and names the claim", async () => {
  const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
  assert.ok(recommendation);
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false, deploymentPurpose: null });
  const result = await runLegacyFamilyCase(recommendation, { families: { authorization } });
  assert.equal(result.outcome, "not-verified");
  assert.match(JSON.stringify(result), PRODUCTION_DEPLOYMENT);
});

test("with no deployment claim a server that accepts pushed requests meets the PAR recommendation", async () => {
  const recommendation = AUTHORIZATION_CASES.find((testCase) => cites(testCase, PAR_RECOMMENDATION));
  assert.ok(recommendation);
  const authorization = createAuthorizationStandIn(undefined, { deploymentPurpose: null });
  const [result] = await runLegacyFamilyAssertions(recommendation, { families: { authorization } });
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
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
  const results = await runLegacyFamilyAssertions(hostedCase(), { families: { authorization } });
  for (const id of ["AS-50a", "6.R1023-1"]) {
    const result = results.find(({ caseId }) => caseId.endsWith(`@${id}`));
    assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
    assert.match(JSON.stringify(result), OWNER_REVIEW);
  }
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
  const results = await runLegacyFamilyAssertions(hostedCase(), { families: { authorization } });
  const result = results.find(({ caseId }) => caseId.endsWith("@AS-50a"));
  assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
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
    const result = await runLegacyFamilyCase(recommendation, { families: { authorization } });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
}

test("a pushed endpoint on plain http is usable only on this machine, and only when the server under test is itself local", () => {
  const remote = "https://as.example/.well-known/oauth-authorization-server";
  const local = "http://127.0.0.1:8080/.well-known/oauth-authorization-server";
  assert.equal(usableEndpoint("https://as.example/par", remote), true);
  assert.equal(usableEndpoint("http://localhost:3000/par", local), true);
  assert.equal(usableEndpoint("http://localhost:3000/par", remote), false);
  assert.equal(usableEndpoint("http://as.example/par", local), false);
  assert.equal(usableEndpoint("/par", local), false);
  assert.equal(usableEndpoint(undefined, local), false);
});
