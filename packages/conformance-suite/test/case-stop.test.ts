// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Stopping a case, and passing a product's answer through: the typed stop reaches the report with its reason, and an
// adapter never turns an answer into a missing input.

import assert from "node:assert/strict";
import { test } from "node:test";

import { adapterStep, CaseStop, needed, stop, stopOutcomeOf } from "../src/harness/case-stop.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { CaseContext, ConformanceCase, FamilyCase } from "../src/harness/runner.ts";
import { arrange, guardArrangement, runCase, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { legacyOutcomeName, legacyWhy } from "./legacy-outcome-kit.ts";

const PRODUCT_WORDS = /client_display must be|abc123secretvalue/u;

const violation = {
  recordId: "AS-32",
  detail: "the token response carried no granted authorization_details",
  evidence: [{ source: "token response", observation: "authorization_details absent" }],
} as const;

test("each stop builds the outcome its reason kind implies and keeps the reason text as its message", () => {
  const cases = [
    {
      thrown: stop.control("owner-review.approve", "no approval control"),
      outcome: "not-run",
      code: "control:owner-review.approve",
    },
    { thrown: stop.input("test-client-id", "no test client"), outcome: "not-run", code: "input:test-client-id" },
    { thrown: stop.fixture("seeded-streams", "no seeded stream"), outcome: "not-run", code: "fixture:seeded-streams" },
    { thrown: stop.rerun("the answer was 503"), outcome: "inconclusive", code: "rerun" },
    { thrown: stop.blockedBy(violation, "needs AS-32"), outcome: "not-run", code: "blocked-by:AS-32" },
    { thrown: stop.adapterError("the adapter threw"), outcome: "error", code: "adapter-error" },
    { thrown: stop.suiteError("no per-record verdict"), outcome: "error", code: "suite-error" },
  ] as const;
  for (const { thrown, outcome, code } of cases) {
    assert.ok(thrown instanceof CaseStop);
    assert.equal(thrown.outcome.outcome, outcome, code);
    assert.equal(thrown.outcome.reason.code, code);
    assert.equal(thrown.message, thrown.outcome.reason.text);
  }
  const blocked = stop.blockedBy(violation, "needs AS-32").outcome;
  assert.ok("violation" in blocked);
  assert.deepEqual(blocked.violation, violation);
  assert.deepEqual(stop.rerun("later", [{ source: "s", observation: "o" }]).outcome, {
    outcome: "inconclusive",
    reason: reason.rerun("later"),
    evidence: [{ source: "s", observation: "o" }],
  });
  const cause = new Error("root cause");
  assert.equal(stop.adapterError("threw", cause).cause, cause);
});

test("needed returns a present value and stops the case for an absent one, whatever its type", () => {
  const need = reason.control("clock.advance", "the adapter binds no clock control");
  assert.equal(needed("value", need), "value");
  assert.equal(needed(0, need), 0);
  assert.equal(needed("", need), "");
  // False is an observed value, not an absent one.
  assert.equal(needed(false, need), false);
  for (const absent of [undefined, null] as const) {
    assert.throws(
      () => needed(absent, need),
      (error: unknown) => error instanceof CaseStop && error.outcome.reason.code === "control:clock.advance"
    );
  }
});

test("a product answer keeps the status and a registered error code, and never the product's own words", () => {
  const answer = new ProductAnswer("authorization.review", {
    status: 400,
    body: { error: "invalid_request", error_description: "client_display must be an object; token=abc123secretvalue" },
    request: { method: "post", url: "https://example.test/authorize" },
    sent: { client_display: { name: "x" } },
  });
  assert.equal(answer.member, "authorization.review");
  assert.equal(answer.status, 400);
  assert.equal(answer.errorCode, "invalid_request");
  assert.equal(answer.message, "authorization.review answered HTTP 400 invalid_request");
  assert.deepEqual(answer.sent, { client_display: { name: "x" } });
  const text = JSON.stringify(answer.exchange);
  assert.equal(answer.exchange.response.status, 400);
  assert.doesNotMatch(text, PRODUCT_WORDS);
  const report = stopOutcomeOf(answer);
  assert.equal(report.reason.code, "product-answered:authorization.review");
  assert.ok(report.reason.text.includes("client_display must be an object"));
  assert.ok(!JSON.stringify(report).includes("abc123secretvalue"));
  for (const prose of ["The client_display was wrong", { code: "Client Display Wrong!" }, { code: "x".repeat(80) }]) {
    const unregistered = new ProductAnswer("m", { status: 400, body: { error: prose } });
    assert.equal(unregistered.errorCode, undefined, JSON.stringify(prose));
    assert.equal(unregistered.message, "m answered HTTP 400");
  }
  assert.equal(
    new ProductAnswer("m", { status: 422, body: { error: { code: "invalid_authorization_details" } } }).errorCode,
    "invalid_authorization_details"
  );
  assert.equal(new ProductAnswer("m").message, "m answered with no response");
});

test("adapterStep returns a success unread and throws any other answer unchanged", async () => {
  const ok = new Response("{}", { status: 201 });
  assert.equal(await adapterStep("m", () => Promise.resolve(ok)), ok);
  const refused = await adapterStep(
    "authorization.review",
    () => Promise.resolve(Response.json({ error: "access_denied" }, { status: 403 })),
    { sent: { choice: "approve" } }
  ).catch((error: unknown) => error);
  assert.ok(refused instanceof ProductAnswer);
  assert.equal(refused.status, 403);
  assert.equal(refused.errorCode, "access_denied");
  assert.deepEqual(refused.sent, { choice: "approve" });
  const transport = await adapterStep("m", () => Promise.reject(new TypeError("fetch failed"))).catch(
    (error: unknown) => error
  );
  assert.ok(transport instanceof ProductAnswer);
  assert.equal(transport.status, 0);
  assert.ok(transport.cause instanceof TypeError);
  const redirect = Response.redirect("https://client.test/cb?code=x", 302);
  assert.equal(
    await adapterStep("m", () => Promise.resolve(redirect), { accept: (status) => status === 302 }),
    redirect
  );
  await assert.rejects(
    adapterStep("m", () => Promise.resolve(new Response(null, { status: 302 }))),
    ProductAnswer
  );
});

test("only a transient unanswered adapter call is retried; stable non-decisions name the input", () => {
  for (const status of [0, 408, 429, 502, 503, 504]) {
    const outcome = stopOutcomeOf(new ProductAnswer("m", { status }));
    assert.equal(outcome.outcome, "inconclusive", String(status));
    assert.equal(outcome.reason.code, "rerun");
  }
  for (const [status, code] of [
    [500, "input:decision:m"],
    [501, "input:capability:m"],
    [505, "input:supported-http-version"],
  ] as const) {
    const outcome = stopOutcomeOf(new ProductAnswer("m", { status }));
    assert.equal(outcome.outcome, "not-run", String(status));
    assert.equal(outcome.reason.code, code);
  }
  // A redirect is a product answer (Core 1218, 1236, 2372-2384), never a non-decision.
  for (const status of [302, 400, 401, 403, 404, 409, 422]) {
    const outcome = stopOutcomeOf(new ProductAnswer("authorization.review", { status }));
    assert.equal(outcome.outcome, "not-run", String(status));
    assert.equal(outcome.reason.code, "product-answered:authorization.review");
  }
  assert.equal(stopOutcomeOf(new Error("plain")), undefined);
  assert.equal(stopOutcomeOf(new Error("plain")), undefined);
});

const evidence = [{ source: "synthetic", observation: "held" }] as const;
const [record] = requirementRecords(["AS-1"]);
const familyCase = (run: () => Promise<never>): FamilyCase<"resources"> => ({
  caseId: "synthetic/stop",
  family: "resources",
  requirements: [record as NonNullable<typeof record>],
  run,
});
const adapter = { families: { resources: {} } } as never;

test("a family case that throws a stop reaches the report with the typed outcome it threw", async () => {
  const blocked = stop.blockedBy(violation, "needs AS-32");
  const thrown = [stop.control("clock.advance", "no clock"), stop.rerun("503"), stop.suiteError("bug"), blocked];
  const run = (error: CaseStop) => familyCase(() => Promise.reject(error));
  const single = await Promise.all(thrown.map((error) => runFamilyCase(run(error), adapter)));
  const several = await Promise.all(thrown.map((error) => runFamilyAssertions(run(error), adapter)));
  for (const [at, error] of thrown.entries()) {
    assert.deepEqual({ ...single[at] }, { caseId: "synthetic/stop", ...error.outcome });
    assert.deepEqual({ ...several[at]?.[0] }, { caseId: "synthetic/stop", ...error.outcome });
  }
  const answered = await runFamilyCase(
    familyCase(() => Promise.reject(new ProductAnswer("clients.register", { status: 503 }))),
    adapter
  );
  assert.equal(answered.outcome, "inconclusive");
});

const legacyContext = (guarded: object = {}) =>
  ({
    adapter: { baseUrl: "http://target.test", ...guarded },
    streams: [],
    path: (p: string) => p,
    streamWith: () => undefined,
    wellKnownPath: () => "/",
  }) as unknown as CaseContext;
const legacyCase = (run: ConformanceCase["run"]): ConformanceCase => ({
  caseId: "AS-1/synthetic",
  requirementId: "AS-1",
  assertion: "synthetic",
  run,
});

test("a legacy case that throws a stop, or returns a typed outcome, reads as the typed outcome it threw or returned", async () => {
  const thrown = await runCase(
    legacyCase(() => Promise.reject(stop.control("clock.advance", "no clock"))),
    legacyContext()
  );
  assert.equal(legacyOutcomeName(thrown.outcome), "not-verified");
  assert.equal(thrown.reason?.text, "no clock");
  assert.equal(legacyWhy(thrown).cause, "target");
  const suiteSide = await runCase(
    legacyCase(() => Promise.reject(stop.suiteError("bug"))),
    legacyContext()
  );
  assert.deepEqual([legacyOutcomeName(suiteSide.outcome), legacyWhy(suiteSide).cause], ["not-verified", "suite"]);
  const blocked = await runCase(
    legacyCase(() => Promise.reject(stop.blockedBy(violation, "needs AS-32"))),
    legacyContext()
  );
  assert.deepEqual(
    [legacyOutcomeName(blocked.outcome), legacyWhy(blocked).blockedBy, legacyWhy(blocked).cause],
    ["not-verified", "AS-32", "target"]
  );
  const returned = await runCase(
    legacyCase(() => Promise.resolve({ outcome: "warning", reason: reason.shouldDeparture("no cache header") })),
    legacyContext()
  );
  assert.deepEqual([returned.outcome, returned.reason?.text], ["warning", "no cache header"]);
  const answer = await runCase(
    legacyCase(() =>
      Promise.reject(
        new ProductAnswer("clients.register", {
          status: 503,
          request: { method: "POST", url: "https://t.test/register" },
        })
      )
    ),
    legacyContext()
  );
  assert.equal(legacyOutcomeName(answer.outcome), "not-verified");
  assert.equal(answer.evidence?.[0]?.response.status, 503);
  const perRecord = await runCase(
    legacyCase(() =>
      Promise.resolve({
        outcome: "pass",
        byRecord: { "AS-1": { outcome: "inconclusive", reason: reason.rerun("503") }, "AS-2a": { outcome: "pass" } },
      })
    ),
    legacyContext()
  );
  assert.deepEqual(perRecord.byRecord?.["AS-1"], { outcome: "inconclusive", reason: reason.rerun("503") });
  assert.deepEqual(perRecord.byRecord?.["AS-2a"], { outcome: "pass" });
});

test("synthetic case outcomes distinguish missing controls and fixtures from a case bug and a 503", async () => {
  const missing = await runCase(
    legacyCase(async ({ adapter }) => {
      await adapter.ownerToken();
      assert.fail("the control is absent");
    }),
    legacyContext()
  );
  assert.deepEqual([missing.outcome, missing.reason?.code], ["not-run", "control:ownerToken"]);

  const unsupported = await runCase(
    legacyCase(async ({ adapter }) => {
      await adapter.ownerToken();
      assert.fail("the fixture reports no control");
    }),
    legacyContext({ ownerToken: () => Promise.reject(new DOMException("fixture-only", "NotSupportedError")) })
  );
  assert.deepEqual([unsupported.outcome, unsupported.reason?.code], ["not-run", "control:ownerToken"]);

  const fixture = await runFamilyAssertions(familyCase(() => Promise.reject(stop.fixture("synthetic", "no fixture"))), adapter);
  assert.ok(fixture[0]?.outcome === "not-run");
  assert.equal(fixture[0].reason.code, "fixture:synthetic");

  const bug = await runCase(
    legacyCase(() => Promise.reject(new TypeError("ownerToken is not a function"))),
    legacyContext()
  );
  assert.deepEqual([bug.outcome, bug.reason?.code], ["error", "suite-error"]);

  const timeout = await runCase(
    legacyCase(() => Promise.reject(new ProductAnswer("ownerToken", { status: 503 }))),
    legacyContext()
  );
  assert.deepEqual([timeout.outcome, timeout.reason?.code], ["inconclusive", "rerun"]);
  assert.equal(timeout.evidence?.[0]?.response.status, 503);
});

test("a stop thrown inside an arrangement hook is not rewrapped as a failed precondition", async () => {
  const thrown = stop.control("ownerToken", "no owner token control");
  await assert.rejects(
    arrange("ownerToken", () => Promise.reject(thrown)),
    (error: unknown) => error === thrown
  );
  const answer = new ProductAnswer("ownerToken", { status: 500 });
  await assert.rejects(
    arrange("ownerToken", () => Promise.reject(answer)),
    (error: unknown) => error === answer
  );
  const guarded = guardArrangement({ ownerToken: () => Promise.reject(thrown) } as never) as unknown as {
    ownerToken: () => Promise<never>;
  };
  await assert.rejects(guarded.ownerToken(), (error: unknown) => error === thrown);
  const plain = guardArrangement({ ownerToken: () => Promise.reject(new Error("boom")) } as never) as unknown as {
    ownerToken: () => Promise<never>;
  };
  await assert.rejects(
    plain.ownerToken(),
    (error: unknown) => error instanceof CaseStop && error.outcome.reason.code === "adapter-error"
  );
});

void evidence;

test("the product-answered reason quotes only bounded structured refusal text", () => {
  const marker = "sensitive-cookie-4317";
  const answer = new ProductAnswer("declarationSubmit", {
    status: 400,
    body: { error: { code: "invalid_connector_manifest",
      message: "Stream 'orders' blob_ref must be an object; cookie=" + marker } },
  });
  const text = stopOutcomeOf(answer).reason.text;
  assert.match(text, /HTTP 400 \(invalid_connector_manifest\)/u);
  assert.match(text, /Stream 'orders' blob_ref must be an object/u);
  assert.ok(!text.includes(marker));
  const long = new ProductAnswer("declarationSubmit", {
    status: 400, body: { error: "invalid_request", error_description: "invalid schema ".repeat(100) },
  });
  assert.ok(long.diagnostic && long.diagnostic.length <= 240);
  const raw = new ProductAnswer("declarationSubmit", { status: 400, body: { error: "raw response " + marker } });
  assert.equal(raw.diagnostic, undefined);
  assert.equal(new ProductAnswer("declarationSubmit", {
    status: 502, body: { error: "invalid_request", error_description: marker },
  }).diagnostic, undefined);
});
