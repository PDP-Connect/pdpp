import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerDecisionDenyUrl, ownerDecisionReviewUrl } from "../src/harness/families/flip-auth-privacy.ts";
import { KIT_ADDRESS_NAMES } from "../src/harness/kit/kit-config.ts";
import { callRoute, type RouteContext } from "../src/harness/kit/route-template.ts";
import { reviewContract3 } from "../src/run/intake-3.ts";

test("intake accepts the address without case values, not a route that supplies them", () => {
  assert.ok(KIT_ADDRESS_NAMES.includes("ownerDecision"));
  const world = { suitePin: "", isKitFile: () => false, statementList: new Set<string>(), probesWritten: new Set<string>() };
  const base = { addresses: { ownerDecision: "{as}/authorize" } };
  const refusals = (parameters: Parameters<typeof reviewContract3>[1]) => reviewContract3({}, parameters, world).refusals
    .filter((message: string) => /ownerDecision|privacyDecision/u.test(message));
  assert.deepEqual(refusals(base), []);
  const negative = { ...base, routes: { privacyDecision: { as: "owner", method: "POST", url: "{as}/authorize/{sessionId}/{decision}" } } };
  assert.match(refusals(negative).join("\n"), /route privacyDecision.*section 6\.3/u);
});

test("the suite builds the deny address from the declared base and the session", () => {
  assert.equal(
    ownerDecisionDenyUrl("{as}/authorize", { as: "https://as.example/pdpp/v1" }, "sess 1"),
    "https://as.example/pdpp/v1/authorize/sess%201/deny"
  );
  assert.equal(ownerDecisionDenyUrl(undefined, { as: "https://as.example" }, "s"), undefined);
});

test("AS-52 builds the server review address from the declared owner-decision base and the session", () => {
  assert.equal(
    ownerDecisionReviewUrl("{as}/authorize", { as: "https://as.example/pdpp/v1" }, "sess 1"),
    "https://as.example/pdpp/v1/authorize/sess%201/review"
  );
  assert.equal(ownerDecisionReviewUrl(undefined, { as: "https://as.example" }, "s"), undefined);
});

test("only an opted-in owner route with a named source mints before the first recorded request", async (t) => {
  const base = "https://fixture.invalid";
  const trace: string[] = [];
  let refuseNext = false;
  t.mock.method(globalThis, "fetch", async (_url: Parameters<typeof fetch>[0], options?: RequestInit) => {
    assert.ok(new Headers(options?.headers).has("authorization"), "the owner request is authenticated");
    trace.push("request");
    const status = refuseNext ? 401 : 200;
    refuseNext = false;
    return Response.json({}, { status });
  });
  const route = { as: "owner", method: "POST", url: "{as}/decision", body: {} } as const;
  const values = { as: base, sourceAlias: "fixture-source" };
  const context: RouteContext = {
    credentials: { owner: "fixture-bootstrap" },
    origins: new Set([base]),
    secrets: {},
    async mintOwnerToken(input) {
      assert.equal(input.sourceAlias, "fixture-source");
      trace.push("mint");
      return "fixture-scoped";
    },
  };

  assert.equal((await callRoute(route, values, { ...context, scopedOwnerFirst: true })).reply.status, 200);
  assert.deepEqual(trace.splice(0), ["mint", "request"]);

  assert.equal((await callRoute(route, values, context)).reply.status, 200);
  assert.deepEqual(trace.splice(0), ["request"]);

  assert.equal((await callRoute(route, { as: base }, { ...context, scopedOwnerFirst: true })).reply.status, 200);
  assert.deepEqual(trace.splice(0), ["request"]);

  refuseNext = true;
  assert.equal((await callRoute(route, values, context)).reply.status, 200);
  assert.deepEqual(trace, ["request", "mint", "request"]);
});
