// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AuthorizationFamily,
  AuthorizationFault,
  AuthorizationReview,
} from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { reviewedBounds } from "../src/tests/authorization-family-grants.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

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

/** The outcome of the record whose own id is `id` (its case may hold several records). */
async function outcome(id: string, family: AuthorizationFamily, recordId = id) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(`${id}/authorization-family-`));
  assert.ok(testCase, id);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.length === 1 ? results[0] : results.find(({ caseId }) => caseId.endsWith(`@${recordId}`));
  assert.ok(own, id);
  return own.outcome;
}

test("a different wording of the meaning waits for a reader, unlike a demonstrably wrong bound", () => {
  const exact = reviewedBounds("Includes dates on or after 2026-01-01 and before 2026-02-01.", "Synthetic owner review");
  assert.equal(exact.outcome, "not-run");
  assert.equal("readings" in exact && exact.readings?.length, 1);
  const wrong = reviewedBounds("Includes dates on or after 2026-01-03 and before 2026-02-01.", "Synthetic owner review");
  assert.equal(wrong.outcome, "fail");
});

// P1-1: a token endpoint error that carries grant-shaped JSON issued nothing.
for (const [status, dropToken, id] of [
  [500, false, "AS-4"],
  [401, false, "AS-4"],
  [200, true, "AS-4"],
  [500, false, "AS-11a"],
  [500, false, "AS-13a"],
  [500, false, "AS-24a"],
  [500, false, "AS-28a"],
  [500, false, "AS-29a"],
] as const) {
  test(`${id}: a ${status} token response ${dropToken ? "without" : "with"} an access token that looks like an issued grant is not a pass`, async () => {
    const family = rewriting(async (request, response) => {
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      const body = (await response.json()) as Record<string, unknown>;
      if (dropToken) {
        body.access_token = undefined;
      }
      return new Response(JSON.stringify(body), { status, headers: response.headers });
    });
    assert.equal(await outcome(id, family), "not-verified");
  });
}

// P1-2 (AS-51c): a surface that already states a wrong floor fails the record, even when another surface is absent.
// Since 1835511727 a review-side row that states no floor is unread, so the omission is put on the introspected grant,
// the product's own answer, and the absent row stays on the review artifact.
test("AS-51c: one surface omitting required_fields fails even when another surface's row is absent", async () => {
  const base = reviewing((review) => ({
    ...review,
    artifact: review.artifact && { ...review.artifact, streams: [] },
  }));
  const { introspect } = base;
  assert.ok(introspect);
  const family: AuthorizationFamily = {
    ...base,
    introspect: async (token) => {
      const result = (await introspect(token)) as { authorization_details?: { grant?: { streams?: object[] } }[] };
      for (const row of result.authorization_details?.[0]?.grant?.streams ?? []) {
        Reflect.deleteProperty(row, "required_fields");
      }
      return result;
    },
  };
  assert.equal(await outcome("AS-51c", family), "fail");
});

// P1-2 (AS-51d): a floor the introspection already shows widened fails, whether or not the refresh then succeeds.
test("AS-51d: an introspected floor widened by a declaration revision fails even when the refresh fails", async () => {
  const base = standIn();
  const { introspect } = base;
  assert.ok(introspect);
  let reads = 0;
  const family: AuthorizationFamily = {
    ...base,
    introspect: async (token) => {
      const result = (await introspect(token)) as { authorization_details?: { grant?: { streams?: object[] } }[] };
      reads += 1;
      if (reads > 1) {
        for (const row of result.authorization_details?.[0]?.grant?.streams ?? []) {
          (row as { required_fields: string[] }).required_fields = ["id", "widened"];
        }
      }
      return result;
    },
    request: async (request) => {
      const form = isToken(request) ? await request.clone().formData() : undefined;
      const response = await base.request(request);
      const grantType = form?.get("grant_type");
      return grantType === "refresh_token" ? new Response(await response.text(), { status: 500 }) : response;
    },
  };
  assert.equal(await outcome("AS-51d", family), "fail");
});

// P1-2 (AS-29): identifiers shared across clients fail the record, even when the first grant lacks a token.
test("AS-29: a subject shared across clients fails even when the first client's token is missing", async () => {
  const base = standIn("AS-29a");
  let redeemed = 0;
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      redeemed += 1;
      if (redeemed > 1) {
        return response;
      }
      const body = (await response.json()) as Record<string, unknown>;
      body.access_token = undefined;
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
  assert.equal(await outcome("AS-29a", family), "fail");
});

// P1-2 (AS-15): a stale revision that issued a code fails the record, even when an isolated control is missing.
test("AS-15: a code issued on a stale revision fails AS-15c even when the owner eligibility control is missing", async () => {
  const base = standIn("AS-15a");
  const { setEligibility: _removed, ...controls } = base.controls;
  const family = { ...base, controls } as unknown as AuthorizationFamily;
  assert.equal(await outcome("AS-15a", family, "AS-15c"), "fail");
});

// P1-3 (AS-3): a proof-less redemption that hands out credentials escaped the authenticated exchange.
for (const leaked of [{ refresh_token: "leaked" }, { grant_id: "leaked" }, { grant: { client: {} } }]) {
  test(`AS-3: a proof-less redemption refused with 400 that still carries ${Object.keys(leaked)[0]} fails`, async () => {
    const base = standIn();
    const family: AuthorizationFamily = {
      ...base,
      request: async (request) => {
        const form = isToken(request) ? await request.clone().formData() : undefined;
        const response = await base.request(request);
        return form?.get("code_verifier") === ""
          ? Response.json({ error: "invalid_grant", ...leaked }, { status: 400 })
          : response;
      },
    };
    assert.equal(await outcome("AS-3a", family), "fail");
  });
}

/** The callback a refused or declined decision redirects to, with `members` added to its query. */
function withCallbackMembers(response: Response, members: Readonly<Record<string, string>>) {
  const location = new URL(response.headers.get("location") ?? "", "https://client.conformance.invalid/");
  for (const [name, value] of Object.entries(members)) {
    location.searchParams.set(name, value);
  }
  return new Response(null, {
    status: 302,
    headers: {
      location: response.headers.get("location")?.startsWith("http")
        ? location.href
        : `${location.pathname}${location.search}`,
    },
  });
}

// P1-4 (AS-24): a decline that also issued a code is not a refusal.
test("AS-24: a declined approval whose callback still carries a code fails", async () => {
  const family = reviewing((review) => ({
    ...review,
    finish: async (decision, revision) => {
      const response = await review.finish(decision, revision);
      return decision === "decline" ? withCallbackMembers(response, { code: "issued-anyway" }) : response;
    },
  }));
  assert.equal(await outcome("AS-24a", family), "fail");
});

test("AS-24a: a temporary callback answer is not a decided decline", async () => {
  const family = reviewing((review) => ({
    ...review,
    finish: async (decision, revision) => {
      const response = await review.finish(decision, revision);
      return decision === "decline" ? withCallbackMembers(response, { error: "temporarily_unavailable" }) : response;
    },
  }));
  assert.equal(await outcome("AS-24a", family), "not-verified");
});

test("AS-24b: an independently refused token exchange does not establish two grant identifiers", async () => {
  let issued = 0;
  const family = rewriting((request, response) => {
    if (isToken(request) && ++issued === 2) return Response.json({ error: "invalid_grant" }, { status: 400 });
    return response;
  });
  assert.equal(await outcome("AS-24a", family, "AS-24b"), "not-verified");
});

// P1-6 (AS-30a-c): an error that is no decision (server_error, temporarily_unavailable) is not a refusal.
for (const error of ["server_error", "temporarily_unavailable"]) {
  test(`AS-30b and AS-30c: refusals that end in error=${error} are not passed as refused`, async () => {
    const family = reviewing((review) => ({
      ...review,
      finish: async (decision, revision) => {
        const response = await review.finish(decision, revision);
        return response.headers.get("location")?.includes("error=access_denied")
          ? new Response(null, {
              status: 302,
              headers: { location: (response.headers.get("location") ?? "").replace("access_denied", error) },
            })
          : response;
      },
    }));
    // Core 2546: each of these records is decided by the refusal of its own violation, and an error that is no decision
    // refuses nothing, so the ceiling, floor and minimum records are not passed. They stay Not verified (no refusal observed).
    for (const record of ["AS-30b", "AS-30c"]) {
      // biome-ignore lint/performance/noAwaitInLoops: Each record reads its own fixture run.
      assert.equal(await outcome("AS-30a", family, record), "not-verified", record);
    }
  });
}

// 6.11-2 and AS-30c: an owner who leaves no stream selected may be refused by the approval route itself (400 access_denied,
// no redirect). That answer is the refusal, and it issues no code, so it decides both records.
test("6.11-2 and AS-30c: a no-stream approval answered 400 access_denied by the approval route is a refusal", async () => {
  const family = reviewing((review) => ({
    ...review,
    finish: async (decision, revision) => {
      const response = await review.finish(decision, revision);
      return response.headers.get("location")?.includes("error=access_denied")
        ? Response.json({ error: "access_denied" }, { status: 400 })
        : response;
    },
  }));
  assert.equal(await outcome("AS-30a", family, "6.11-2"), "pass");
  assert.equal(await outcome("AS-30a", family, "AS-30c"), "pass");
});

// A 400 whose error is not a decision does not stand in for the refusal.
test("6.11-2: a 400 approval answer that is not a refusal code is not passed as refused", async () => {
  const family = reviewing((review) => ({
    ...review,
    finish: async (decision, revision) => {
      const response = await review.finish(decision, revision);
      return response.headers.get("location")?.includes("error=access_denied")
        ? Response.json({ error: "server_error" }, { status: 400 })
        : response;
    },
  }));
  assert.notEqual(await outcome("AS-30a", family, "6.11-2"), "pass");
});

/** A family whose approval, once the fixture has lost its eligible instance, is answered by `answer`. */
function afterEligibilityLoss(answer: (real: Response) => Response | Promise<Response>): AuthorizationFamily {
  const base = standIn();
  const setEligibility = base.controls?.setEligibility;
  assert.ok(setEligibility);
  let lost = false;
  const controlled: AuthorizationFamily = {
    ...base,
    controls: {
      ...base.controls,
      setEligibility: async (value) => {
        await setEligibility(value);
        lost = value === "no-instance";
      },
    },
  };
  return reviewing(
    (review) => ({
      ...review,
      finish: async (decision, revision) => {
        const response = await review.finish(decision, revision);
        return lost ? answer(response) : response;
      },
    }),
    controlled
  );
}

test("6.12-33: an approval refused in the owner's own answer stays within the review", async () => {
  const family = afterEligibilityLoss(() => Response.json({ error: "access_denied" }, { status: 400 }));
  assert.equal(await outcome("AS-15a", family, "6.12-33"), "pass");
});

test("6.12-33: a code issued after eligibility changed fails", async () => {
  const family = afterEligibilityLoss(
    () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://client.conformance.invalid/callback?code=issued&state=s" },
      })
  );
  assert.notEqual(await outcome("AS-15a", family, "6.12-33"), "pass");
});

test("6.12-33: a refusal sent to the client callback is left undecided", async () => {
  const family = afterEligibilityLoss(
    () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://client.conformance.invalid/callback?error=access_denied&state=s" },
      })
  );
  assert.equal(await outcome("AS-15a", family, "6.12-33"), "not-verified");
});

// P1-7 (AS-46): a reissued grant is narrower only if its authority lies inside the old grant's.
test("AS-46: a reissued grant with a single field outside the old grant is not narrower", async () => {
  const base = standIn();
  let redeemed = 0;
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      redeemed += 1;
      if (redeemed < 2) {
        return response;
      }
      const body = (await response.json()) as {
        authorization_details?: { grant?: { streams?: { fields?: string[] }[] } }[];
      };
      const row = body.authorization_details?.[0]?.grant?.streams?.[0];
      assert.ok(row);
      row.fields = ["unrequested_private_field"];
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
  assert.equal(await outcome("AS-46c", family, "AS-46c"), "fail");
});

// P2 (7.2-13): with no earlier step that affected a choice there is nothing to bind; that is a missing fixture, not a failure.
test("7.2-13: no earlier step that affected the owner's choice is Not verified, not a failure", async () => {
  const family = reviewing((review) => ({
    ...review,
    earlierSteps: (review.earlierSteps ?? []).map((step) => ({ ...step, affectedChoice: false })),
  }));
  assert.equal(await outcome("7.2-13", family), "not-verified");
});

interface TokenGrant {
  authorization_details?: { grant?: { streams?: { name: string; fields: string[] }[] } }[];
}

/** A target whose issued grant streams pass through `change`. */
function regranting(
  change: (streams: { name: string; fields: string[] }[]) => void,
  base: AuthorizationFamily = standIn()
): AuthorizationFamily {
  return rewriting(async (request, response) => {
    if (!(isToken(request) && response.status === 200)) {
      return response;
    }
    const body = (await response.json()) as TokenGrant;
    const streams = body.authorization_details?.[0]?.grant?.streams;
    if (streams) {
      change(streams);
    }
    return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
  }, base);
}

// P1-5 (AS-4): the preset and the wildcard expand to exactly what the declaration names.
test("AS-4: a preset grant that carries more streams than the preset declares fails", async () => {
  const family = regranting((streams) => {
    const [first] = streams;
    if (streams.length === 1 && first) {
      streams.push({ ...first, name: "fixture_optional" });
    }
  });
  assert.equal(await outcome("AS-4", family), "fail");
});

test("AS-4: a wildcard expansion with a field the declaration never named fails, shown identically in review", async () => {
  const add = (rows: { fields: readonly string[] }[]) => {
    const [first] = rows;
    if (rows.length > 1 && first) {
      (first as { fields: string[] }).fields = [...first.fields, "undeclared_extra_field"];
    }
  };
  const base = reviewing((review) => {
    if (review.shown) {
      add(review.shown.streams as never);
    }
    return review;
  });
  assert.equal(
    await outcome(
      "AS-4",
      regranting((streams) => add(streams), base)
    ),
    "fail"
  );
});

test("AS-3a keeps prototype request and review methods", async () => {
  const base = standIn();
  const { request, review, ...members } = base;
  assert.ok(review);
  const method = review;
  class PrototypeFamily {
    // biome-ignore lint/style/useThisInClassMethods: the methods must live on the prototype, which is what this test covers.
    request(...args: Parameters<AuthorizationFamily["request"]>) {
      return request.call(base, ...args);
    }
    // biome-ignore lint/style/useThisInClassMethods: the methods must live on the prototype, which is what this test covers.
    review(...args: Parameters<NonNullable<AuthorizationFamily["review"]>>) {
      return method.call(base, ...args);
    }
  }
  assert.equal(await outcome("AS-3a", Object.assign(new PrototypeFamily(), members)), "pass");
});

test("AS-29d fails when only the repeat shares the other sector's subject", async () => {
  let grants = 0;
  const family = rewriting(async (request, response) => {
    if (!isToken(request) || response.status !== 200) return response;
    const body = (await response.clone().json()) as {
      authorization_details?: { grant?: { subject?: Record<string, unknown> } }[];
    };
    const grant = body.authorization_details?.[0]?.grant;
    if (!grant) return response;
    grants++;
    if (grants > 3) return response;
    grant.subject = { ...grant.subject, id: grants === 1 ? "first-fixture-subject" : "shared-fixture-subject" };
    return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
  });
  assert.equal(await outcome("AS-29a", { ...family, controls: {} }, "AS-29d"), "fail");
  assert.ok(grants >= 3);
});

test("AS-3 accepts a decoded 401 invalid_client refusal without grant members", async () => {
  const base = standIn();
  let intercepted = false;
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      if (isToken(request)) {
        const form = await request.clone().formData();
        if (form.get("code_verifier") === "") {
          intercepted = true;
          return Response.json({ error: "invalid_client" }, { status: 401 });
        }
      }
      return base.request(request);
    },
  };
  assert.equal(await outcome("AS-3a", family), "pass");
  assert.equal(intercepted, true);
});

test("AS-4 reports a decoded invalid_grant refusal of an approved code as failure", async () => {
  let exchanges = 0;
  const family = rewriting((request, response) => {
    if (isToken(request)) {
      exchanges += 1;
      if (exchanges === 1) {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
    }
    return response;
  });
  assert.equal(await outcome("AS-4", family), "fail");
});

test("AS-15 reports an unavailable stale approval as not-verified", async () => {
  const family = reviewing((review) => ({
    ...review,
    finish: async (decision, revision) =>
      revision === review.revision ? review.finish(decision, revision) : new Response(null, { status: 503 }),
  }));
  assert.equal(await outcome("AS-15a", family, "AS-15c"), "not-verified");
});

test("AS-15 leaves a stale-approval redirect without a decoded callback unresolved", async () => {
  const family = reviewing((review) => ({
    ...review,
    finish: async (decision, revision) =>
      revision === review.revision ? review.finish(decision, revision) : new Response(null, { status: 302 }),
  }));
  assert.equal(await outcome("AS-15a", family, "AS-15c"), "not-verified");
});

test("AS-3: a decoded proof-less token issuance fails before refusal classification", async () => {
  let exchanges = 0;
  const family = rewriting((request, response) => {
    if (!isToken(request)) {
      return response;
    }
    exchanges += 1;
    if (exchanges === 2) {
      return Response.json({ access_token: "fake-proofless-token", token_type: "Bearer" });
    }
    return response;
  });
  assert.equal(await outcome("AS-3a", family), "fail");
});

test("AS-15: a wrong decoded eligibility decision survives a later transient probe", async () => {
  let finishes = 0;
  const base = standIn();
  const setEligibility = base.controls?.setEligibility;
  assert.ok(setEligibility);
  let lostEligibility = false;
  const controlled: AuthorizationFamily = {
    ...base,
    controls: {
      ...base.controls,
      setEligibility: async (value) => {
        if (value === "eligible" && lostEligibility) {
          throw new Error("fixture reset unavailable");
        }
        await setEligibility(value);
        lostEligibility = value === "no-instance";
      },
    },
  };
  const family = reviewing(
    (review) => ({
      ...review,
      finish: async (decision, revision) => {
        finishes += 1;
        if (finishes === 4) {
          return new Response(null, { status: 429 });
        }
        const response = await review.finish(decision, revision);
        if (finishes !== 3) {
          return response;
        }
        const location = new URL(response.headers.get("location") ?? "https://client.conformance.invalid/callback");
        location.searchParams.set("error", "invalid_request");
        return new Response(null, { status: 302, headers: { location: location.href } });
      },
    }),
    controlled
  );
  assert.equal(await outcome("AS-15a", family, "AS-15c"), "fail");
});

test("AS-15b has no grant to compare when a token response omits the Core result", async () => {
  const family = rewriting(async (request, response) => {
    if (!(isToken(request) && response.ok)) {
      return response;
    }
    const { authorization_details: _grant, ...token } = (await response.json()) as Record<string, unknown>;
    return Response.json(token);
  });
  assert.equal(await outcome("AS-15a", family, "AS-15b"), "not-verified");
});

test("AS-31a rejects changed issued retention independently from retention grammar", async () => {
  const family = rewriting(async (request, response) => {
    if (!(isToken(request) && response.ok)) {
      return response;
    }
    const body = (await response.json()) as {
      authorization_details: { grant: { retention: object; streams: { fields: string[] }[] } }[];
    };
    const grant = body.authorization_details[0]?.grant;
    assert.ok(grant);
    grant.retention = { ...grant.retention, max_duration: "P120D" };
    return Response.json(body);
  });
  assert.equal(await outcome("AS-31a", family), "fail");
  // The retention grammar (AS-31b) is the nine-form case's record, and a changed grant does not touch it.
  assert.equal(await outcome("7.24-3", family, "AS-31b"), "pass");
});

test("AS-4: a review whose terms the suite could not read leaves the expansion unobserved, not failed", async () => {
  const unread = reviewing((review) => ({ ...review, shown: null }));
  assert.equal(await outcome("AS-4", unread), "not-verified");
  // What the grants alone show still decides: a grant that carries an extra stream fails with no review to compare.
  const extra = regranting((streams) => {
    const [first] = streams;
    if (streams.length === 1 && first) {
      streams.push({ ...first, name: "fixture_optional" });
    }
  }, unread);
  assert.equal(await outcome("AS-4", extra), "fail");
});

test("AS-4 accepts a reordered explicit wildcard expansion", async () => {
  const family = rewriting(async (request, response) => {
    if (!(isToken(request) && response.ok)) {
      return response;
    }
    const body = (await response.json()) as {
      authorization_details: { grant: { retention: object; streams: { fields: string[] }[] } }[];
    };
    const rows = body.authorization_details[0]?.grant.streams;
    assert.ok(rows);
    rows.reverse();
    for (const row of rows) {
      row.fields.reverse();
    }
    return Response.json(body);
  });
  assert.equal(await outcome("AS-4", family), "pass");
});

test("AS-3 accepts an issuer parameter alongside the protected callback code", async () => {
  const family = reviewing((review) => ({
    ...review,
    async finish(...args) {
      const response = await review.finish(...args);
      const location = response.headers.get("location");
      if (!location) {
        return response;
      }
      const callback = new URL(location);
      if (!callback.searchParams.has("code")) {
        return response;
      }
      callback.searchParams.set("iss", "https://issuer.invalid");
      const headers = new Headers(response.headers);
      headers.set("location", callback.href);
      return new Response(response.body, { status: response.status, headers });
    },
  }));
  assert.equal(await outcome("AS-3a", family), "pass");
});

// Since 7a903f5abf the case sends resources beside two handles the AS issued; with no second handle it stays Not verified.
test("AS-11b requires an observation with resources and two selected instance handles", async () => {
  const base = standIn();
  const { otherSourceInstance: _secondHandle, ...oneHandleControls } = base.controls ?? {};
  const oneHandle = { ...base, controls: oneHandleControls };
  assert.equal(await outcome("AS-11a", oneHandle, "AS-11b"), "not-verified");
  assert.equal(await outcome("AS-11a", standIn(), "AS-11b"), "pass");
  assert.equal(await outcome("AS-11a", standIn(), "AS-11c"), "pass");
});

test("AS-31c accepts equivalent prose about the identifiers in each disclosed record", async () => {
  const family = reviewing((review) => ({
    ...review,
    renderedHtml: (review.renderedHtml ?? "").replace(
      "Envelope identifiers are included in every disclosed record.",
      "Every disclosed record includes its envelope identifiers."
    ),
  }));
  assert.equal(await outcome("AS-31a", family, "AS-31c"), "pass");
});

test("AS-3 refuses private result context smuggled into an OAuth callback", async () => {
  const family = reviewing((review) => ({
    ...review,
    async finish(...args) {
      const response = await review.finish(...args);
      const location = response.headers.get("location");
      if (!location) {
        return response;
      }
      const callback = new URL(location);
      if (!callback.searchParams.has("code")) {
        return response;
      }
      callback.searchParams.set("subject_id", "fixture-owner");
      const headers = new Headers(response.headers);
      headers.set("location", callback.href);
      return new Response(response.body, { status: response.status, headers });
    },
  }));
  assert.equal(await outcome("AS-3a", family), "fail");
});

test("AS-31c fails an explicitly negated envelope disclosure", async () => {
  const family = reviewing((review) => ({
    ...review,
    renderedHtml: (review.renderedHtml ?? "").replace(
      "Envelope identifiers are included in every disclosed record.",
      "It is false that every disclosed record includes its envelope identifiers."
    ),
  }));
  assert.equal(await outcome("AS-31a", family, "AS-31c"), "fail");
});

test("AS-28 does not credit a negated statement about records leaving the time window", async () => {
  const family = reviewing((review) => {
    const text = review.shown?.timeExplanation;
    if (!(text && review.shown && review.artifact)) {
      return review;
    }
    const explanation = text.replace("see records leave", "never see records leave");
    assert.notEqual(explanation, text);
    return {
      ...review,
      shown: { ...review.shown, timeExplanation: explanation },
      artifact: { ...review.artifact, timeExplanation: explanation },
    };
  });
  // The negation contradicts only the records-leave disclosure (AS-28d); the bounds and meaning (AS-28a) are unchanged.
  assert.equal(await outcome("AS-28a", family, "AS-28d"), "fail");
  assert.equal(await outcome("AS-28a", family, "AS-28a"), "pass");
});

// 7.2-13: a target that reads retained display values back through an owner route supplies them as `retainedDisplay`.
test("7.2-13: the retained display values an owner route returned decide whether earlier text was kept", async () => {
  const kept = reviewing((review) => ({
    ...review,
    retained: () => Promise.resolve(null),
    retainedDisplay: async () => (review.earlierSteps ?? []).map(({ label }) => label),
  }));
  assert.equal(await outcome("7.2-13", kept), "pass");
  const dropped = reviewing((review) => ({
    ...review,
    retained: () => Promise.resolve(null),
    retainedDisplay: async () => [],
  }));
  assert.equal(await outcome("7.2-13", dropped), "fail");
});
