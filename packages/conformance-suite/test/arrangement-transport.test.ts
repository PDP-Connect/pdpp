// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A transport or decoding error while ARRANGING a case is missing evidence
// (`skip`); the same error from the oracle step stays a `fail`.
//
// Protected risk: a refused connection while minting a token or revoking a
// grant surfaced as "Case threw" and was counted against the target, though the
// precondition never existed.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { GrantRequest, TargetAdapter } from "../src/harness/adapter.ts";
import { CaseStop, stop } from "../src/harness/case-stop.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { ObservedConformanceFailure } from "../src/harness/observed-conformance-failure.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { arrange, makeContext, pass, runCase } from "../src/harness/runner.ts";
import type { HttpTargetConfig, PreprovisionedGrant } from "../src/targets/http-target.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";
import { SELECTION_VALIDATION_CASES } from "../src/tests/selection-validation.ts";
import { legacyDetail, legacyOutcomeName, legacyWhy } from "./legacy-outcome-kit.ts";

const PATTERN_STEP_FAILED = /step failed while arranging/u;
const ORACLE_UNJUDGED = /Harness error: the suite could not decode or complete this probe/u;
const UNREACHABLE = "http://127.0.0.1:1";

const CAPABILITIES = {
  separatedDeployment: false,
  ownerTokens: false,
  selfExport: false,
  incrementalSync: false,
  views: false,
  singleUseGrants: false,
  refreshTokens: false,
  blobs: false,
};

const httpTarget = () =>
  new HttpTargetAdapter({
    targetId: "unreachable",
    targetVersion: "0",
    baseUrl: UNREACHABLE,
    roles: ["authorization-server"],
    capabilities: CAPABILITIES,
    grants: { issueEndpoint: "/issue", revokeEndpoint: "/revoke" },
    streams: [],
  });

const transportError = () => new TypeError("fetch failed");

const testConfig: HttpTargetConfig = {
  targetId: "synthetic-grant-provisioning",
  targetVersion: "1",
  baseUrl: UNREACHABLE,
  roles: ["resource-server"],
  capabilities: CAPABILITIES,
  streams: [],
};

it("preprovisioned grants match the requested scope and never substitute a plain grant for scoped requests", async () => {
  const fields = ["id", "title"];
  const streams = [{ name: "books", fields }];
  const timeConstraint = { field: "recorded_at", to: "2026-04-03T12:30:00.0010001-03:30" };
  const rawGrant = {
    grant_id: "window",
    streams: [
      { ...streams[0], time_constraint: { field: timeConstraint.field, type: "date-time", until: timeConstraint.to } },
    ],
  };
  const preprovisioned: PreprovisionedGrant[] = [
    { streams, accessToken: "plain-token", grantId: "plain" },
    { streams: [{ name: "books", fields, view: "summary" }], accessToken: "view-token", grantId: "view" },
    {
      streams,
      timeConstraint,
      rawGrant: { ...rawGrant, grant_id: "unexpected" },
      accessToken: "wrong-window",
      grantId: "wrong-window",
    },
    { streams, rawGrant, accessToken: "window-token", grantId: "window" },
  ];
  const adapter = new HttpTargetAdapter({ ...testConfig, grants: { preprovisioned } });
  const plain = await adapter.issueGrant({ streams: [{ name: "books", fields: [...fields].reverse() }] });
  assert.equal(plain?.grantId, "plain");
  assert.equal(plain.rawGrant, undefined);
  const window = await adapter.issueGrant({ streams, timeConstraint });
  assert.equal(window?.grantId, "window");
  assert.equal(window.rawGrant, rawGrant);
  assert.equal((await adapter.issueGrant({ streams: [{ name: "books", fields, view: "summary" }] }))?.grantId, "view");
  const wrongRequests: GrantRequest[] = [
    { streams, timeConstraint: { ...timeConstraint, to: "2026-04-03T16:00:00.0010001Z" } },
    { streams, accessMode: "single_use" },
    { streams, retention: { maxDuration: "P30D", onExpiry: "delete" } },
    { streams, purposeCode: "urn:pdpp:example:experiments" },
    { streams, clientClaims: { commitments: ["Only used for reading"] } },
    { streams: [{ name: "books", fields, view: "details" }] },
    { streams: [{ name: "books", fields: ["id"] }] },
  ];
  for (const request of wrongRequests) {
    // biome-ignore lint/performance/noAwaitInLoops: Compare each independent request to the same preprovisioned inventory.
    assert.equal(await adapter.issueGrant(request), null);
  }
});

it("a preprovisioned window must hold on every requested stream, not only the first", async () => {
  const timeConstraint = { field: "recorded_at", to: "2026-04-03T12:30:00Z" };
  const streams = [
    { name: "books", fields: ["id"] },
    { name: "notes", fields: ["id"] },
  ];
  const window = { field: timeConstraint.field, type: "date-time", until: timeConstraint.to };
  const grantWith = (second: Record<string, unknown>) => ({
    grant_id: "g",
    streams: [
      { ...streams[0], time_constraint: window },
      { ...streams[1], ...second },
    ],
  });
  const secondWindows = [
    {},
    { time_constraint: { ...window, until: "2026-04-03T16:00:00Z" } },
    { time_constraint: { ...window, field: "other_at" } },
  ];
  for (const second of secondWindows) {
    const adapter = new HttpTargetAdapter({
      ...testConfig,
      grants: { preprovisioned: [{ streams, rawGrant: grantWith(second), accessToken: "t", grantId: "g" }] },
    });
    // biome-ignore lint/performance/noAwaitInLoops: each adapter is a separate fixture.
    assert.equal(await adapter.issueGrant({ streams, timeConstraint }), null, JSON.stringify(second));
  }
  const exact = new HttpTargetAdapter({
    ...testConfig,
    grants: {
      preprovisioned: [{ streams, rawGrant: grantWith({ time_constraint: window }), accessToken: "t", grantId: "g" }],
    },
  });
  assert.equal((await exact.issueGrant({ streams, timeConstraint }))?.grantId, "g");
});

it("the issue endpoint exposes the actual grant and its resolved fields, while token-only responses still work", async (t) => {
  const rawGrant = { grant_id: "actual", streams: [{ name: "books", fields: ["title", "id"] }] };
  const server = createServer((req, res) => {
    req.resume();
    const extra = req.url === "/issue" ? { grant: rawGrant } : {};
    res.writeHead(201, { "content-type": "application/json" });
    res.end(JSON.stringify({ grant_id: "actual", access_token: "fixture-token", ...extra }));
  });
  await listenLoopback(server);

  t.after(() => closeLoopback(server));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const config = {
    ...testConfig,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
  const adapter = new HttpTargetAdapter({ ...config, grants: { issueEndpoint: "/issue" } });
  const streams = [{ name: "books", fields: ["title"] }];
  const observed = await adapter.issueGrant({ streams });
  assert.deepEqual(observed?.rawGrant, rawGrant);
  assert.deepEqual(observed.streams, rawGrant.streams);
  const legacyAdapter = new HttpTargetAdapter({ ...config, grants: { issueEndpoint: "/legacy" } });
  const legacy = await legacyAdapter.issueGrant({ streams });
  assert.equal(legacy?.rawGrant, undefined);
  assert.deepEqual(legacy?.streams, streams);
});

/** An adapter whose arrangement hook and oracle hook both throw a bare transport error. */
const throwingAdapter = {
  targetId: "fake",
  targetVersion: "0",
  baseUrl: UNREACHABLE,
  roles: ["authorization-server"],
  ownerToken: () => Promise.reject(transportError()),
  submitSelection: () => Promise.reject(transportError()),
} as unknown as TargetAdapter;

const caseCalling = (hook: "ownerToken" | "submitSelection"): ConformanceCase => ({
  caseId: `RS-1/arrangement-transport-${hook}`,
  requirementId: "RS-1",
  assertion: "test double",
  async run({ adapter }) {
    await (adapter[hook] as (...args: unknown[]) => Promise<unknown>)({});
    return pass();
  },
});

/**
 * An authorization server with one staged approval whose `approve` the test
 * supplies, so each test decides which call throws and which is refused.
 */
const approvalAdapter = (approve: (revision?: string) => Promise<null>) =>
  ({
    targetId: "fake",
    targetVersion: "0",
    baseUrl: UNREACHABLE,
    roles: ["authorization-server"],
    stageApproval: () => Promise.resolve({ handle: "staged", reviewRevision: "issued-revision", approve }),
  }) as unknown as TargetAdapter;

describe("transport errors while arranging a case", () => {
  it("HttpTargetAdapter.issueGrant and revokeGrant throw a rerun stop when the target is unreachable", async () => {
    const target = httpTarget();
    await assert.rejects(() => target.issueGrant({ streams: [{ name: "s", fields: ["id"] }] } as never), CaseStop);
    await assert.rejects(() => target.revokeGrant("grant_1"), CaseStop);
  });

  it("an arrangement hook that throws a bare transport error reports skip", async () => {
    const result = await runCase(caseCalling("ownerToken"), makeContext(throwingAdapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyDetail(result), "ownerToken failed while arranging the case: TypeError: fetch failed");
  });

  it("an oracle hook that throws the same error is unjudged, not a failure", async () => {
    const result = await runCase(caseCalling("submitSelection"), makeContext(throwingAdapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyWhy(result).cause, "suite");
    assert.match(legacyDetail(result), ORACLE_UNJUDGED);
  });

  it("arrange() converts a bare throw to an adapter error and leaves a stop alone", async () => {
    await assert.rejects(
      () => arrange("step", () => Promise.reject(transportError())),
      (e: unknown) =>
        e instanceof CaseStop && e.outcome.reason.code === "adapter-error" && PATTERN_STEP_FAILED.test(e.message)
    );
    const original = stop.control("ownerToken", "already classified");
    await assert.rejects(() => arrange("step", () => Promise.reject(original)), original);
  });

  it("a throwing method on a returned staged object reads skip (consent artifact approval)", async () => {
    const adapter = new SelfTestAdapter();
    const { streams } = await adapter.setup();
    const staging = Object.create(adapter) as SelfTestAdapter;
    staging.stageApproval = async (request) => {
      const staged = await adapter.stageApproval(request);
      if (!staged) {
        return staged;
      }
      return { ...staged, approve: () => Promise.reject(transportError()) };
    };
    try {
      // By exact id: since b37664f441 a second case (…-carries-requested-resources) shares this prefix and sorts first.
      const consentCase = CONSENT_ARTIFACT_CASES.find(
        (c) => c.caseId === "AS-15/final-approval-artifact-carries-resolved-terms"
      );
      assert.ok(consentCase);
      const result = await runCase(consentCase, makeContext(staging, streams));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      assert.equal(legacyDetail(result), "staged.approve failed while arranging the case: TypeError: fetch failed");
    } finally {
      await adapter.teardown();
    }
  });

  it("a throwing foreignSubjectRecordIds hook reads skip, not fail", async () => {
    const adapter = new SelfTestAdapter(undefined, new Set(["ignore-subject-scope"]));
    const { streams } = await adapter.setup();
    const throwing = Object.create(adapter) as SelfTestAdapter;
    throwing.foreignSubjectRecordIds = () => Promise.reject(transportError());
    try {
      const rs12 = (await import("../src/tests/resource-server.ts")).RESOURCE_SERVER_CASES.find(
        (c) => c.caseId === "RS-12/foreign-subject-cannot-read"
      );
      assert.ok(rs12);
      const result = await runCase(rs12, makeContext(throwing, streams));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    } finally {
      await adapter.teardown();
    }
  });

  it("an oracle call (submitSelection) in a real case is unjudged on a transport error", async () => {
    const selection = SELECTION_VALIDATION_CASES.find((c) => c.caseId === "AS-2/undeclared-stream-refused");
    assert.ok(selection);
    const result = await runCase(
      selection,
      makeContext({ ...throwingAdapter, selectionCapabilitiesArePublic: true }, [
        { name: "s", fields: ["id"] },
      ] as never)
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyWhy(result).cause, "suite");
  });

  // Positive controls are the approvals that must succeed before a refusal can
  // mean anything. A transport error there is missing evidence, so it reads skip.
  it("a transport error from the AS-15 genuine-revision control reads skip, not fail", async () => {
    const as15 = AUTHORIZATION_SERVER_CASES.find((c) => c.caseId === "AS-15/approval-requires-the-issued-revision");
    assert.ok(as15);
    // The forged revision is refused first, so the throwing call is the control.
    const adapter = approvalAdapter((revision) =>
      revision === "issued-revision" ? Promise.reject(transportError()) : Promise.resolve(null)
    );
    const result = await runCase(as15, makeContext(adapter, [{ name: "s", fields: ["id"] }] as never));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.equal(legacyDetail(result), "genuine-revision approval (positive control) failed while arranging the case: TypeError: fetch failed");
  });

  it("a transport error from the AS-14 ordinary selection control reads skip", async () => {
    const as14 = AUTHORIZATION_SERVER_CASES.find((c) => c.caseId === "AS-14/reserved-ai-training-permission-refused");
    assert.ok(as14);
    const result = await runCase(as14, makeContext(throwingAdapter, [{ name: "s", fields: ["id"] }] as never));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(legacyDetail(result), "ordinary selection (positive control) failed while arranging the case: TypeError: fetch failed");
  });

  // The negative oracle calls are the judgement itself. A transport error there
  // gives no answer to judge, so it is Not verified (suite-caused), never a pass or a fail.
  it("a transport error from the AS-15 forged-revision approval is unjudged", async () => {
    const as15 = AUTHORIZATION_SERVER_CASES.find((c) => c.caseId === "AS-15/approval-requires-the-issued-revision");
    assert.ok(as15);
    const adapter = approvalAdapter(() => Promise.reject(transportError()));
    const result = await runCase(as15, makeContext(adapter, [{ name: "s", fields: ["id"] }] as never));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.equal(legacyWhy(result).cause, "suite");
  });

  it("a transport error from the AS-14 permission probe is unjudged", async () => {
    const as14 = AUTHORIZATION_SERVER_CASES.find((c) => c.caseId === "AS-14/reserved-ai-training-permission-refused");
    assert.ok(as14);
    const adapter: TargetAdapter = {
      ...throwingAdapter,
      submitSelection: (detail) =>
        detail.processingPermissions ? Promise.reject(transportError()) : Promise.resolve({ status: 201 }),
    };
    const result = await runCase(as14, makeContext(adapter, [{ name: "s", fields: ["id"] }] as never));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.equal(legacyWhy(result).cause, "suite");
  });
});

for (const boundary of ["arrange", "guarded-hook", "applicability"] as const) {
  it(`keeps an observed contradiction across the ${boundary} boundary`, async () => {
    const observed = () => {
      // An observed failure names the response that proved it; one with no captured response is not a product failure.
      throw new ObservedConformanceFailure("A decoded fixture response contradicted its requirement.", [
        {
          request: { method: "GET", url: "https://fixture.invalid/observation", headers: {} },
          response: { status: 200, headers: {}, body: "synthetic observation" },
        },
      ]);
    };
    const adapter = httpTarget();
    Object.assign(adapter, { issueGrant: observed });
    const probe: ConformanceCase = {
      caseId: "RS-1/preserve-observation",
      requirementId: "RS-1",
      assertion: "Synthetic check of scope-preserving exception flow.",
      ...(boundary === "applicability" && { appliesWhen: observed }),
      run: async ({ adapter: guarded }) => {
        if (boundary === "guarded-hook") {
          await guarded.issueGrant({ streams: [] });
        } else if (boundary === "arrange") {
          await arrange("arrangement probe", () => Promise.resolve().then(observed));
        }
        return pass();
      },
    };
    const result = await runCase(probe, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}
