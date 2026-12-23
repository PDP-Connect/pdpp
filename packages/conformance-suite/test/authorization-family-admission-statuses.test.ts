// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { PROCESSING_ABSENCE_RECORDS } from "../src/tests/authorization-profile-absence.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import {
  legacyDetail,
  legacyOutcomeName,
  runLegacyFamilyAssertions,
  runLegacyFamilyCase,
} from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

const found = (id: string) => {
  const testCase = AUTHORIZATION_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(testCase, id);
  return testCase;
};

for (const status of [429, 503]) {
  test(`provider-native admission reports a temporary HTTP ${status} as undecided`, async () => {
    const stand = createAuthorizationStandIn();
    let submissions = 0;
    const family: AuthorizationFamily = {
      ...stand,
      declarations: {
        ...stand.declarations,
        admit: async () => assert.fail("must not fall back to the alternate admission path"),
        servedResource: async () => "https://provider.example.test/data",
        submit: async () => ++submissions === 1
          ? { accepted: true, status: 201 }
          : { accepted: false, status },
      },
    };
    const [result] = await runLegacyFamilyAssertions(found("5.R936-2"), { families: { authorization: family } });
    assert.ok(result?.outcome === "not-verified", JSON.stringify(result));
    assert.match(result.missingInput, new RegExp(`HTTP ${status}`));
    assert.equal(submissions, 2);
  });
}

const bindingRows = [
  { label: "relabelled acceptance fails", replies: [201, 400, 201, 201], outcome: "fail" },
  { label: "relabelled refusal and matched acceptance pass", replies: [201, 400, 400, 201], outcome: "pass" },
  { label: "relabelled HTTP 503 is undecided", replies: [201, 400, 503], outcome: "not-verified", reason: /relabelled identifier probe answered HTTP 503/u },
  { label: "served-resource HTTP 429 is undecided", replies: [201, 400, 400, 429], outcome: "not-verified", reason: /served resource probe answered HTTP 429/u },
  { label: "two refusals with declared absence are not applicable", replies: [201, 400, 400, 400], outcome: "not-applicable", absent: true },
  { label: "two refusals without declared absence do not clear the binding", replies: [201, 400, 400, 400], outcome: "not-verified", reason: /absentCapabilities\.provider-native-source/u },
  { label: "accepting a mismatch fails even with declared absence", replies: [201, 201, 400], outcome: "fail", absent: true },
] as const;

for (const row of bindingRows) {
  test(`provider-native binding: ${row.label}`, async () => {
    const stand = createAuthorizationStandIn();
    const answers: number[] = [];
    const family: AuthorizationFamily = {
      ...stand,
      declarations: {
        ...stand.declarations,
        admit: async () => assert.fail("the binding judge must use the scripted declaration fixture"),
        servedResource: async () => "https://fixture.invalid/data",
        submit: async () => {
          const status = row.replies[answers.length];
          assert.ok(status !== undefined, "the binding judge stopped at the wrong observation");
          answers.push(status);
          return { accepted: status === 201, status };
        },
      },
    };
    const [result] = await runLegacyFamilyAssertions(found("5.R936-2"), {
      families: { authorization: family },
      ...("absent" in row && { applicability: { absentCapabilities: { "provider-native-source": { source: "Fixture declaration" } } } }),
    });
    assert.equal(result?.outcome, row.outcome, JSON.stringify(result));
    if ("reason" in row) {
      assert.ok(result?.outcome === "not-verified");
      assert.match(result.missingInput, row.reason);
    }
    assert.deepEqual(answers, [...row.replies]);
  });
}


/**
 * AS-21a judges its records apart, and 7-1477-1 is Not verified by design. The case's answer is the worst of its judged
 * records: a failure wins, then any open record, then a pass.
 */
async function asCase(
  testCase: NonNullable<ReturnType<typeof found>>,
  adapter: Parameters<typeof runLegacyFamilyAssertions>[1]
): Promise<LegacyAssertionResult> {
  const judged = (await runLegacyFamilyAssertions(testCase, adapter)).filter(
    ({ caseId }) => !caseId.endsWith("@7-1477-1")
  );
  return (
    judged.find(({ outcome }) => outcome === "fail") ??
    judged.find(({ outcome }) => outcome !== "pass") ??
    judged[0] ?? {
      caseId: testCase.caseId,
      outcome: "not-verified",
      missingInput: "No judged record",
    }
  );
}

/**
 * The stand-in behind a front that, while the persisted state it was last given is unsupported, answers every
 * request to the authorization routes with `status` instead of the stand-in's own refusal.
 */
function blockedWith(status: number, leaks = false, error = "server_error"): AuthorizationFamily {
  const stand = createAuthorizationStandIn();
  let blocked = false;
  const controls = {
    ...stand.controls,
    loadAuthorizationState: async (state: unknown) => {
      const loaded = (await stand.controls?.loadAuthorizationState?.(state)) === true;
      blocked = !loaded;
      return loaded;
    },
  };
  return {
    ...stand,
    controls,
    introspect: async (token: string) => {
      const result = await stand.introspect?.(token);
      return leaks && blocked ? { ...(result as object), active: true } : result;
    },
    request: async (request: Request) => {
      const response = await stand.request(request);
      const { pathname } = new URL(request.url);
      return blocked && request.method !== "GET" && pathname !== "/token" && pathname !== "/introspect"
        ? new Response(JSON.stringify({ error }), { status })
        : response;
    },
  };
}

test("AS-21 does not take a server error as a refusal of the route", async () => {
  const result = await asCase(found("AS-21a"), { families: { authorization: blockedWith(503) } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
});

test("AS-21 does not treat a temporary outage as a route decision", async () => {
  const result = await asCase(found("AS-21a"), {
    families: { authorization: blockedWith(503, false, "temporarily_unavailable") },
  });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
});

test("AS-21 still passes when the route refuses with a client-error decision", async () => {
  const result = await asCase(found("AS-21a"), {
    families: { authorization: blockedWith(400, false, "invalid_request") },
  });
  assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
});

/** The stand-in behind a target whose reader refuses damaged state by not coming up: it serves nothing until a clean load. */
function refusesToServe(diagnostic: string | undefined): AuthorizationFamily {
  const stand = createAuthorizationStandIn();
  let down = false;
  const unreachable = async (): Promise<never> => {
    throw new TypeError("fetch failed");
  };
  return {
    ...stand,
    controls: {
      ...stand.controls,
      loadAuthorizationState: async (state: unknown) => {
        const loaded = (await stand.controls?.loadAuthorizationState?.(state)) === true;
        down = !loaded;
        return loaded || diagnostic === undefined ? loaded : { refusedToServe: true as const, diagnostic };
      },
    },
    introspect: async (token: string) => (down ? unreachable() : stand.introspect?.(token)),
    request: async (request: Request) => (down ? unreachable() : stand.request(request)),
  };
}

test("AS-21 passes a target that refuses damaged state by not serving, when its own diagnostic says so", async () => {
  const result = await asCase(found("AS-21a"), {
    families: { authorization: refusesToServe("Persisted PDPP authorization state is version 999, which this build cannot validate") },
  });
  assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
});

test("AS-21 does not take silence as a refusal when the target gave no diagnostic", async () => {
  const result = await asCase(found("AS-21a"), { families: { authorization: refusesToServe(undefined) } });
  assert.notEqual(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
});

test("AS-21 fails an observed reconstruction of authority even when the route answered with a server error", async () => {
  const result = await asCase(found("AS-21a"), { families: { authorization: blockedWith(503, true) } });
  assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
});

// ---- AS-36d: only a structured terminal OAuth denial is the allowed refusal of a supported permission.

const processingCase = () => found("AS-36d");
const verdicts = async (family: AuthorizationFamily) =>
  Object.fromEntries(
    (await runLegacyFamilyAssertions(processingCase(), { families: { authorization: family } })).map((result) => [
      result.caseId.split("@")[1],
      result,
    ])
  );

/** A target that supports a permission; `answer` replaces what its authorization endpoint says to a permission request. */
function permissionRequest(
  answer: (request: Request) => Response | undefined,
  finish?: (response: Response) => Response
): AuthorizationFamily {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  let permissionPending = false;
  return {
    ...stand,
    request: async (request: Request) => {
      const asked =
        request.method === "GET" &&
        new URL(request.url).searchParams.get("authorization_details")?.includes("processing_permissions");
      if (asked) {
        permissionPending = true;
        const replaced = answer(request);
        if (replaced) {
          return replaced;
        }
      }
      return await stand.request(request);
    },
    review:
      stand.review &&
      (async (location, choice) => {
        const review = await stand.review?.(location, choice);
        return review && finish && permissionPending
          ? {
              ...review,
              finish: async (...args: Parameters<typeof review.finish>) => finish(await review.finish(...args)),
            }
          : review;
      }),
  } as AuthorizationFamily;
}

const callbackTo = (query: string) =>
  new Response(null, {
    status: 302,
    headers: {
      location: `${createAuthorizationStandIn().client.redirectUri}?state=synthetic-authorization-state${query}`,
    },
  });

for (const [name, answer, finish] of [
  ["a 503 from the authorization endpoint", () => new Response("down", { status: 503 }), undefined],
  ["a callback with neither a code nor an OAuth error", () => undefined, () => callbackTo("")],
] as const) {
  test(`AS-36d does not count ${name} as a refusal`, async () => {
    const results = await verdicts(permissionRequest(answer, finish));
    assert.equal(legacyOutcomeName(results["AS-36d"]?.outcome), "not-verified", JSON.stringify(results["AS-36d"]));
    assert.equal(legacyOutcomeName(results["6.8-24b"]?.outcome), "pass", JSON.stringify(results["6.8-24b"]));
  });
}

for (const [name, answer, finish] of [
  [
    "a structured 400 OAuth error",
    () => Response.json({ error: "invalid_authorization_details" }, { status: 400 }),
    undefined,
  ],
  ["a callback carrying an OAuth error", () => undefined, () => callbackTo("&error=access_denied")],
] as const) {
  test(`AS-36d still accepts ${name} as the allowed refusal`, async () => {
    const results = await verdicts(permissionRequest(answer, finish));
    assert.equal(legacyOutcomeName(results["AS-36d"]?.outcome), "pass", JSON.stringify(results["AS-36d"]));
  });
}

test("AS-36d fails an observed surplus permission even when the token or the introspection is missing", async () => {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  const family: AuthorizationFamily = {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      if (!(request.method === "POST" && new URL(request.url).pathname === "/token" && response.status === 200)) {
        return response;
      }
      const body = (await response.clone().json()) as {
        access_token?: string;
        authorization_details?: { grant?: Record<string, unknown> }[];
      };
      const [first] = body.authorization_details ?? [];
      if (first?.grant?.processing_permissions !== undefined) {
        first.grant.processing_permissions = [
          ...(first.grant.processing_permissions as string[]),
          "urn:conformance:processing:extra",
        ];
      }
      const { access_token: _withheld, ...withoutToken } = body;
      return new Response(JSON.stringify(first?.grant?.processing_permissions === undefined ? body : withoutToken), {
        status: response.status,
        headers: response.headers,
      });
    },
  };
  const results = await verdicts(family);
  assert.equal(legacyOutcomeName(results["AS-36d"]?.outcome), "fail", JSON.stringify(results["AS-36d"]));
});

test("7.4-4 does not mistake a callable identifier control for independent receipt evidence", async () => {
  const stand = createAuthorizationStandIn();
  const family: AuthorizationFamily = {
    ...stand,
    controls: {
      ...stand.controls,
      identifierForElection: async () => assert.fail("A canonical receipt case cannot call the election control"),
    },
  };
  const result = await runLegacyFamilyCase(found("7.4-4"), { families: { authorization: family } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
});

test("7.4-4 remains not-verified when the owner-election identifier witness is missing", async () => {
  const stand = createAuthorizationStandIn();
  const { identifierForElection: _witness, ...controls } = stand.controls;
  const family = { ...stand, controls } as AuthorizationFamily;
  const result = await runLegacyFamilyCase(found("7.4-4"), { families: { authorization: family } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
});

test("AS-14 reports an unregistered advertisement independently from reserved-permission refusal", async () => {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  const results = await runLegacyFamilyAssertions(found("AS-14a"), { families: { authorization: stand } });
  const outcomes = Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]));
  assert.deepEqual(outcomes, {
    "AS-14a": "pass",
    "AS-14b": "fail",
    "AS-14c": "pass",
    "6.8-1": "pass",
    "6.8-2": "pass",
    // Since 672d4e9905, 6.8-3 (Core 1144) also reads the advertisement: an unregistered advertised permission fails it.
    "6.8-3": "fail",
    ...Object.fromEntries(PROCESSING_ABSENCE_RECORDS.map((id) => [id, "not-verified"])),
  });
});

test("AS-14 leaves a rate-limited reserved-permission probe not-verified", async () => {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  const family: AuthorizationFamily = {
    ...stand,
    request: async (request) => {
      const queryDetails = new URL(request.url).searchParams.get("authorization_details") ?? "";
      const form = request.method === "POST" ? await request.clone().formData() : undefined;
      const details = `${queryDetails} ${form?.get("authorization_details") ?? ""}`;
      if (details.includes("pdpp.dev/processing/ai_training")) {
        return new Response("rate limited", { status: 429 });
      }
      return stand.request(request);
    },
  };
  const results = await runLegacyFamilyAssertions(found("AS-14a"), { families: { authorization: family } });
  // Every record the rate-limited probes decide reads Not verified. AS-14b (Core 2527) and, since 672d4e9905, the
  // advertise half of 6.8-3 (Core 1144) are judged on the metadata: the supported stand-in advertises a permission with
  // no registered definition, which a rate limit cannot excuse.
  const metadataJudged = ["@AS-14b", "@6.8-3"];
  const probeJudged = results.filter(({ caseId }) => !metadataJudged.some((suffix) => caseId.endsWith(suffix)));
  assert.ok(
    probeJudged.length > 0 && probeJudged.every(({ outcome }) => outcome === "not-verified"),
    JSON.stringify(results)
  );
  for (const suffix of metadataJudged) {
    assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith(suffix))?.outcome), "fail", suffix);
  }
});

for (const status of [400, 429]) {
  test(`AS-14 leaves an undecoded reserved permission HTTP ${status} not-verified after a decoded control`, async () => {
    const adapter = new SelfTestAdapter();
    adapter.submitSelection = async (request) =>
      request.processingPermissions?.includes("https://pdpp.dev/processing/ai_training")
        ? { status }
        : { status: 201, body: { request_uri: "urn:fixture:review" } };
    const testCase = AUTHORIZATION_SERVER_CASES.find(
      ({ caseId }) => caseId === "AS-14/reserved-ai-training-permission-refused"
    );
    assert.ok(testCase);
    const stream: SeededStream = {
      name: "fixture-stream",
      fields: ["id"],
      primaryKey: ["id"],
      recordCount: 1,
      semantics: "append_only",
    };
    const result = await runCase(testCase, makeContext(adapter, [stream]));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

for (const status of [401, 503]) {
  test(`AS-18 leaves an undecoded introspection HTTP ${status} reply not-verified`, async (context) => {
    let port = 0;
    const server = createServer((request, response) => {
      if (request.url?.startsWith("/.well-known/oauth-authorization-server")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ introspection_endpoint: `http://127.0.0.1:${port}/introspect` }));
        return;
      }
      if (request.url === "/introspect" && request.headers.authorization?.startsWith("Basic ")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ active: true }));
        return;
      }
      response.writeHead(status);
      response.end();
    });
    const address = await listenLoopback(server);
    ({ port } = address);
    context.after(() => closeLoopback(server));
    const base = new SelfTestAdapter();
    const overrides = {
      authorizationServerUrl: `http://127.0.0.1:${port}`,
      introspectionCredentials: { clientId: "fixture-rs", clientSecret: "fixture-secret" },
      capabilities: { ...base.capabilities, separatedDeployment: true },
      applicability: {
        topology: {
          state: "separated" as const,
          evidence: [
            {
              kind: "verified-metadata" as const,
              source: "fixture",
              observedState: "separated" as const,
              sha256: "4".repeat(64),
            },
          ],
        },
      },
      issueGrant: async () => ({ accessToken: "synthetic-access-token" }),
    };
    const adapter = new Proxy(base, {
      get(target, property) {
        return property in overrides
          ? overrides[property as keyof typeof overrides]
          : Reflect.get(target, property, target);
      },
    }) as TargetAdapter;
    const testCase = AUTHORIZATION_SERVER_CASES.find(
      ({ caseId }) => caseId === "AS-18/introspection-requires-authentication"
    );
    assert.ok(testCase);
    const stream: SeededStream = {
      name: "fixture-stream",
      fields: ["id"],
      primaryKey: ["id"],
      recordCount: 1,
      semantics: "append_only",
    };
    const result = await runCase(testCase, makeContext(adapter, [stream]));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

for (const [status, error] of [
  [401, ""],
  [429, "temporarily_unavailable"],
  [302, ""],
] as const) {
  test(`AS-21 leaves the route unverified from HTTP ${status} without a decisive response`, async () => {
    const result = await asCase(found("AS-21a"), {
      families: { authorization: blockedWith(status, false, error) },
    });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
}

test("AS-21 observes the fixture's structured persisted-state rejection with and without PAR", async () => {
  await Promise.all(
    [true, false].map(async (pushedRequests) => {
      const family = createAuthorizationStandIn(undefined, { pushedRequests });
      const result = await asCase(found("AS-21a"), { families: { authorization: family } });
      assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
    })
  );
});

test("historical narrowing injection witnesses AS-46c", async () => {
  const family = createAuthorizationStandIn();
  family.fault("AS-46c");
  const results = await runLegacyFamilyAssertions(found("AS-46c"), { families: { authorization: family } });
  assert.equal(results.length, 1);
  assert.equal(legacyOutcomeName(results[0]?.outcome), "fail");
});

test("AS-14 pass records the decoded selection refusal as its evidence, and an accepted reserved permission still fails", async () => {
  const adapter = new SelfTestAdapter();
  const testCase = AUTHORIZATION_SERVER_CASES.find(
    ({ caseId }) => caseId === "AS-14/reserved-ai-training-permission-refused"
  );
  assert.ok(testCase);
  const stream: SeededStream = {
    name: "fixture-stream",
    fields: ["id"],
    primaryKey: ["id"],
    recordCount: 1,
    semantics: "append_only",
  };
  const sent = { method: "POST", url: "https://fixture.invalid/par", headerNames: ["content-type"] };
  const ordinary = { status: 201, body: { request_uri: "urn:fixture:review" }, request: sent };
  adapter.submitSelection = async (request) =>
    request.processingPermissions?.includes("https://pdpp.dev/processing/ai_training")
      ? {
          status: 400,
          errorCode: "invalid_authorization_details",
          body: { error: "invalid_authorization_details" },
          request: sent,
        }
      : ordinary;
  const clean = await runCase(testCase, makeContext(adapter, [stream]));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
  assert.deepEqual(
    clean.evidence?.map(({ request, response }) => [request.method, request.headers, response.status]),
    [["POST", { "content-type": "<redacted>" }, 400]]
  );
  adapter.submitSelection = async () => ordinary;
  const faulty = await runCase(testCase, makeContext(adapter, [stream]));
  assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
});
