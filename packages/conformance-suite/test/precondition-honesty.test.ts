// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A precondition the harness could not arrange is `skip`, never `fail`.
//
// Protected risk: the reference-AS adapter once sent an unauthenticated revoke,
// ignored the 401, and the AS-8 cases then reported "revoked token still
// active" -- a false conformance failure caused by the harness. The stub target
// below issues grants normally but answers every revoke with 401, so the
// revocation cannot be arranged. Both AS-8 revocation cases must say `skip` and
// report only a fixed reason without copying a response body into the report.

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import type { GrantRequest, SeededStream } from "../src/harness/adapter.ts";
import { PreconditionFailed } from "../src/harness/adapter.ts";
import { CoreContractUnavailable } from "../src/harness/http.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import {
  fail,
  MissingFamilyInput,
  makeContext,
  pass,
  runCase,
  runCases,
  runFamilyCase,
} from "../src/harness/runner.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { ReferenceAsAdapter } from "../src/targets/reference-as-adapter.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { GRANT_LIFECYCLE_CASES } from "../src/tests/grant-lifecycle.ts";
import { QUERY_SURFACE_CASES, SYNC_VISIBILITY_CASES } from "../src/tests/query-surface.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";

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

const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

/** AS and RS in one stub. Revocation is always refused with 401; tokens never go inactive. */
function startStub(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://stub");
    req.resume();
    req.on("end", () => {
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        const origin = `http://${req.headers.host}`;
        return json(res, 200, { issuer: origin, introspection_endpoint: `${origin}/oauth/introspect` });
      }
      if (url.pathname === "/oauth/introspect") {
        return json(res, 200, { active: true, pdpp_token_kind: "client", grant_id: "grant_1" });
      }
      if (url.pathname.startsWith("/grants/") && url.pathname.endsWith("/revoke")) {
        return json(res, 401, { error: "revoke-denied-by-stub" });
      }
      if (url.pathname === "/oauth/register") {
        return json(res, 201, { client_id: "client_stub" });
      }
      if (url.pathname === "/oauth/device_authorization") {
        return json(res, 200, { device_code: "dev", user_code: "USER" });
      }
      if (url.pathname === "/device/approve") {
        return json(res, 200, {});
      }
      if (url.pathname === "/oauth/token") {
        return json(res, 200, { access_token: "owner_token" });
      }
      if (url.pathname === "/oauth/par") {
        return json(res, 201, { request_uri: "urn:stub:par" });
      }
      if (url.pathname === "/consent/review") {
        return json(res, 200, {
          approval_review: {
            version: "reference.approval-review.v1",
            client: { client_id: "client_stub" },
            subject: { id: "owner_stub" },
            resolved_streams: [{ name: STREAM.name }],
          },
          approval_review_revision: "rev1",
        });
      }
      if (url.pathname === "/consent/approve") {
        return json(res, 200, {
          token: "client_token",
          grant_id: "grant_1",
          // Deliberately no time_constraint: the AS "forgot" the requested window.
          grant: { streams: [{ name: STREAM.name, fields: [...STREAM.fields] }] },
        });
      }
      if (url.pathname.startsWith("/v1/streams/")) {
        res.setHeader("PDPP-Version", "0.1");
        return json(res, 200, {
          object: "list",
          // Two distinct times, so the window case has a bound with a record on each side.
          data: [
            { id: "r1", data: { updated_at: "2026-01-01T00:00:00Z" } },
            { id: "r0", data: { updated_at: "2025-01-01T00:00:00Z" } },
          ],
          has_more: false,
        });
      }
      return json(res, 404, { error: "not_found" });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
    });
  });
}

function stubAdapter(url: string): ReferenceAsAdapter {
  return new ReferenceAsAdapter({
    asUrl: url,
    rsUrl: url,
    capabilities: {
      separatedDeployment: true,
      ownerTokens: true,
      selfExport: true,
      incrementalSync: false,
      views: false,
      singleUseGrants: false,
      refreshTokens: false,
      blobs: false,
    },
    dcrInitialAccessToken: "dcr",
    roles: ["authorization-server", "resource-server"],
    source: { kind: "connector", id: "https://example.test/connectors/stub" },
    streams: [STREAM],
    subjectId: "subject_stub",
    targetId: "stub",
    targetVersion: "0",
  });
}

describe("harness steps that cannot arrange a precondition report skip", () => {
  let stub: { server: Server; url: string };
  before(async () => {
    stub = await startStub();
  });
  after(() => {
    stub.server.close();
  });

  const cases = [
    ...AUTHORIZATION_SERVER_CASES.filter((c) => c.caseId === "AS-8/revoked-token-introspects-inactive"),
    ...GRANT_LIFECYCLE_CASES.filter((c) => c.caseId === "RS-19/revoked-grant-refused"),
  ];

  it("finds the AS introspection and RS revocation cases", () => {
    assert.equal(cases.length, 2);
  });

  function itSkipsWhenRevokeAnswers401(caseId: string): void {
    it(`${caseId} skips when revoke answers 401`, async () => {
      const conformanceCase = cases.find((c) => c.caseId === caseId);
      assert.ok(conformanceCase);
      const adapter = stubAdapter(stub.url);
      await adapter.setup();
      const result = await runCase(conformanceCase, makeContext(adapter, [STREAM]));
      assert.equal(result.outcome, "not-verified", `got ${result.outcome}: ${"detail" in result ? result.detail : ""}`);
      // Report the status without reflecting the target-controlled body.
      assert.equal(result.detail, "Precondition not arranged: revoke grant grant_1 was refused: HTTP 401");
    });
  }

  for (const caseId of ["AS-8/revoked-token-introspects-inactive", "RS-19/revoked-grant-refused"]) {
    itSkipsWhenRevokeAnswers401(caseId);
  }

  it("RS-2/time-constraint-enforced skips when the AS resolves the grant without the requested window", async () => {
    const conformanceCase = QUERY_SURFACE_CASES.find((c) => c.caseId === "RS-2/time-constraint-enforced");
    assert.ok(conformanceCase);
    const adapter = stubAdapter(stub.url);
    await adapter.setup();
    // The stub serves one record whatever the grant says, so a case that issued
    // an unconstrained grant and went on would report "overbroad access".
    const result = await runCase(conformanceCase, makeContext(adapter, [STREAM]));
    assert.equal(result.outcome, "not-verified", `got ${result.outcome}: ${result.detail ?? ""}`);
    assert.equal(
      result.detail,
      "Precondition not arranged: Consent approval resolved the grant without the requested time_constraint field, type and bounds."
    );
  });
});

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
      const adapter = new ReferenceTargetAdapter();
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
        assert.equal(result.outcome, expected, result.detail ?? "");
        if (expected === "not-verified") {
          assert.match(result.detail ?? "", WINDOW_NOT_CONFIRMED);
        }
      } finally {
        await adapter.teardown();
      }
    });
  }
}

it("skips a throwing appliesWhen and runs the next case", async () => {
  const context = makeContext(stubAdapter("http://example.test"), [STREAM]);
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
  assert.equal(result.outcome, "not-verified");
  assert.equal(
    result.detail,
    "Precondition not arranged: Applicability could not be determined while arranging the case."
  );

  const results = await runCases([broken, next], context);
  assert.deepEqual(
    results.map(({ caseId, outcome }) => [caseId, outcome]),
    [
      [broken.caseId, "not-verified"],
      [next.caseId, "pass"],
    ]
  );
  const unsupported = await runCase({ ...broken, appliesWhen: () => false }, context);
  assert.equal(unsupported.outcome, "not-verified");
});

const PDPP_VERSION = /PDPP-Version/u;
const VERSION_CASE = "RS-11/http-contract-confirmation-on-read";
const HARNESS_ERROR = /^Harness error: the suite could not decode or complete this probe\./u;

/** Forward every request to the reference RS, answering reads with another HTTP contract version. */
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe("a wrong HTTP version fails the version assertion and blocks what depends on it", () => {
  it("fails RS-11's version assertion and links the dependent read as unverified", async () => {
    const inner = new ReferenceTargetAdapter();
    const { streams } = await inner.setup();
    const proxy = await startWrongVersionProxy(inner.baseUrl);
    try {
      const adapter = Object.create(inner, { baseUrl: { value: proxy.url } }) as typeof inner;
      const version = RESOURCE_SERVER_CASES.find((c) => c.caseId === VERSION_CASE);
      const dependent = QUERY_SURFACE_CASES.find((c) => c.caseId === "RS-2/time-constraint-enforced");
      assert.ok(version && dependent);
      const [probe, read] = await runCases([version, dependent], makeContext(adapter, streams));
      assert.equal(probe?.outcome, "fail", probe?.detail ?? "");
      assert.equal(read?.outcome, "not-verified", read?.detail ?? "");
      assert.equal(read?.blockedBy, VERSION_CASE);
      assert.equal(read?.cause, "target");
      assert.match(read?.detail ?? "", PDPP_VERSION);
    } finally {
      proxy.server.close();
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
    const result = await runCase(
      throwing(new Error("boom")),
      makeContext(stubAdapter("http://example.test"), [STREAM])
    );
    assert.equal(result.outcome, "not-verified");
    assert.equal(result.cause, "suite");
    assert.match(result.detail ?? "", HARNESS_ERROR);
  });

  it("an unarranged precondition names the target as the one to act", async () => {
    const result = await runCase(
      throwing(new PreconditionFailed("fixture missing")),
      makeContext(stubAdapter("http://example.test"), [STREAM])
    );
    assert.equal(result.outcome, "not-verified");
    assert.equal(result.cause, "target");
  });

  it("preserves the suite-authored missing input in a precondition result", async () => {
    const result = await runCase(
      throwing(new PreconditionFailed("A refresh token for the selected grant")),
      makeContext(stubAdapter("http://example.test"), [STREAM])
    );
    assert.equal(result.outcome, "not-verified");
    assert.equal(result.detail, "Precondition not arranged: A refresh token for the selected grant");
  });

  it("preserves a suite-authored family input when a case throws it directly", async () => {
    const result = await runCase(
      throwing(new MissingFamilyInput("A family read after expiry")),
      makeContext(stubAdapter("http://example.test"), [STREAM])
    );
    assert.equal(result.outcome, "not-verified");
    assert.equal(result.detail, "A family read after expiry");
  });

  it("redacts a fake credential in a suite-authored precondition without hiding its missing input", async () => {
    const credential = "fake-secret-value";
    const result = await runCase(
      throwing(new PreconditionFailed(`A client_secret: "${credential}" for the selected grant`)),
      makeContext(stubAdapter("http://example.test"), [STREAM])
    );
    assert.equal(result.outcome, "not-verified");
    assert.equal(result.detail, 'Precondition not arranged: A client_secret: "[redacted]" for the selected grant');
    assert.equal(JSON.stringify(result).includes(credential), false);
  });

  it("an explicit failure the case returns is kept as a failure", async () => {
    const failing = { ...throwing(new Error("unused")), run: () => Promise.resolve(fail("The target refused.")) };
    const result = await runCase(failing, makeContext(stubAdapter("http://example.test"), [STREAM]));
    assert.equal(result.outcome, "fail");
    assert.equal(result.cause, undefined);
  });

  it("a family case that throws, lacks its adapter or reads the wrong version stays Not verified", async () => {
    const familyCase = (run: FamilyCase<"tokens">["run"]): FamilyCase<"tokens"> => ({
      caseId: "AS-9/family-throws",
      family: "tokens",
      requirements: requirementRecords(["AS-9"]),
      run,
    });
    const families = { tokens: {} as never };
    const wrongVersion = new CoreContractUnavailable({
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
        familyCase(() => Promise.reject(new MissingFamilyInput("Seeded stream"))),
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
    assert.deepEqual(
      outcomes.map((o) => [o.outcome, o.outcome === "not-verified" ? (o.cause ?? "target") : undefined]),
      [
        ["not-verified", "suite"],
        ["not-verified", "target"],
        ["not-verified", "target"],
        ["not-verified", "target"],
      ]
    );
    const [, , blocked] = outcomes;
    assert.ok(blocked?.outcome === "not-verified" && blocked.blockedBy === VERSION_CASE);
  });

  it("keeps foreign response text out of a family missing-input report", async () => {
    const opaque = "opaque-body-fake-value";
    const familyCase: FamilyCase<"tokens"> = {
      caseId: "AS-9/family-body-error",
      family: "tokens",
      requirements: requirementRecords(["AS-9"]),
      run: () => Promise.reject(new SyntaxError(`Invalid JSON near ${opaque}`)),
    };
    const result = await runFamilyCase(familyCase, { families: { tokens: {} as never } });
    assert.equal(result.outcome, "not-verified");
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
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
        error instanceof PreconditionFailed &&
        error.message === "grant issue endpoint /issue was refused: HTTP 401" &&
        !error.message.includes(marker)
    );
    await assert.rejects(
      () => adapter.revokeGrant("grant_1"),
      (error: unknown) =>
        error instanceof PreconditionFailed &&
        error.message === "revoke endpoint /revoke was refused: HTTP 401" &&
        !error.message.includes(marker)
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
