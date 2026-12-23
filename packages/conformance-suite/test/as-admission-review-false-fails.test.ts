// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { OwnerPageRefusal } from "../src/harness/owner-page-notice.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { DECLARATION_ADMISSION_CASES } from "../src/tests/declaration-admission.ts";
import { VIEW_CASES } from "../src/tests/views.ts";
import { legacyDetail, legacyOutcomeName, runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

async function familyCase(
  suffix: string,
  edit: (request: Request, base: AuthorizationFamily) => Response | null | Promise<Response | null>
) {
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(suffix));
  assert.ok(probe, suffix);
  const base = createAuthorizationStandIn();
  const authorization: AuthorizationFamily = {
    ...base,
    async request(request) {
      return (await edit(request.clone(), base)) ?? (await base.request(request));
    },
  };
  const verdicts = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  return Object.fromEntries(
    verdicts.map(({ caseId, outcome }) => [
      caseId.includes("@") ? caseId.split("@").at(-1) : caseId.split("/")[0],
      outcome,
    ])
  );
}

test("optional noninteractive flow and local callback error page do not create AS-52 failures", async () => {
  const result = await familyCase("-owner-independent-entry-points", (request) => {
    const query = new URL(request.url).searchParams;
    if (query.get("prompt") === "none") {
      return new Response("This optional prompt mode is not supported", { status: 400 });
    }
    if (query.get("redirect_uri") === "https://unregistered.conformance.invalid/") {
      // A 200 page could be the sign-in step that redirects later; only a client-error page is a terminal refusal.
      return new Response("The callback was refused", { status: 400 });
    }
    return null;
  });
  // prompt=none is optional (Core 1236 binds every supported entry point); an AS that refuses it is judged on POST /authorize.
  assert.equal(result["AS-52a"], "pass");
  assert.equal(result["AS-52b"], "pass");
  assert.equal(result["AS-52c"], "pass");
});

async function submitted(request: Request) {
  if (
    request.method !== "POST" ||
    !request.headers.get("content-type")?.includes("application/x-www-form-urlencoded")
  ) {
    return null;
  }
  return new URLSearchParams(await request.text());
}

test("malformed hosted identity gives a credible refusal without a fixed HTTP status", async () => {
  const result = await familyCase("-hosted-identity-and-policy", async (request, base) => {
    const params = await submitted(request);
    if (params && params.get("client_id") === base.hostedClients?.invalid.id) {
      return Response.json({ error: "invalid_client" }, { status: 422 });
    }
    return null;
  });
  assert.equal(result["AS-50b"], "pass");
});

test("a malformed hosted identity refused as invalid_request stays distinct from a policy denial (Core 1023, item 50)", async () => {
  const result = await familyCase("-hosted-identity-and-policy", async (request, base) => {
    const params = await submitted(request);
    if (params && params.get("client_id") === base.hostedClients?.invalid.id) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (params && params.get("client_id") === base.hostedClients?.policyDenied.id) {
      return Response.json({ error: "unauthorized_client" }, { status: 400 });
    }
    return null;
  });
  assert.equal(result["AS-50b"], "pass");
});

test("a malformed hosted identity refused with the policy-denial code is a misclassification", async () => {
  const result = await familyCase("-hosted-identity-and-policy", async (request, base) => {
    const params = await submitted(request);
    if (params && params.get("client_id") === base.hostedClients?.invalid.id) {
      return Response.json({ error: "unauthorized_client" }, { status: 400 });
    }
    return null;
  });
  assert.equal(result["AS-50b"], "fail");
});

test("optional AS policy for whitespace-only descriptions does not decide the omission probe", async () => {
  const result = await familyCase("-extension-purpose", async (request) => {
    const query = await submitted(request);
    if (query?.get("authorization_details")?.includes('"purpose_description":" "')) {
      return Response.json({ request_uri: "urn:synthetic:blank", expires_in: 60 }, { status: 201 });
    }
    return null;
  });
  assert.equal(result["AS-6b"], "pass");
});

test("unsupported detail type has its own verdict and does not poison the valid AS-1 controls", async () => {
  const result = await familyCase("-rar-envelope", async (request) => {
    const params = await submitted(request);
    if (params?.get("authorization_details")?.includes("/unknown-type")) {
      return Response.json({ request_uri: "urn:synthetic:unknown", expires_in: 60 }, { status: 201 });
    }
    return null;
  });
  assert.equal(result["AS-1"], "pass");
  assert.equal(result["8.4-3"], "fail");
});

test("the unknown-type probe is one entry, so refusing every multi-entry request cannot pass it (Core 1333)", async () => {
  const sizes: number[] = [];
  const result = await familyCase("-rar-envelope", async (request) => {
    const params = await submitted(request);
    const details = params?.get("authorization_details");
    if (details?.includes("/unknown-type")) {
      sizes.push((JSON.parse(details) as unknown[]).length);
    }
    return null;
  });
  assert.ok(sizes.length > 0, "the probe reached the target");
  assert.deepEqual([...new Set(sizes)], [1]);
  assert.equal(result["AS-1"], "pass");
  assert.equal(result["8.4-3"], "pass");
});

test("a refused baseline declaration does not decide invalid declaration probes", async () => {
  const probe = DECLARATION_ADMISSION_CASES.find(({ caseId }) => caseId.endsWith("/invalid-embedded-schema-refused"));
  assert.ok(probe);
  const adapter = {
    submitDeclarationDocument: async () => ({ accepted: false, decisionSource: "in-process-fixture" }),
  } as unknown as TargetAdapter;
  const verdict = await runCase(probe, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", legacyDetail(verdict));
});

for (const status of [429, 503]) {
  test(`a valid view selection receiving HTTP ${status} does not decide AS-12`, async () => {
    const probe = VIEW_CASES.find(({ caseId }) => caseId === "AS-12/view-within-declared-schema");
    assert.ok(probe);
    const adapter = {
      capabilities: { views: true },
      declaredViews: async () => [{ stream: "books", view: "summary", fields: ["id"] }],
      submitSelection: async () => ({ status }),
    } as unknown as TargetAdapter;
    const verdict = await runCase(
      probe,
      makeContext(adapter, [
        { name: "books", fields: ["id"], primaryKey: ["id"], semantics: "mutable_state", recordCount: 1 },
      ])
    );
    assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", legacyDetail(verdict));
  });
}

test("an admitted PAR receipt without correlated review is not a valid AS-27c control", async () => {
  const result = await familyCase("-public-validation-error-only-for-public-invalidity", async (request) => {
    // The receipt names no stored request: opening it shows a page that is neither a review nor a refusal. Since
    // 87f15ea7ce the case reads each control's final answer, and the stand-in would answer the unknown request_uri with
    // invalid_request_uri, a refusal of the valid control.
    if (new URL(request.url).searchParams.get("request_uri") === "urn:synthetic:no-review") {
      return new Response("<p>Sign in to continue.</p>", { status: 200, headers: { "content-type": "text/html" } });
    }
    const params = await submitted(request);
    const selection = params?.get("authorization_details");
    const detail = selection ? JSON.parse(selection)[0] : null;
    const range = detail?.streams?.[0]?.time_range;
    return range && range.since < range.until
      ? Response.json({ request_uri: "urn:synthetic:no-review", expires_in: 60 }, { status: 201 })
      : null;
  });
  assert.equal(result["AS-27c"], "not-verified");
});

test("a grant may omit an Appendix A description and ordinary display fields, and normalize expiry", async () => {
  const result = await familyCase("-complete-grant-and-protected-delivery", async (request, base) => {
    if (new URL(request.url).pathname !== "/token") {
      return null;
    }
    const response = await base.request(request);
    if (response.status !== 200) {
      return response;
    }
    const body = (await response.json()) as {
      authorization_details?: {
        grant?: {
          expires_at?: string;
          purpose_description?: string;
          client?: { client_display?: { name?: string } };
        };
      }[];
    };
    const grant = body.authorization_details?.[0]?.grant;
    if (grant?.expires_at && grant.client?.client_display) {
      grant.expires_at = new Date(grant.expires_at).toISOString();
      Reflect.deleteProperty(grant, "purpose_description");
      Reflect.deleteProperty(grant.client.client_display, "name");
    }
    return Response.json(body, { status: response.status, headers: response.headers });
  });
  assert.equal(result["AS-3a"], "pass");
});

test("an omitted reference advertisement is Not verified but published malformed entries fail", async (t) => {
  const find = AUTHORIZATION_SERVER_CASES.find(({ caseId }) =>
    caseId.endsWith("/pre-registered-public-clients-carry-no-private-state")
  );
  assert.ok(find);
  const issuer = "https://fixture.invalid";
  const target = Object.defineProperty(new SelfTestAdapter(), "authorizationServerUrl", { value: issuer });
  let published: object = {};
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(
      Response.json({
        issuer,
        pdpp_registration_modes_supported: ["pre_registered_public"],
        ...published,
      })
    )
  );
  assert.equal(legacyOutcomeName((await runCase(find, makeContext(target, []))).outcome), "not-verified");
  published = { pdpp_pre_registered_public_clients: [{}] };
  assert.equal(legacyOutcomeName((await runCase(find, makeContext(target, []))).outcome), "fail");
});

test("AS-7 never returns Not applicable: its identity-rendering duty is unconditional, so absent public registration stays not run", async (t) => {
  const find = AUTHORIZATION_SERVER_CASES.find(({ caseId }) =>
    caseId.endsWith("/pre-registered-public-clients-carry-no-private-state")
  );
  assert.ok(find);
  const issuer = "https://fixture.invalid";
  const target = Object.defineProperty(new SelfTestAdapter(), "authorizationServerUrl", { value: issuer });
  let published: object = {};
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({ issuer, ...published })));
  assert.equal(legacyOutcomeName((await runCase(find, makeContext(target, []))).outcome), "not-verified");
  published = { pdpp_registration_modes_supported: ["dynamic"] };
  assert.equal(legacyOutcomeName((await runCase(find, makeContext(target, []))).outcome), "not-verified");
  // A malformed modes declaration is not evidence of absence.
  published = { pdpp_registration_modes_supported: [1, { x: true }] };
  assert.equal(legacyOutcomeName((await runCase(find, makeContext(target, []))).outcome), "not-verified");
  published = { pdpp_registration_modes_supported: "pre_registered_public" };
  assert.equal(legacyOutcomeName((await runCase(find, makeContext(target, []))).outcome), "not-verified");
  // An entry published without the mode is not Not applicable: the duty may bind it, so the case stays Not verified.
  published = { pdpp_pre_registered_public_clients: [{}] };
  assert.equal(legacyOutcomeName((await runCase(find, makeContext(target, []))).outcome), "not-verified");
});

/** The product accepts every request and refuses on the owner's page, by the client the request names. */
async function hostedRefusedOnPage(codes: { readonly invalid?: string; readonly policyDenied?: string }) {
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-hosted-identity-and-policy"));
  assert.ok(probe);
  const base = createAuthorizationStandIn();
  const page = "https://authorization.conformance.invalid/owner-page";
  const authorization: AuthorizationFamily = {
    ...base,
    async request(request) {
      const params = (await submitted(request.clone())) ?? new URL(request.url).searchParams;
      const client = params.get("client_id");
      const asked = client === base.hostedClients?.invalid.id ? "invalid" : client === base.hostedClients?.policyDenied.id ? "policyDenied" : undefined;
      if (!asked) return await base.request(request);
      return new URL(request.url).pathname === "/par"
        ? Response.json({ request_uri: `urn:synthetic:${asked}`, expires_in: 60 }, { status: 201 })
        : new Response(null, { status: 302, headers: { location: `${page}?${asked}` } });
    },
    async review(location, choice) {
      const asked = location.startsWith(page) ? (new URL(location).search.slice(1) as keyof typeof codes) : undefined;
      if (asked) throw new OwnerPageRefusal("authorization.review", { code: codes[asked] });
      return (await base.review?.(location, choice)) ?? null;
    },
  };
  const verdicts = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  return Object.fromEntries(verdicts.map(({ caseId, outcome }) => [caseId.includes("@") ? caseId.split("@").at(-1) : caseId.split("/")[0], outcome]));
}

test("hosted identity and policy refusals shown on the owner's page are read by their codes", async () => {
  const apart = await hostedRefusedOnPage({ invalid: "invalid_request", policyDenied: "unauthorized_client" });
  assert.equal(apart["AS-50a"], "pass");
  assert.equal(apart["6.R1023-1"], "pass");
  assert.equal(apart["AS-50b"], "pass");
  assert.equal((await hostedRefusedOnPage({ invalid: "unauthorized_client", policyDenied: "unauthorized_client" }))["AS-50b"], "fail");
  assert.equal((await hostedRefusedOnPage({ policyDenied: "unauthorized_client" }))["AS-50b"], "not-verified");
});
