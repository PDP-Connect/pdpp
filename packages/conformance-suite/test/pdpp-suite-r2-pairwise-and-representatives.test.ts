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

const NO_ID_TOKEN = /carry no ID Token/u;

/** The result of the record `recordId`, judged by the case whose id is `id`. */
async function result(id: string, family: AuthorizationFamily, recordId = id) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(`${id}/authorization-family-`));
  assert.ok(testCase, id);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.length === 1 ? results[0] : results.find(({ caseId }) => caseId.endsWith(`@${recordId}`));
  assert.ok(own, `${id} ${recordId}`);
  return own;
}

/** The outcome of the record `recordId`, judged by the case whose id is `id`. */
async function outcome(id: string, family: AuthorizationFamily, recordId = id) {
  return legacyOutcomeName((await result(id, family, recordId)).outcome);
}

/** An observed pass whose statement part is left to the implementer: Not run, the pass kept as it was measured. */
function assertStatementResidue(own: Awaited<ReturnType<typeof result>>, label: string) {
  assert.equal(own.outcome, "not-run", label);
  assert.ok("observedPass" in own && own.observedPass === true, `${label}: the observed pass is kept`);
  assert.equal(own.reason.code, "input:statement-list", label);
  assert.ok(
    "evidence" in own && own.evidence?.some(({ observation }) => observation.trim().length > 0),
    `${label}: the observation stays visible`
  );
}

const CLOSED_BY_CASE = ["7.4-2b", "7-1398-5", "7-1390-4"] as const;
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

test("7-1390-10 has a case of its own, so the representative-approval declaration can close it", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const planned = plan.entries.find((entry) => entry.record.id === "7-1390-10");
  assert.equal(planned?.kind, "cases");
  assert.deepEqual(
    planned.cases.map(({ caseId }) => caseId),
    ["7-1390-10/authorization-family-representative-grantor-ids-are-pairwise"]
  );
  const registered = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("7-1390-10/"));
  assert.deepEqual(
    registered?.requirements.map(({ id }) => id),
    ["7-1390-10"]
  );
});

test("the honest stand-in passes the representative grantor records", async () => {
  assert.equal(await outcome("AS-29a", standIn(), "7-1390-4"), "pass");
  assert.equal(await outcome("7-1390-10", standIn()), "pass");
});

test("7-1390-10 is Not run, naming the control, where the target has no representative sessions", async () => {
  const { representativeSessions: _sessions, ...without } = standIn();
  const own = await result("7-1390-10", without as AuthorizationFamily);
  assert.equal(own.outcome, "not-run");
  assert.equal(own.reason.code, "control:representativeSessions");
});

test("7.4-2b and 7-1398-5: one subject on one issuer cannot pass them; the measured client arm is kept beside a statement slot", async () => {
  // Core 1429 and 1398 scope an identifier to a subject and an issuer; a server holding one subject never varies either.
  // The client arm (the same identifier in a client's grants, a different one for a second client) is measured and kept
  // as an observed pass; the subject and issuer arm is the implementer's statement, naming a test that varies them.
  const records = await Promise.all(["7.4-2b", "7-1398-5"].map((record) => result("AS-29a", standIn(), record)));
  for (const [index, own] of records.entries()) {
    assertStatementResidue(own, ["7.4-2b", "7-1398-5"][index] ?? "");
  }
});

test("AS-29a: with no representative approval, the measured identifiers and absent ID Token are kept beside a statement slot", async () => {
  const { representativeSessions: _unobserved, ...target } = createAuthorizationStandIn();
  const own = await result("AS-29a", target);
  assertStatementResidue(own, "AS-29a");
  assert.ok(
    "evidence" in own && own.evidence?.some(({ observation }) => NO_ID_TOKEN.test(observation)),
    "the pass is read from token responses that carry no id_token"
  );
});

test("AS-29a: a token response that carries an ID Token is not read as an absent one", async () => {
  const { representativeSessions: _unobserved, ...base } = createAuthorizationStandIn();
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    return response
      .clone()
      .json()
      .then(
        (body) =>
          new Response(JSON.stringify({ ...(body as Record<string, unknown>), id_token: "header.payload.signature" }), {
            status: 200,
            headers: response.headers,
          })
      );
  }, base);
  const own = await result("AS-29a", family);
  assert.equal(own.outcome, "not-run");
  assert.ok(!("observedPass" in own && own.observedPass), "no pass is kept when an ID Token was issued");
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

test("7.4-2b and 7-1398-5: a target that holds no second source keeps the measured arm and the statement slot", async () => {
  const base = standIn();
  const { otherSourceInstance: _held, ...controls } = base.controls ?? {};
  const family: AuthorizationFamily = { ...base, controls };
  // The measured client arm needs no second source: both records keep their observed pass beside the statement slot.
  assertStatementResidue(await result("AS-29a", family, "7.4-2b"), "7.4-2b");
  assertStatementResidue(await result("AS-29a", family, "7-1398-5"), "7-1398-5");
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
  assert.equal(await outcome("7-1390-10", family), "fail");
});

/** A target with no representative approval and no owner identifier election: the first product's shape. */
function withoutRepresentativesOrElection(base: AuthorizationFamily = createAuthorizationStandIn()): AuthorizationFamily {
  const { representativeSessions: _unobserved, ...target } = base;
  const { setIdentifierElection: _absent, ...controls } = target.controls ?? {};
  return { ...target, controls } as AuthorizationFamily;
}

/** Token responses that carry an ID Token whose payload is `claims(grant)`. */
function idTokenWith(claims: (grant: Record<string, unknown>) => Record<string, unknown>) {
  return withoutRepresentativesOrElection(
    rewriting(async (request, response) => {
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      const body = (await response.clone().json()) as Record<string, unknown> & {
        authorization_details?: { grant?: Record<string, unknown> }[];
      };
      const payload = Buffer.from(JSON.stringify(claims(body.authorization_details?.[0]?.grant ?? {}))).toString("base64url");
      return new Response(JSON.stringify({ ...body, id_token: `e30.${payload}.sig` }), { status: 200, headers: response.headers });
    }, createAuthorizationStandIn())
  );
}

test("AS-29c: two OpenID Connect token responses with no ID Token measure the Core 1431 condition absent", async () => {
  const own = await result("AS-29a", withoutRepresentativesOrElection(), "AS-29c");
  assert.equal(own.outcome, "not-applicable");
  assert.ok("condition" in own && own.condition.coreLine === 1431);
});

test("AS-29c: an issued ID Token is judged on its sub against the client's subject.id", async () => {
  const subjectOf = (grant: Record<string, unknown>) => (grant.subject as { id?: string } | undefined)?.id;
  assert.equal(await outcome("AS-29a", idTokenWith((grant) => ({ sub: subjectOf(grant) })), "AS-29c"), "pass");
  assert.equal(await outcome("AS-29a", idTokenWith(() => ({ sub: "internal-owner" })), "AS-29c"), "fail");
});

test("AS-29d: with no owner choice, a pairwise subject.id passes and one shared by two clients fails", async () => {
  assert.equal(await outcome("AS-29a", withoutRepresentativesOrElection(), "AS-29d"), "pass");
  const global = withoutRepresentativesOrElection(
    rewriting((request, response) =>
      isToken(request) && response.status === 200
        ? changedGrant(response, (grant) => {
            grant.subject = { ...(grant.subject as object), id: "did:web:owner.example" };
          })
        : response
    )
  );
  assert.equal(await outcome("AS-29a", global, "AS-29d"), "fail");
  // A grant without subject.id is not a shared identifier: AS-29d waits for both values instead of failing.
  const { globalSubjectOnlyByChoice } = await import("../src/tests/authorization-family-grants.ts");
  const noElection = {} as Parameters<typeof globalSubjectOnlyByChoice>[0];
  assert.equal(globalSubjectOnlyByChoice(noElection, "pw-1", undefined).outcome, "not-run");
  assert.equal(globalSubjectOnlyByChoice(noElection, undefined, undefined).outcome, "not-run");
  assert.equal(globalSubjectOnlyByChoice(noElection, "pw-1", "pw-1").outcome, "fail");
  assert.equal(globalSubjectOnlyByChoice(noElection, "pw-1", "pw-2").outcome, "pass");
});

test("AS-29e: pdpp_instance_bindings nested in a grant element, or an internal identifier in the second client's body, fails", async () => {
  const { internalIdentifierHidden } = await import("../src/tests/authorization-family-grants.ts");
  const clean = { label: "first", body: { authorization_details: [{ subject: { id: "pw-1" } }] }, subjectId: "pw-1", internalId: "int-1" };
  assert.equal(internalIdentifierHidden([clean]).outcome, "pass");
  const nested = { ...clean, label: "nested", body: { authorization_details: [{ pdpp_instance_bindings: [] }] } };
  assert.equal(internalIdentifierHidden([clean, nested]).outcome, "fail");
  const second = { label: "second", body: { authorization_details: [{ subject: { id: "pw-2" }, note: "int-1" }] }, subjectId: "pw-2", internalId: "int-2" };
  assert.equal(internalIdentifierHidden([clean, second]).outcome, "fail");
  assert.equal(internalIdentifierHidden([clean, { ...second, body: {}, internalId: undefined }]).outcome, "not-run");
});
