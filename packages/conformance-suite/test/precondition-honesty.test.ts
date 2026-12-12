// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A precondition the harness could not arrange is `skip`, never `fail`.
//
// Protected risk: an assessed product's adapter once sent an unauthenticated revoke,
// ignored the 401, and the AS-8 cases then reported "revoked token still
// active" -- a false conformance failure caused by the harness. The stub target
// below issues grants normally but answers every revoke with 401, so the
// revocation cannot be arranged. Both AS-8 revocation cases must say `skip` and
// report only a fixed reason without copying a response body into the report.

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { GrantRequest, SeededStream } from "../src/harness/adapter.ts";
import { stop } from "../src/harness/case-stop.ts";
import { coreContractUnavailable, VERSION_ASSERTION_RECORD_ID } from "../src/harness/http.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { fail, makeContext, pass, runCase, runCases, runFamilyCase } from "../src/harness/runner.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { QUERY_SURFACE_CASES, SYNC_VISIBILITY_CASES } from "../src/tests/query-surface.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import { legacyAssertion, legacyDetail, legacyOutcomeName, legacyWhy } from "./legacy-outcome-kit.ts";

const WINDOW_NOT_CONFIRMED = /did not confirm the requested frozen field, type and time bounds/u;

const STREAM: SeededStream = {
  cursorField: "updated_at",
  consentTimeField: "updated_at",
  consentTimeFieldFormat: "date-time",
  name: "repositories",
  fields: ["id", "name", "updated_at"],
  primaryKey: ["id"],
  semantics: "mutable_state",
  recordCount: 1,
};

const windowCases = ["RS-2/time-constraint-enforced", "RS-20/time-window-tombstones-only-for-visible-records"];

function frozenScope(window: NonNullable<GrantRequest["timeConstraint"]>) {
  return { field: window.field, type: "date-time", since: window.from, until: window.to };
}

for (const caseId of windowCases) {
  const conformanceCase = [...QUERY_SURFACE_CASES, ...SYNC_VISIBILITY_CASES].find((entry) => entry.caseId === caseId);
  assert.ok(conformanceCase);
  const variants = [
    { label: "actual active introspection", scope: undefined, expected: "pass", noIntrospection: false },
    { label: "no observed grant or introspection", scope: undefined, expected: "not-verified", noIntrospection: true },
    { label: "matching returned grant", scope: frozenScope, expected: "pass" },
    { label: "missing frozen constraint", scope: () => undefined, expected: "not-verified" },
    {
      label: "different field",
      scope: (window: Parameters<typeof frozenScope>[0]) => ({ ...frozenScope(window), field: "title" }),
      expected: "not-verified",
    },
    {
      label: "different type",
      scope: (window: Parameters<typeof frozenScope>[0]) => ({ ...frozenScope(window), type: "date" }),
      expected: "not-verified",
    },
    {
      label: "different literal bound",
      scope: (window: Parameters<typeof frozenScope>[0]) => {
        const { since, until, ...scope } = frozenScope(window);
        return { ...scope, since: since?.replace("Z", "+00:00"), until: until?.replace("Z", "+00:00") };
      },
      expected: "not-verified",
    },
    {
      label: "unexpected other bound",
      scope: (window: Parameters<typeof frozenScope>[0]) => ({
        ...frozenScope(window),
        since: window.from ?? "1970-01-01T00:00:00Z",
        until: window.to ?? "2080-01-01T00:00:00Z",
      }),
      expected: "not-verified",
    },
  ];
  for (const { label, scope, expected, noIntrospection } of variants) {
    it(`${caseId} with ${label}`, async () => {
      const adapter = new SelfTestAdapter();
      const { streams } = await adapter.setup();
      try {
        if (noIntrospection) {
          adapter.coLocatedIntrospect = () => Promise.resolve(null);
        }
        const issue = adapter.issueGrant.bind(adapter);
        adapter.issueGrant = async (request) => {
          const issued = await issue(request);
          const name = request.streams[0]?.name;
          return issued && scope && request.timeConstraint && name
            ? {
                ...issued,
                rawGrant: {
                  grant_id: issued.grantId,
                  streams: [{ name, time_constraint: scope(request.timeConstraint) }],
                },
              }
            : issued;
        };
        const result = await runCase(conformanceCase, makeContext(adapter, streams));
        assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
        if (expected === "not-verified") {
          assert.match(legacyDetail(result), WINDOW_NOT_CONFIRMED);
        }
      } finally {
        await adapter.teardown();
      }
    });
  }
}

it("skips a throwing appliesWhen and runs the next case", async () => {
  const context = makeContext(new SelfTestAdapter(), [STREAM]);
  const broken = {
    caseId: "AS-8/throwing-applicability",
    requirementId: "AS-8",
    assertion: "An unavailable capability cannot establish applicability.",
    appliesWhen: () => {
      throw new Error("capability probe unavailable");
    },
    run: async () => assert.fail("the body must not run"),
  };
  const next = {
    caseId: "AS-8/next-case",
    requirementId: "AS-8",
    assertion: "The suite continues after an unavailable predicate.",
    run: async () => pass(),
  };

  const result = await runCase(broken, context);
  assert.equal(result.caseId, broken.caseId);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.equal(legacyDetail(result), "Applicability could not be determined while arranging the case.");

  const results = await runCases([broken, next], context);
  assert.deepEqual(
    results.map(({ caseId, outcome }) => [caseId, legacyOutcomeName(outcome)]),
    [
      [broken.caseId, "not-verified"],
      [next.caseId, "pass"],
    ]
  );
  const unsupported = await runCase({ ...broken, appliesWhen: () => false }, context);
  assert.equal(legacyOutcomeName(unsupported.outcome), "not-verified");
});

const PDPP_VERSION = /PDPP-Version/u;
const VERSION_CASE = "RS-11/http-contract-confirmation-on-read";
const HARNESS_ERROR = /^Harness error: the suite could not decode or complete this probe\./u;

/** Forward every request to the self-test RS, answering reads with another HTTP contract version. */
async function startWrongVersionProxy(upstream: string): Promise<{ server: Server; url: string }> {
  const server = createServer(async (incoming, outgoing) => {
    const target = new URL(incoming.url ?? "/", upstream);
    const headers = Object.fromEntries(
      Object.entries(incoming.headers).flatMap(([key, value]) =>
        typeof value === "string" && key !== "host" ? [[key, value]] : []
      )
    );
    const answer = await fetch(target, { headers, method: incoming.method ?? "GET", redirect: "manual" });
    const body = Buffer.from(await answer.arrayBuffer());
    const copied = Object.fromEntries(
      [...answer.headers.entries()].filter(
        ([key]) => !["content-encoding", "content-length", "transfer-encoding"].includes(key)
      )
    );
    if (target.pathname.startsWith("/v1/")) {
      copied["pdpp-version"] = "0.2";
    }
    outgoing.writeHead(answer.status, copied).end(body);
  });
  await listenLoopback(server);
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe("a wrong HTTP version fails the version assertion and blocks what depends on it", () => {
  it("fails RS-11's version assertion and links the dependent read as unverified", async () => {
    const inner = new SelfTestAdapter();
    const { streams } = await inner.setup();
    const proxy = await startWrongVersionProxy(inner.baseUrl);
    try {
      const adapter = Object.create(inner, { baseUrl: { value: proxy.url } }) as typeof inner;
      const version = RESOURCE_SERVER_CASES.find((c) => c.caseId === VERSION_CASE);
      const dependent = QUERY_SURFACE_CASES.find((c) => c.caseId === "RS-2/time-constraint-enforced");
      assert.ok(version && dependent);
      const [probe, read] = await runCases([version, dependent], makeContext(adapter, streams));
      assert.equal(legacyOutcomeName(probe?.outcome), "fail", legacyDetail(probe));
      assert.equal(legacyOutcomeName(read?.outcome), "not-verified", legacyDetail(read));
      assert.equal(legacyWhy(read).blockedBy, VERSION_ASSERTION_RECORD_ID);
      assert.equal(legacyWhy(read).cause, "target");
      assert.match(legacyDetail(read), PDPP_VERSION);
    } finally {
      await closeLoopback(proxy.server);
      await inner.teardown();
    }
  });
});

describe("a harness exception is Not verified for the suite, never a verdict on the target", () => {
  const throwing = (error: unknown) => ({
    caseId: "AS-8/harness-throws",
    requirementId: "AS-8",
    assertion: "A case that throws judged nothing.",
    run: () => Promise.reject(error),
  });

  it("a thrown error reads as skip with the suite as cause", async () => {
    const result = await runCase(throwing(new Error("boom")), makeContext(new SelfTestAdapter(), [STREAM]));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyWhy(result).cause, "suite");
    assert.match(legacyDetail(result), HARNESS_ERROR);
  });

  it("an unarranged precondition names the target as the one to act", async () => {
    const result = await runCase(
      throwing(stop.control("ownerToken", "fixture missing")),
      makeContext(new SelfTestAdapter(), [STREAM])
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyWhy(result).cause, "target");
  });

  it("preserves the suite-authored missing input in a precondition result", async () => {
    const result = await runCase(
      throwing(stop.input("selected-grant-refresh-token", "A refresh token for the selected grant")),
      makeContext(new SelfTestAdapter(), [STREAM])
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyDetail(result), "A refresh token for the selected grant");
  });

  it("preserves a suite-authored family input when a case throws it directly", async () => {
    const result = await runCase(
      throwing(stop.fixture("family-read-after-expiry", "A family read after expiry")),
      makeContext(new SelfTestAdapter(), [STREAM])
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyDetail(result), "A family read after expiry");
  });

  it("redacts a fake credential in a suite-authored precondition without hiding its missing input", async () => {
    const credential = "fake-secret-value";
    const result = await runCase(
      throwing(stop.input("selected-grant-client-secret", `A client_secret: "${credential}" for the selected grant`)),
      makeContext(new SelfTestAdapter(), [STREAM])
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyDetail(result), 'A client_secret: "[redacted]" for the selected grant');
    assert.equal(JSON.stringify(result).includes(credential), false);
  });

  it("an explicit failure the case returns is kept as a failure", async () => {
    const failing = { ...throwing(new Error("unused")), run: () => Promise.resolve(fail("The target refused.")) };
    const result = await runCase(failing, makeContext(new SelfTestAdapter(), [STREAM]));
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.equal(legacyWhy(result).cause, undefined);
  });

  it("a family case that throws, lacks its adapter or reads the wrong version stays Not verified", async () => {
    const familyCase = (run: FamilyCase<"tokens">["run"]): FamilyCase<"tokens"> => ({
      caseId: "AS-9/family-throws",
      family: "tokens",
      requirements: requirementRecords(["AS-9"]),
      run,
    });
    const families = { tokens: {} as never };
    const wrongVersion = coreContractUnavailable({
      status: 200,
      headers: new Headers({ "PDPP-Version": "0.2" }),
      evidence: {
        request: { method: "GET", url: "http://x.test/", headers: {} },
        response: { status: 200, headers: {}, body: "" },
      },
    });
    const outcomes = await Promise.all([
      runFamilyCase(
        familyCase(() => Promise.reject(new TypeError("boom"))),
        { families }
      ),
      runFamilyCase(
        familyCase(() => Promise.reject(stop.fixture("seeded-streams", "Seeded stream"))),
        { families }
      ),
      runFamilyCase(
        familyCase(() => Promise.reject(wrongVersion)),
        { families }
      ),
      runFamilyCase(
        familyCase(() => Promise.reject(new TypeError("unused"))),
        {}
      ),
    ]);
    const legacy = outcomes.map(legacyAssertion);
    assert.deepEqual(
      legacy.map((o) => [o.outcome, o.outcome === "not-verified" ? (o.cause ?? "target") : undefined]),
      [
        ["not-verified", "suite"],
        ["not-verified", "target"],
        ["not-verified", "target"],
        ["not-verified", "target"],
      ]
    );
    const [, , blocked] = legacy;
    assert.ok(blocked?.outcome === "not-verified" && blocked.blockedBy === VERSION_ASSERTION_RECORD_ID);
  });

  it("keeps foreign response text out of a family missing-input report", async () => {
    const opaque = "opaque-body-fake-value";
    const familyCase: FamilyCase<"tokens"> = {
      caseId: "AS-9/family-body-error",
      family: "tokens",
      requirements: requirementRecords(["AS-9"]),
      run: () => Promise.reject(new SyntaxError(`Invalid JSON near ${opaque}`)),
    };
    const result = legacyAssertion(await runFamilyCase(familyCase, { families: { tokens: {} as never } }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(
      result.outcome === "not-verified" ? result.missingInput : "",
      "Completed observation for AS-9/family-body-error: the harness could not decode or complete this probe."
    );
    assert.equal(JSON.stringify(result).includes(opaque), false);
  });
});

it("http-target grant issue and revoke refusals report the status without copying the target body", async () => {
  const marker = "opaque-target-body-text";
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(401, { "content-type": "text/plain" });
      res.end(marker);
    });
  });
  await listenLoopback(server);
  try {
    const adapter = new HttpTargetAdapter({
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      capabilities: {
        separatedDeployment: false,
        ownerTokens: false,
        selfExport: false,
        incrementalSync: false,
        views: false,
        singleUseGrants: false,
        refreshTokens: false,
        blobs: false,
      },
      grants: { issueEndpoint: "/issue", revokeEndpoint: "/revoke" },
      roles: ["authorization-server"],
      streams: [STREAM],
      targetId: "stub",
      targetVersion: "0",
    });
    await assert.rejects(
      () => adapter.issueGrant({ streams: [{ name: STREAM.name, fields: [...STREAM.fields] }] }),
      (error: unknown) =>
        error instanceof ProductAnswer &&
        error.member === "issueGrant" &&
        error.status === 401 &&
        !error.message.includes(marker)
    );
    await assert.rejects(
      () => adapter.revokeGrant("grant_1"),
      (error: unknown) =>
        error instanceof ProductAnswer &&
        error.member === "revokeGrant" &&
        error.status === 401 &&
        !error.message.includes(marker)
    );
  } finally {
    await closeLoopback(server);
  }
});
