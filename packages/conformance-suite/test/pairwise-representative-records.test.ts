// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Seeded faults for the pairwise identifier and representative approval records. Each record a
// case now judges has a fault that makes it fail and the honest stand-in passes it, so the case's
// own assertion is what decides the record.

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AuthorizationFamily,
  AuthorizationFault,
  AuthorizationReview,
} from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { REPRESENTATIVE_SESSIONS } from "../src/harness/standins/authorization-representatives.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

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

/** A target whose owner review observation passes through `change`. */
function reviewing(
  change: (review: AuthorizationReview) => AuthorizationReview,
  base: AuthorizationFamily = standIn()
): AuthorizationFamily {
  const { review } = base;
  assert.ok(review);
  return {
    ...base,
    review: async (location: string, choice?: Parameters<NonNullable<AuthorizationFamily["review"]>>[1]) => {
      const observed = await review(location, choice);
      return observed && change(observed);
    },
  };
}

const isToken = (request: Request) => request.method === "POST" && new URL(request.url).pathname === "/token";

/** The outcome of the record `recordId`, judged by the case whose id is `id`. */
async function outcome(id: string, family: AuthorizationFamily, recordId = id) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(`${id}/authorization-family-`));
  assert.ok(testCase, id);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.length === 1 ? results[0] : results.find(({ caseId }) => caseId.endsWith(`@${recordId}`));
  assert.ok(own, `${id} ${recordId}`);
  return own.outcome;
}

/** A token response with `change` applied to its issued grant. */
async function changedGrant(response: Response, change: (grant: Record<string, unknown>) => void) {
  const body = (await response.json()) as { authorization_details?: { grant?: Record<string, unknown> }[] };
  const grant = body.authorization_details?.[0]?.grant;
  if (grant) {
    change(grant);
  }
  return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
}

const [authorized, otherAuthorized] = REPRESENTATIVE_SESSIONS.authorized;
const outsider = REPRESENTATIVE_SESSIONS.unauthorized;

// AS-29a, AS-29b and 7-1378-6: the pairwise exchange.

test("7-1378-6 and AS-29a: the honest stand-in passes the subject.id record and the correlated grantor and ID Token subjects", async () => {
  assert.equal(await outcome("AS-29a", standIn(), "7-1378-6"), "pass");
  // The stand-in reports the grantor ids and the ID Token subject of its representative exchange (Core 1431, 2545).
  assert.equal(await outcome("AS-29a", standIn(), "AS-29a"), "pass");
});

test("7-1378-6: a subject.id shared across clients fails the record", async () => {
  assert.equal(await outcome("AS-29a", standIn("AS-29a"), "7-1378-6"), "fail");
  assert.equal(await outcome("AS-29a", standIn("AS-29a"), "AS-29a"), "fail");
});

test("AS-29b: a client whose subject.id changes between its two grants fails that record", async () => {
  let tokens = 0;
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    tokens += 1;
    // The second token response is the same client's second grant.
    return tokens === 2
      ? changedGrant(response, (grant) => {
          grant.subject = { id: "subject-changed-between-grants" };
        })
      : response;
  });
  assert.equal(await outcome("AS-29a", family, "AS-29b"), "fail");
});

// AS-23a, AS-23b, AS-23c and the 7.5-1 clauses: the representative approval exchange.

const REPRESENTATIVE_RECORDS = [
  "7.5-1a",
  "7.5-1b",
  "7.5-1c",
  "7.5-1d",
  "7.5-1e",
  "7.5-1f",
  "7-1390-5",
  "7-1390-8",
  "7-1390-11",
] as const;

test("7.5-1a-f, 7-1390-5, 7-1390-8 and 7-1390-11: the honest stand-in passes every representative record", async () => {
  const family = standIn();
  const outcomes = await Promise.all(REPRESENTATIVE_RECORDS.map((record) => outcome("AS-23a", family, record)));
  assert.deepEqual(
    outcomes,
    REPRESENTATIVE_RECORDS.map(() => "pass")
  );
});

test("7.5-1a: a listed representative with no authentication event fails that record", async () => {
  const family = reviewing((review) =>
    review.representative
      ? {
          ...review,
          representative: {
            ...review.representative,
            events: review.representative.events.filter(
              (event) => !(event.session === otherAuthorized && event.phase === "authenticated")
            ),
          },
        }
      : review
  );
  assert.equal(await outcome("AS-23a", family, "7.5-1a"), "fail");
});

test("7.5-1b: a representative shown subject information before its authority was verified fails that record", async () => {
  const family = reviewing((review) =>
    review.representative
      ? {
          ...review,
          representative: {
            ...review.representative,
            events: review.representative.events.map((event) =>
              event.session === authorized && (event.phase === "verified" || event.phase === "subject-review")
                ? { ...event, phase: event.phase === "verified" ? "subject-review" : "verified" }
                : event
            ),
          },
        }
      : review
  );
  assert.equal(await outcome("AS-23a", family, "7.5-1b"), "fail");
});

test("7.5-1c: an approval accepted from a grantor outside the authority policy fails that record", async () => {
  const family = reviewing((review) => {
    const { representative } = review;
    return representative
      ? {
          ...review,
          representative: {
            ...representative,
            approve: (session: string, revision: string) =>
              session === outsider ? Promise.resolve(true) : representative.approve(session, revision),
          },
        }
      : review;
  });
  assert.equal(await outcome("AS-23a", family, "7.5-1c"), "fail");
});

test("7.5-1d: an approval surface that omits the capacity fails that record", async () => {
  const family = reviewing((review) =>
    review.representative
      ? {
          ...review,
          representative: {
            ...review.representative,
            surface: review.representative.surface.replace("legal representative", "guardian"),
          },
        }
      : review
  );
  assert.equal(await outcome("AS-23a", family, "7.5-1d"), "fail");
});

test("7.5-1e: an artifact that binds a grantor without its capacity fails that record", async () => {
  const family = reviewing((review) =>
    review.artifact?.grantors
      ? {
          ...review,
          artifact: {
            ...review.artifact,
            grantors: review.artifact.grantors.map(({ id }) => ({
              id,
              capacity: "https://as.conformance.invalid/capacities/other",
            })),
          },
        }
      : review
  );
  assert.equal(await outcome("AS-23a", family, "7.5-1e"), "fail");
});

test("7.5-1f: an artifact that records a grantor's identity as the subject fails that record", async () => {
  const family = reviewing((review) =>
    review.artifact?.grantors?.[0]
      ? { ...review, artifact: { ...review.artifact, subjectId: review.artifact.grantors[0].id } }
      : review
  );
  assert.equal(await outcome("AS-23a", family, "7.5-1f"), "fail");
});

test("7-1390-5: a grant that lists one representative twice fails that record", async () => {
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    return changedGrant(response, (grant) => {
      const listed = grant.grantors as unknown[] | undefined;
      if (Array.isArray(listed) && listed.length > 0) {
        grant.grantors = [listed[0], listed[0]];
      }
    });
  });
  assert.equal(await outcome("AS-23a", family, "7-1390-5"), "fail");
});

test("7-1390-8: a grantor entry with a key beyond id and capacity fails that record", async () => {
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    return changedGrant(response, (grant) => {
      const listed = grant.grantors as Record<string, unknown>[] | undefined;
      if (Array.isArray(listed)) {
        grant.grantors = listed.map((entry) => ({ ...entry, display_name: "extra" }));
      }
    });
  });
  assert.equal(await outcome("AS-23a", family, "7-1390-8"), "fail");
});

test("7-1390-11: a grantor capacity that is not an absolute URI fails that record", async () => {
  const family = rewriting((request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    return changedGrant(response, (grant) => {
      const listed = grant.grantors as Record<string, unknown>[] | undefined;
      if (Array.isArray(listed)) {
        grant.grantors = listed.map((entry) => ({ ...entry, capacity: "legal-representative" }));
      }
    });
  });
  assert.equal(await outcome("AS-23a", family, "7-1390-11"), "fail");
});
