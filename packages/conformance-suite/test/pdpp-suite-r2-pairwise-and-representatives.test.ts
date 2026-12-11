// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Group 11 of the authorization-server suite gaps: pairwise identifiers and representative approval. Each record this
// group closes is cited by a case whose judgement covers it, or is named as a signed-statement slot with its reason.
// Each new judgement fails with its seeded fault and does not fail the honest stand-in.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationFault } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Rewrite = (request: Request, response: Response) => Promise<Response> | Response;

function standIn(fault?: AuthorizationFault) {
  const stand = createAuthorizationStandIn();
  stand.fault(fault);
  return stand;
}

/** A target whose HTTP responses pass through `rewrite`; everything else is the stand-in's. */
function rewriting(rewrite: Rewrite, base: AuthorizationFamily = standIn()): AuthorizationFamily {
  return { ...base, request: async (request) => rewrite(request, await base.request(request)) };
}

const isToken = (request: Request) => request.method === "POST" && new URL(request.url).pathname === "/token";

/** A token response with `change` applied to its issued grant. */
async function changedGrant(response: Response, change: (grant: Record<string, unknown>) => void) {
  const body = (await response.json()) as { authorization_details?: { grant?: Record<string, unknown> }[] };
  const grant = body.authorization_details?.[0]?.grant;
  if (grant) {
    change(grant);
  }
  return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
}

/** The outcome of the record `recordId`, judged by the case whose id is `id`. */
async function outcome(id: string, family: AuthorizationFamily, recordId = id) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(`${id}/authorization-family-`));
  assert.ok(testCase, id);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.length === 1 ? results[0] : results.find(({ caseId }) => caseId.endsWith(`@${recordId}`));
  assert.ok(own, `${id} ${recordId}`);
  return legacyOutcomeName(own.outcome);
}

const CLOSED_BY_CASE = ["7.4-2b", "7-1398-5", "7-1390-4", "7-1390-10"] as const;
const SLOTS = ["7.4-3", "7-1378-5", "7-1390-9"] as const;

test("the plan cites each group record in the pairwise case, or names it a statement slot", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const entry = (id: string) => plan.entries.find((planned) => planned.record.id === id);
  for (const id of CLOSED_BY_CASE) {
    const planned = entry(id);
    assert.equal(planned?.kind, "cases", `${id} is not cited by a case`);
    assert.ok(
      planned.cases.some(({ caseId }) => caseId.includes("authorization-family-pairwise-identifiers")),
      `${id} is not cited by the pairwise case`
    );
  }
  for (const id of SLOTS) {
    assert.equal(entry(id)?.kind, "statement-slot", `${id} is not a statement slot`);
  }
});

test("the honest stand-in passes the representative grantor records", async () => {
  for (const record of ["7-1390-4", "7-1390-10"]) {
    assert.equal(await outcome("AS-29a", standIn(), record), "pass", record);
  }
});

test("7.4-2b and 7-1398-5: one subject on one issuer cannot pass them, however clean its exchange", async () => {
  // Core 1429 and 1398 scope an identifier to a subject and an issuer; a server holding one subject never varies either.
  for (const record of ["7.4-2b", "7-1398-5"]) {
    assert.equal(legacyOutcomeName(await outcome("AS-29a", standIn(), record)), "not-verified", record);
  }
});

test("7-1398-5: two streams of one source that name different handles fail the record", async () => {
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    return changedGrant(response, (grant) => {
      const streams = grant.streams as Record<string, unknown>[] | undefined;
      if (streams && streams.length > 1 && streams[1]) {
        streams[1].instance_ids = ["handle-of-another-instance"];
      }
    });
  });
  assert.equal(await outcome("AS-29a", family, "7-1398-5"), "fail");
});

test("7-1398-5 and 7.4-2b: the second source's instance given the first source's handle fails both", async () => {
  let latest: string | undefined;
  const base = rewriting(async (request, response) => {
    if (isToken(request) && response.status === 200) {
      const body = (await response.clone().json()) as {
        authorization_details?: { grant?: { streams?: { instance_ids?: string[] }[] } }[];
      };
      latest = body.authorization_details?.[0]?.grant?.streams?.[0]?.instance_ids?.[0];
    }
    return response;
  });
  const family: AuthorizationFamily = {
    ...base,
    controls: { ...base.controls, otherSourceInstance: async () => latest ?? null },
  };
  assert.equal(await outcome("AS-29a", family, "7-1398-5"), "fail");
  assert.equal(await outcome("AS-29a", family, "7.4-2b"), "fail");
});

test("7.4-2b: a second-source handle that is different each time the client asks fails the record", async () => {
  let asked = 0;
  const base = standIn();
  const family: AuthorizationFamily = {
    ...base,
    controls: {
      ...base.controls,
      otherSourceInstance: async () => {
        asked += 1;
        return `other-source-handle-${asked}`;
      },
    },
  };
  assert.equal(await outcome("AS-29a", family, "7.4-2b"), "fail");
});

test("7.4-2b and 7-1398-5: a target that holds no second source leaves both Not verified", async () => {
  const base = standIn();
  const { otherSourceInstance: _held, ...controls } = base.controls ?? {};
  const family: AuthorizationFamily = { ...base, controls };
  assert.equal(legacyOutcomeName(await outcome("AS-29a", family, "7.4-2b")), "not-verified");
  assert.equal(legacyOutcomeName(await outcome("AS-29a", family, "7-1398-5")), "not-verified");
});

test("7.4-2b: a client whose subject.id changes between its two grants fails the record", async () => {
  let tokens = 0;
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    tokens += 1;
    return tokens === 2
      ? changedGrant(response, (grant) => {
          grant.subject = { id: "subject-changed-between-grants" };
        })
      : response;
  });
  assert.equal(await outcome("AS-29a", family, "7.4-2b"), "fail");
});

test("7-1398-5: a handle shared by both clients fails the record", async () => {
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    return changedGrant(response, (grant) => {
      const stream = (grant.streams as Record<string, unknown>[] | undefined)?.[0];
      if (stream) {
        stream.instance_ids = ["shared-instance-handle"];
      }
    });
  });
  assert.equal(await outcome("AS-29a", family, "7-1398-5"), "fail");
});

test("7-1390-4: a subject-approved grant that lists grantors fails the record", async () => {
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    return changedGrant(response, (grant) => {
      if (!Array.isArray(grant.grantors)) {
        grant.grantors = [{ id: "unrequested-grantor", capacity: "urn:example:capacity" }];
      }
    });
  });
  assert.equal(await outcome("AS-29a", family, "7-1390-4"), "fail");
});

test("7-1390-10: a grantor identifier shared by both clients fails the record", async () => {
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    return changedGrant(response, (grant) => {
      if (Array.isArray(grant.grantors)) {
        grant.grantors = (grant.grantors as Record<string, unknown>[]).map((entry) => ({
          ...entry,
          id: "shared-grantor",
        }));
      }
    });
  });
  assert.equal(await outcome("AS-29a", family, "7-1390-10"), "fail");
});
