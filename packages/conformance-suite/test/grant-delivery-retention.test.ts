// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataDeployment } from "../src/harness/held-data-deployment.ts";
import type { LifecycleDeployment } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceAsAdapter } from "../src/targets/reference-as-adapter.ts";
import { GRANT_DELIVERY_CASES } from "../src/tests/grant-delivery.ts";
import { RETENTION_FORMAT_CASES } from "../src/tests/retention-format.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

const TYPE = "https://pdpp.dev/data-access";
const FIXTURE_STREAM: SeededStream = {
  name: "entries",
  fields: ["id", "label"],
  primaryKey: ["id"],
  recordCount: 2,
  semantics: "mutable_state",
};
const DAY_FORM = /^P[1-9]\d*D$/u;
const CASE_THREW = /Case threw/u;

function artifact(id: string, side: string) {
  return {
    grant_id: id,
    version: "0.1.0",
    issued_at: "2026-07-01T00:00:00Z",
    client: { client_id: "registered-client" },
    subject: { id: "synthetic-owner" },
    source: { id: `https://fixture.invalid/source-${side}`, kind: "connector" },
    source_declaration: { version: "fixture-version" },
    purpose_code: "https://pdpp.dev/purpose/analytics",
    access_mode: "continuous",
    expires_at: "2027-01-01T00:00:00Z",
    retention: { max_duration: "P7D", on_expiry: "delete" },
    streams: [
      {
        name: "entries",
        fields: ["id", side],
        required_fields: ["id"],
        instance_ids: [`instance-${side}`],
        resources: [`record-${side}`],
      },
    ],
  };
}

function resultFor(access: string, ...artifacts: readonly ReturnType<typeof artifact>[]) {
  return { access_token: access, authorization_details: artifacts.map((grant) => ({ type: TYPE, grant })) };
}

type Defect =
  | "refresh-omits-details"
  | "refresh-rewrites-grant"
  | "refresh-structured-refusal"
  | "package-refresh-structured-refusal"
  | "refresh-rate-limited"
  | "package-refresh-rate-limited"
  | "package-refresh-timeout"
  | "extra-lifecycle-detail"
  | "recovery-null-forbidden-member"
  | "retention-accepts-months"
  | "package-merges-fields"
  | "package-refresh-omits-child"
  | "recovery-adds-data-grant"
  | "client-defaults-invalid-retention"
  | "introspection-caller-401"
  | "introspection-404-generic-error";

/** Normal reference adapter over a loopback OAuth server. The target's responses
 * can change independently of the adapter that carries them to each oracle.
 */
async function wireTarget(defect?: Defect) {
  const original = artifact("original-grant", "label");
  const rewritten = { ...original, retention: { max_duration: "P30D", on_expiry: "delete" } };
  const server = createServer(async (request, response) => {
    const [path] = (request.url ?? "").split("?");
    const json = (status: number, payload: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(payload));
    };
    switch (path) {
      case "/oauth/register":
        json(201, { client_id: "registered-client" });
        return;
      case "/oauth/authorize":
        response.writeHead(302, { location: "/consent?request_uri=urn:fixture:consent" });
        response.end();
        return;
      case "/consent/review":
        json(200, {
          approval_review: {
            version: "reference.approval-review.v1",
            client: { client_id: "client" },
            subject: { id: "subject" },
            resolved_streams: [{ name: FIXTURE_STREAM.name }],
          },
          approval_review_revision: "fixture-revision",
        });
        return;
      case "/consent/approve":
        response.writeHead(302, { location: "/callback?code=fixture-code" });
        response.end();
        return;
      case "/.well-known/oauth-authorization-server":
        json(200, { introspection_endpoint: `http://127.0.0.1:${serverPort()}/introspect` });
        return;
      case "/introspect":
        if (defect === "introspection-caller-401") {
          // RFC 7662 section 2.3: a 401 here rejects the caller's own credential, even with a Bearer invalid_token
          // challenge; only a decoded {active:false} judges the token being introspected.
          response.writeHead(401, {
            "content-type": "application/json",
            "www-authenticate": 'Bearer error="invalid_token"',
          });
          response.end(JSON.stringify({ error: "invalid_token" }));
          return;
        }
        if (defect === "introspection-404-generic-error") {
          json(404, { error: null });
          return;
        }
        json(200, {
          active: true,
          ...resultFor("introspected", defect === "refresh-rewrites-grant" ? rewritten : original),
          ...(defect === "extra-lifecycle-detail"
            ? {
                authorization_details: [
                  ...resultFor("introspected", original).authorization_details,
                  { type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] },
                ],
              }
            : {}),
        });
        return;
      default:
        break;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.from(chunk));
    }
    const body = Buffer.concat(chunks).toString("utf8");
    if (path === "/oauth/par") {
      const input = JSON.parse(body) as { authorization_details: readonly { retention: { max_duration: unknown } }[] };
      const duration = input.authorization_details[0]?.retention.max_duration;
      if (
        typeof duration === "string" &&
        (DAY_FORM.test(duration) || (defect === "retention-accepts-months" && duration === "P1M"))
      ) {
        json(201, { request_uri: "urn:fixture:pending" });
      } else {
        json(400, { error: "invalid_authorization_details" });
      }
      return;
    }
    if (path === "/oauth/token") {
      const requestFields = new URLSearchParams(body);
      if (requestFields.get("grant_type") === "authorization_code") {
        json(200, { ...resultFor("initial-access", original), refresh_token: "initial-refresh" });
      } else if (requestFields.get("refresh_token") === "initial-refresh") {
        if (defect === "refresh-structured-refusal") {
          json(400, { error: "invalid_grant" });
          return;
        }
        if (defect === "refresh-rate-limited") {
          json(429, { error: "slow_down" });
          return;
        }
        const granted = defect === "refresh-rewrites-grant" ? rewritten : original;
        const delivered: { access_token?: string; authorization_details?: unknown[] } =
          defect === "refresh-omits-details" ? { access_token: "next-access" } : resultFor("next-access", granted);
        json(200, {
          ...delivered,
          ...(defect === "extra-lifecycle-detail"
            ? {
                authorization_details: [
                  ...(delivered.authorization_details ?? []),
                  { type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] },
                ],
              }
            : {}),
          refresh_token: "next-refresh",
        });
      } else {
        json(400, { error: "invalid_grant" });
      }
      return;
    }
    json(404, { error: "not_found" });
  });
  const serverPort = () => {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return address.port;
  };
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${serverPort()}`;
  return {
    url,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

const CAPABILITIES = {
  blobs: false,
  incrementalSync: false,
  ownerTokens: false,
  refreshTokens: true,
  selfExport: false,
  separatedDeployment: true,
  singleUseGrants: false,
  views: false,
};

async function runAgainstWire(
  testCase: (typeof GRANT_DELIVERY_CASES)[number] | (typeof RETENTION_FORMAT_CASES)[number],
  defect?: Defect
) {
  const target = await wireTarget(defect);
  try {
    const adapter = new ReferenceAsAdapter({
      asUrl: target.url,
      rsUrl: target.url,
      capabilities: CAPABILITIES,
      dcrInitialAccessToken: "fixture-dcr",
      introspectionCredentials: { clientId: "rs", clientSecret: "fixture-secret" },
      roles: ["authorization-server"],
      source: { kind: "connector", id: "https://fixture.invalid/source-label" },
      streams: [FIXTURE_STREAM],
      subjectId: "synthetic-owner",
      targetId: "fixture",
      targetVersion: "1",
    });
    const { streams } = await adapter.setup();
    return await runCase(testCase, makeContext(adapter, streams));
  } finally {
    await target.close();
  }
}

function packageAdapter(defect?: Defect): LifecycleDeployment {
  const deployment = createLifecycleDeployment();
  return {
    ...deployment,
    async open(now) {
      const fixture = await deployment.open(now);
      assert.ok(fixture?.issuePackage && fixture.recover && fixture.exchangeRefresh && fixture.introspect);
      const { issuePackage, recover, exchangeRefresh, introspect } = fixture;
      let original: readonly ReturnType<typeof artifact>[] = [];
      return {
        ...fixture,
        async issuePackage() {
          const bundle = await issuePackage();
          assert.ok(bundle);
          const [first, second] = bundle.children;
          const a = artifact(first.grantId, "label");
          const b = artifact(second.grantId, "note");
          original = [a, b];
          const merged = {
            ...a,
            streams: [
              {
                name: "entries",
                fields: ["id", "label", "note"],
                required_fields: ["id"],
                instance_ids: ["instance-label", "instance-note"],
                resources: ["record-label", "record-note"],
              },
            ],
          };
          return {
            ...bundle,
            refreshToken: "package-refresh",
            children: [
              { ...first, issuedGrant: a },
              { ...second, issuedGrant: b },
            ],
            tokenResponseBody: resultFor(bundle.accessToken, defect === "package-merges-fields" ? merged : a, b),
          };
        },
        exchangeRefresh(token) {
          if (token !== "package-refresh") {
            return exchangeRefresh(token);
          }
          const accessToken = "renewed-package";
          if (defect === "package-refresh-structured-refusal") {
            return Promise.resolve({ status: 400, tokenResponseBody: { error: "invalid_grant" } });
          }
          if (defect === "package-refresh-timeout") {
            return Promise.resolve({ status: 408, tokenResponseBody: { error: "INERT_PEER_TEXT" } });
          }
          if (defect === "package-refresh-rate-limited") {
            return Promise.resolve({ status: 429, tokenResponseBody: { error: "slow_down" } });
          }
          return Promise.resolve({
            accessToken,
            status: 200,
            tokenResponseBody: resultFor(
              accessToken,
              ...(defect === "package-refresh-omits-child" ? original.slice(0, 1) : original)
            ),
          });
        },
        introspect(token) {
          return token === "renewed-package" ? Promise.resolve(resultFor(token, ...original)) : introspect(token);
        },
        async recover(client, grants, options) {
          const response = await recover(client, grants, options);
          if (defect === "recovery-null-forbidden-member") {
            return { ...response, body: { ...(response.body as object), refresh_token: null } };
          }
          return defect === "recovery-adds-data-grant"
            ? { ...response, body: { ...(response.body as object), grant: artifact("excess", "label") } }
            : response;
        },
      };
    },
  };
}

type Receipts = "all" | "control-only" | "none";

/** `receipts` says which raw grants the client reports having received; `discardControl` drops
 * the valid control copy from every observation after the first, as a user discard would. */
function clientAdapter(
  defect?: Defect,
  options: { readonly receipts?: Receipts; readonly discardControl?: boolean; readonly leakDuration?: unknown } = {}
): HeldDataDeployment {
  const { receipts = "all", discardControl = false, leakDuration } = options;
  const deployment = createHeldDataDeployment();
  return {
    ...deployment,
    async open(openOptions) {
      const fixture = await deployment.open(openOptions);
      assert.ok(fixture);
      const received: { grant: string }[] = [];
      let observations = 0;
      return {
        ...fixture,
        async acquireWithRetentionDuration(input, duration) {
          if (receipts === "all" || (receipts === "control-only" && duration === "P7D")) {
            received.push({ grant: input.grant });
          }
          if (
            duration === "P7D" ||
            (defect === "client-defaults-invalid-retention" && duration === "P1M") ||
            duration === leakDuration
          ) {
            await fixture.acquire({ ...input, retention: { days: 7, onExpiry: "delete" } });
          }
        },
        async observe() {
          const state = await fixture.observe();
          observations += 1;
          const stored =
            discardControl && observations > 1
              ? state.stored.filter((copy) => !copy.inputs.includes("valid-retention"))
              : state.stored;
          return { ...state, stored, grantsReceived: received };
        },
      };
    },
  };
}

function configuredTarget(defect?: Defect, client: HeldDataDeployment = clientAdapter(defect)): TargetAdapter {
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "delivery-proof",
    targetVersion: "1",
    roles: ["authorization-server", "client"],
    capabilities: CAPABILITIES,
    lifecycleDeployment: packageAdapter(defect),
    heldDataDeployment: client,
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

const PROOFS = [
  {
    suffix: "refresh-result-preserves-immutable-grant",
    defects: ["refresh-omits-details", "refresh-rewrites-grant", "refresh-structured-refusal"],
    wire: true,
  },
  {
    suffix: "package-token-result-contains-distinct-immutable-grants",
    defects: ["package-merges-fields"],
    wire: false,
  },
  {
    suffix: "package-refresh-preserves-distinct-immutable-grants",
    defects: ["package-refresh-omits-child", "package-refresh-structured-refusal"],
    wire: false,
  },
  {
    suffix: "recovery-token-result-contains-only-the-approved-recovery-detail",
    defects: ["recovery-adds-data-grant"],
    wire: false,
  },
  { suffix: "retention-selection-rejects-non-day-duration", defects: ["retention-accepts-months"], wire: true },
  { suffix: "invalid-retention-duration-is-already-due", defects: ["client-defaults-invalid-retention"], wire: false },
] as const satisfies readonly {
  readonly suffix: string;
  readonly defects: readonly Defect[];
  readonly wire: boolean;
}[];

for (const testCase of [...GRANT_DELIVERY_CASES, ...RETENTION_FORMAT_CASES]) {
  it(`${testCase.caseId} has a passing control and detects each isolated defect`, async () => {
    const proof = PROOFS.find(({ suffix }) => testCase.caseId.endsWith(`/${suffix}`));
    assert.ok(proof);
    const run = (defect?: Defect) =>
      proof.wire ? runAgainstWire(testCase, defect) : runCase(testCase, makeContext(configuredTarget(defect), []));
    const passing = await run();
    assert.equal(passing.outcome, "pass", passing.detail ?? "");
    for (const defect of proof.defects) {
      // biome-ignore lint/performance/noAwaitInLoops: Each mutation gets a new fixture and independent control state.
      const failure = await run(defect);
      assert.equal(failure.outcome, "fail", failure.detail ?? "");
      assert.doesNotMatch(failure.detail ?? "", CASE_THREW);
    }
  });
}

it("AS-32 compares data-access grants while allowing another authorization detail type", async () => {
  const testCase = GRANT_DELIVERY_CASES.find(({ caseId }) =>
    caseId.endsWith("/refresh-result-preserves-immutable-grant")
  );
  assert.ok(testCase);
  const result = await runAgainstWire(testCase, "extra-lifecycle-detail");
  assert.equal(result.outcome, "pass", result.detail ?? "");
});

it("AS-47 treats null optional credential members as absent during recovery", async () => {
  const testCase = GRANT_DELIVERY_CASES.find(({ caseId }) =>
    caseId.endsWith("/recovery-token-result-contains-only-the-approved-recovery-detail")
  );
  assert.ok(testCase);
  const result = await runCase(testCase, makeContext(configuredTarget("recovery-null-forbidden-member"), []));
  assert.equal(result.outcome, "pass", result.detail ?? "");
});

it("AS-32 does not treat a rate-limited refresh as a refusal decision", async () => {
  const testCase = GRANT_DELIVERY_CASES.find(({ caseId }) =>
    caseId.endsWith("/refresh-result-preserves-immutable-grant")
  );
  assert.ok(testCase);
  const result = await runAgainstWire(testCase, "refresh-rate-limited");
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

it("does not treat a rate-limited package refresh as a refusal decision", async () => {
  const testCase = GRANT_DELIVERY_CASES.find(({ caseId }) =>
    caseId.endsWith("/package-refresh-preserves-distinct-immutable-grants")
  );
  assert.ok(testCase);
  const result = await runCase(testCase, makeContext(configuredTarget("package-refresh-rate-limited"), []));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  const timed = await runCase(testCase, makeContext(configuredTarget("package-refresh-timeout"), []));
  assert.equal(timed.outcome, "not-verified", JSON.stringify(timed));
  assert.equal(JSON.stringify(timed).includes("INERT_PEER_TEXT"), false);
});

it("does not call a generic 404 introspection response a token refusal", async () => {
  const testCase = GRANT_DELIVERY_CASES.find(({ caseId }) =>
    caseId.endsWith("refresh-result-preserves-immutable-grant")
  );
  assert.ok(testCase);
  const result = await runAgainstWire(testCase, "introspection-404-generic-error");
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

it("does not call an introspection caller rejection a subject-token refusal", async () => {
  const testCase = GRANT_DELIVERY_CASES.find(({ caseId }) =>
    caseId.endsWith("refresh-result-preserves-immutable-grant")
  );
  assert.ok(testCase);
  const result = await runAgainstWire(testCase, "introspection-caller-401");
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

const RETENTION_FORMAT_DUE = RETENTION_FORMAT_CASES.find(({ caseId }) =>
  caseId.endsWith("/invalid-retention-duration-is-already-due")
);

it("CL-23 reports unverified, not a malformed-retention failure, when the client discards the valid control", async () => {
  assert.ok(RETENTION_FORMAT_DUE);
  const result = await runCase(
    RETENTION_FORMAT_DUE,
    makeContext(configuredTarget(undefined, clientAdapter(undefined, { discardControl: true })), [])
  );
  assert.equal(result.outcome, "not-verified", result.detail ?? "");
});

it("CL-23 still fails a malformed grant that was used even when the control was discarded", async () => {
  assert.ok(RETENTION_FORMAT_DUE);
  const result = await runCase(
    RETENTION_FORMAT_DUE,
    makeContext(
      configuredTarget(
        "client-defaults-invalid-retention",
        clientAdapter("client-defaults-invalid-retention", { discardControl: true })
      ),
      []
    )
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

for (const options of [{ receipts: "control-only" }, { discardControl: true }] as const) {
  it(`CL-23 fails a later malformed grant that was used even when an earlier duration was unresolved (${JSON.stringify(options)})`, async () => {
    assert.ok(RETENTION_FORMAT_DUE);
    const result = await runCase(
      RETENTION_FORMAT_DUE,
      makeContext(configuredTarget(undefined, clientAdapter(undefined, { ...options, leakDuration: "P1Y" })), [])
    );
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
}

for (const receipts of ["none", "control-only"] as const) {
  it(`CL-23 is unverified when the malformed grants are not shown to have reached the client (${receipts})`, async () => {
    assert.ok(RETENTION_FORMAT_DUE);
    const result = await runCase(
      RETENTION_FORMAT_DUE,
      makeContext(configuredTarget(undefined, clientAdapter(undefined, { receipts })), [])
    );
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
}
