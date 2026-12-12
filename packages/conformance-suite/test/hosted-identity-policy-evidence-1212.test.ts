// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { reason } from "../src/report/verdict.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { hostedIdentityPolicyVerdict } from "../src/tests/authorization-family-admission.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const valid = { outcome: "pass", evidence: [{ source: "valid control", observation: "accepted" }] } as const;
const refused = {
  outcome: "pass",
  evidence: [{ source: "policy control", observation: "denied for policy" }],
} as const;

test("distinct denial labels do not certify policy separation without positive admission", () => {
  const undecided = { outcome: "inconclusive", reason: reason.rerun("no decision") } as const;
  assert.equal(hostedIdentityPolicyVerdict(undecided, refused), undecided);
  const fail = { outcome: "fail", detail: "valid identity rejected", evidence: valid.evidence } as const;
  assert.equal(hostedIdentityPolicyVerdict(fail, refused), fail);
  const result = hostedIdentityPolicyVerdict(valid, refused);
  assert.equal(result.outcome, "pass");
  if (result.outcome === "pass") {
    assert.deepEqual(
      result.evidence.map(({ source }) => source),
      ["valid control", "policy control"]
    );
  }
});

test("the hosted identity verdicts cite the product's captured exchanges, both refusals included", async () => {
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-hosted-identity-and-policy"));
  assert.ok(probe);
  const results = await runLegacyFamilyAssertions(probe, {
    families: { authorization: createAuthorizationStandIn() },
  });
  const cited = (record: string) => {
    const result = results.find(({ caseId }) => caseId.endsWith(`@${record}`));
    assert.equal(result?.outcome, "pass", record);
    return result?.outcome === "pass" ? result.evidence.map(({ observation }) => observation) : [];
  };
  const approved = "HTTP 302; registered callback; callback code present; callback error absent";
  assert.ok(cited("AS-50a").includes(approved));
  assert.ok(cited("6.R1023-1").includes(approved));
  const both = cited("AS-50b");
  assert.ok(both.includes(approved));
  assert.ok(both.some((observation) => observation.includes("body error code invalid_client")));
  assert.ok(both.some((observation) => observation.includes("callback error code access_denied")));
});

test("a client entry the adapter played is not a hosted identity accepted at the assessed deployment", async () => {
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-hosted-identity-and-policy"));
  assert.ok(probe);
  const standIn = createAuthorizationStandIn();
  const played = new WeakSet<Response>();
  const authorization: AuthorizationFamily = {
    ...standIn,
    request: async (request: Request) => {
      const response = await standIn.request(request);
      if (request.url !== standIn.metadataUrl) {
        played.add(response);
      }
      return response;
    },
    playedEntry: {
      exchangeOf: (response) => (played.has(response) ? "Owner-session route, played for the client entry" : undefined),
      missing: "A client-reachable authorization entry in the assessed deployment",
    },
  };
  const results = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  for (const record of ["AS-50a", "6.R1023-1", "AS-50b"]) {
    const result = results.find(({ caseId }) => caseId.endsWith(`@${record}`));
    assert.notEqual(result?.outcome, "pass", `${record}: ${JSON.stringify(result)}`);
  }
});
