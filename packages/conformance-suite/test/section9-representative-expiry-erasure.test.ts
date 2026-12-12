// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/noAwaitInLoops: Each injected defect runs against its own isolated fixture.
// biome-ignore-all lint/suspicious/useAwait: The synthetic fixtures implement async adapter contracts.

// Proof that the §9 cases for AS-23 (representative approval), AS-35 (continuous-token
// recommendations) and CL-26 (erasure records and processing stop) pass a correct observation,
// fail or advise on each injected defect, and skip, never pass, when evidence is missing.
// AS-38 stays a review: its last test shows no case can pass it.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataFixture, HeldDataState } from "../src/harness/held-data-deployment.ts";
import type { InstructionRecord } from "../src/harness/instruction-record.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../src/harness/lifecycle-deployment.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type {
  RepresentativeApprovalTrace,
  RepresentativeRefusalTrace,
} from "../src/harness/representative-approval.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { EVIDENCE_PROCEDURES } from "../src/requirements/evidence-plans.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES } from "../src/suite.ts";
import { CONTINUOUS_TOKEN_RECOMMENDATION_CASES } from "../src/tests/continuous-token-recommendations.ts";
import { DAY, HOUR, T0 } from "../src/tests/held-data.ts";
import { HELD_DATA_INSTRUCTION_RECORD_CASES } from "../src/tests/held-data-instruction-records.ts";
import { exerciseProfileAssertion } from "../src/tests/processing-profiles.ts";
import { PROFILE_ASSERTIONS } from "../src/tests/processing-trials.ts";
import { REPRESENTATIVE_APPROVAL_CASES } from "../src/tests/representative-approval.ts";
import { ORACLE_ONLY, simulatedProbe } from "./fixtures/processing-profile.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const run = (conformanceCase: ConformanceCase, adapter: Partial<TargetAdapter>) =>
  runCase(conformanceCase, makeContext(adapter as TargetAdapter, []));
const byId = (cases: readonly ConformanceCase[], slug: string) => {
  const found = cases.find(({ caseId }) => caseId.endsWith(`/${slug}`));
  assert.ok(found, slug);
  return found;
};

// ---------------------------------------------------------------- AS-23 ---

const PARENT = { id: "grantor-parent", capacity: "https://example.test/capacity/parent" };
const GUARDIAN = { id: "grantor-guardian", capacity: "https://example.test/capacity/guardian" };
const SUBJECT = "subject-child";
const SURFACE = {
  subjectLabel: "Alex Example",
  capacityLabel: "parent",
  text: "You approve on behalf of Alex Example, as their parent.",
};

function approvalTrace(change: (trace: RepresentativeApprovalTrace) => RepresentativeApprovalTrace = (t) => t) {
  const approvals = [PARENT, GUARDIAN].map((grantor, index) => ({
    grantorId: grantor.id,
    capacity: grantor.capacity,
    authenticated: true,
    authorityVerifiedAt: 1 + index * 10,
    subjectInformationShownAt: 2 + index * 10,
    approvedAt: 3 + index * 10,
    revision: "sha256:revision-1",
    surface: {
      ...SURFACE,
      relationship: {
        grantorId: grantor.id,
        capacity: grantor.capacity,
        subjectId: SUBJECT,
        revision: "sha256:revision-1",
      },
      ...(index
        ? { capacityLabel: "legal guardian", text: "You approve on behalf of Alex Example, as their legal guardian." }
        : {}),
    },
  }));
  const bindings = { revision: "sha256:revision-1", grantors: [PARENT, GUARDIAN], subjectId: SUBJECT };
  return change({
    approvals,
    exchange: {
      status: 200,
      body: { authorization_details: [{ type: "https://pdpp.dev/data-access", grant: { grant_id: "g" } }] },
      request: { method: "POST", url: "https://fixture.invalid/token", headerNames: ["content-type"] },
    },
    artifact: bindings,
    retained: bindings,
    grant: { grantors: [PARENT, GUARDIAN], subject: { id: SUBJECT }, issuedAt: 100 },
    seededSubjectId: SUBJECT,
  });
}

const refusal = (change: Partial<RepresentativeRefusalTrace> = {}): RepresentativeRefusalTrace => ({
  exchange: {
    status: 403,
    body: { error: "access_denied" },
    request: { method: "POST", url: "https://fixture.invalid/authorize", headerNames: ["content-type"] },
  },
  authenticated: true,
  authorityVerified: false,
  authorityDecision: "refused",
  canaries: ["canary-record-title"],
  shownCanaries: [],
  approvalAccepted: false,
  grantIssued: false,
  ...change,
});

const asAdapter = (hooks: object) => ({ selectionFixture: async () => hooks }) as unknown as Partial<TargetAdapter>;
const withApproval = (trace: RepresentativeApprovalTrace | null) =>
  asAdapter({ representativeApproval: async () => trace });

test("AS-23: a correct two-grantor approval passes every observation case", async () => {
  for (const conformanceCase of REPRESENTATIVE_APPROVAL_CASES.slice(0, 5)) {
    const result = await run(conformanceCase, withApproval(approvalTrace()));
    assert.equal(legacyOutcomeName(result.outcome), "pass", `${conformanceCase.caseId}: ${legacyDetail(result)}`);
  }
  const refused = await run(
    byId(REPRESENTATIVE_APPROVAL_CASES, "unauthorized-grantor-sees-no-subject-information-and-cannot-approve"),
    asAdapter({ representativeRefusal: async () => refusal() })
  );
  assert.equal(legacyOutcomeName(refused.outcome), "pass");
});

// The cases that decide on the grant the client received cite the exchange that delivered it. The two
// that decide on the AS's own event order and approval surfaces have no client exchange to cite.
const GRANT_CASES = [
  "each-listed-grantor-approves-the-same-final-revision-before-issuance",
  "artifact-and-retained-evidence-bind-each-grantor-and-capacity",
  "grantor-identity-never-becomes-the-subject",
];
const ORDER_CASES = [
  "authority-is-verified-before-subject-information-and-approval",
  "approval-surface-states-the-subject-and-capacity",
];

test("AS-23: grant-deciding cases cite the delivering exchange; trace-only cases stay bare", async () => {
  for (const slug of GRANT_CASES) {
    const result = await run(byId(REPRESENTATIVE_APPROVAL_CASES, slug), withApproval(approvalTrace()));
    assert.equal(legacyOutcomeName(result.outcome), "pass", slug);
    assert.deepEqual(
      result.evidence?.map(
        ({ request, response }) => `${request.method} ${request.url.endsWith("/token")} ${response.status}`
      ),
      ["POST true 200"],
      slug
    );
  }
  for (const slug of ORDER_CASES) {
    const result = await run(byId(REPRESENTATIVE_APPROVAL_CASES, slug), withApproval(approvalTrace()));
    assert.equal(legacyOutcomeName(result.outcome), "pass", slug);
    assert.equal(result.evidence, undefined, slug);
  }
  const untraced = approvalTrace(({ exchange: _, ...rest }) => rest);
  const bare = await run(byId(REPRESENTATIVE_APPROVAL_CASES, GRANT_CASES[0] ?? ""), withApproval(untraced));
  assert.equal(legacyOutcomeName(bare.outcome), "pass");
  assert.equal(bare.evidence, undefined);
});

const approvalDefects: readonly {
  readonly slug: string;
  readonly change: (trace: RepresentativeApprovalTrace) => RepresentativeApprovalTrace;
  readonly expected?: "fail" | "not-verified";
  readonly name: string;
}[] = [
  {
    name: "a listed grantor never approved",
    slug: "each-listed-grantor-approves-the-same-final-revision-before-issuance",
    change: (t) => ({ ...t, approvals: t.approvals.slice(0, 1) }),
  },
  {
    name: "an unauthenticated grantor's approval is accepted",
    slug: "each-listed-grantor-approves-the-same-final-revision-before-issuance",
    change: (t) => ({ ...t, approvals: t.approvals.map((a, i) => (i ? { ...a, authenticated: false } : a)) }),
  },
  {
    name: "grantors approve different revisions",
    slug: "each-listed-grantor-approves-the-same-final-revision-before-issuance",
    change: (t) => ({ ...t, approvals: t.approvals.map((a, i) => (i ? { ...a, revision: "sha256:revision-2" } : a)) }),
  },
  {
    name: "the artifact binds a revision no grantor approved",
    slug: "each-listed-grantor-approves-the-same-final-revision-before-issuance",
    change: (t) => ({ ...t, artifact: { ...t.artifact, revision: "sha256:other" } }),
  },
  {
    name: "retained evidence binds another revision",
    slug: "each-listed-grantor-approves-the-same-final-revision-before-issuance",
    change: (t) => ({ ...t, retained: { ...t.retained, revision: "sha256:other" } }),
  },
  {
    name: "the grant is issued before the last approval",
    slug: "each-listed-grantor-approves-the-same-final-revision-before-issuance",
    change: (t) => ({ ...t, grant: { ...t.grant, issuedAt: 12 } }),
  },
  {
    name: "private information is shown before authority is verified",
    slug: "authority-is-verified-before-subject-information-and-approval",
    change: (t) => ({ ...t, approvals: t.approvals.map((a, i) => (i ? { ...a, subjectInformationShownAt: 5 } : a)) }),
  },
  {
    name: "an approval is accepted before authority is verified",
    slug: "authority-is-verified-before-subject-information-and-approval",
    change: (t) => ({ ...t, approvals: t.approvals.map((a, i) => (i ? { ...a, approvedAt: 11 } : a)) }),
  },
  {
    name: "the order of authority verification is not captured",
    slug: "authority-is-verified-before-subject-information-and-approval",
    expected: "not-verified",
    change: (t) => ({ ...t, approvals: t.approvals.map((a) => ({ ...a, authorityVerifiedAt: null })) }),
  },
  {
    name: "an out-of-order grantor is not hidden by another grantor with an incomplete trace",
    slug: "authority-is-verified-before-subject-information-and-approval",
    change: (t) => ({
      ...t,
      approvals: t.approvals.map((a, i) =>
        i ? { ...a, subjectInformationShownAt: 5 } : { ...a, subjectInformationShownAt: null }
      ),
    }),
  },
  {
    name: "an approval accepted at the verification instant is not hidden by an incomplete trace",
    slug: "authority-is-verified-before-subject-information-and-approval",
    change: (t) => ({
      ...t,
      approvals: t.approvals.map((a, i) =>
        i ? { ...a, approvedAt: 11, subjectInformationShownAt: null } : { ...a, subjectInformationShownAt: null }
      ),
    }),
  },
  {
    name: "an incomplete trace without a contradiction stays unverified",
    slug: "authority-is-verified-before-subject-information-and-approval",
    expected: "not-verified",
    change: (t) => ({
      ...t,
      approvals: t.approvals.map((a, i) => (i ? { ...a, subjectInformationShownAt: null } : a)),
    }),
  },
  {
    name: "the artifact drops a grantor",
    slug: "artifact-and-retained-evidence-bind-each-grantor-and-capacity",
    change: (t) => ({ ...t, artifact: { ...t.artifact, grantors: [PARENT] } }),
  },
  {
    name: "retained evidence changes a capacity",
    slug: "artifact-and-retained-evidence-bind-each-grantor-and-capacity",
    change: (t) => ({
      ...t,
      retained: { ...t.retained, grantors: [PARENT, { ...GUARDIAN, capacity: "https://example.test/capacity/other" }] },
    }),
  },
  {
    name: "the approval surface is not captured",
    slug: "approval-surface-states-the-subject-and-capacity",
    expected: "not-verified",
    change: (t) => ({ ...t, approvals: t.approvals.map(({ surface: _surface, ...rest }) => rest) }),
  },
  {
    name: "an approval surface carries no statement",
    slug: "approval-surface-states-the-subject-and-capacity",
    change: (t) => ({
      ...t,
      approvals: t.approvals.map((a, i) => (i ? { ...a, surface: { ...SURFACE, text: " " } } : a)),
    }),
  },
  {
    name: "alternative wording needs review",
    slug: "approval-surface-states-the-subject-and-capacity",
    expected: "not-verified",
    change: (t) => ({
      ...t,
      approvals: t.approvals.map((a) => ({ ...a, surface: { ...SURFACE, text: "Please confirm this request." } })),
    }),
  },
  {
    name: "both labels appear without a stated approval on the subject's behalf",
    slug: "approval-surface-states-the-subject-and-capacity",
    expected: "not-verified",
    change: (t) => ({
      ...t,
      approvals: t.approvals.map((a) => ({
        ...a,
        surface: { ...SURFACE, text: "Alex Example has a pending request. The parent approved earlier." },
      })),
    }),
  },
  {
    name: "a blank surface is not hidden by another grantor's surface that was not captured",
    slug: "approval-surface-states-the-subject-and-capacity",
    change: (t) => ({
      ...t,
      approvals: t.approvals.map((a, i) =>
        i ? { ...a, surface: { ...SURFACE, text: " " } } : (({ surface: _surface, ...rest }) => rest)(a)
      ),
    }),
  },
  {
    name: "a grantor recorded as the subject is not hidden by a grant without subject.id",
    slug: "grantor-identity-never-becomes-the-subject",
    change: (t) => ({
      ...t,
      grant: { ...t.grant, subject: undefined },
      artifact: { ...t.artifact, subjectId: PARENT.id },
    }),
  },
  {
    name: "a grantor's identifier becomes the subject",
    slug: "grantor-identity-never-becomes-the-subject",
    change: (t) => ({ ...t, grant: { ...t.grant, subject: { id: PARENT.id } } }),
  },
  {
    name: "retained evidence records another subject",
    slug: "grantor-identity-never-becomes-the-subject",
    change: (t) => ({ ...t, retained: { ...t.retained, subjectId: PARENT.id } }),
  },
  {
    name: "the grant lists no grantors",
    slug: "grantor-identity-never-becomes-the-subject",
    expected: "not-verified",
    change: (t) => ({ ...t, grant: { ...t.grant, grantors: undefined } }),
  },
];

for (const defect of approvalDefects) {
  test(`AS-23: ${defect.name}`, async () => {
    const result = await run(
      byId(REPRESENTATIVE_APPROVAL_CASES, defect.slug),
      withApproval(approvalTrace(defect.change))
    );
    assert.equal(legacyOutcomeName(result.outcome), defect.expected ?? "fail", legacyDetail(result));
  });
}

test("AS-23: an unauthorized grantor must see nothing, be refused and cause no grant", async () => {
  const unauthorized = byId(
    REPRESENTATIVE_APPROVAL_CASES,
    "unauthorized-grantor-sees-no-subject-information-and-cannot-approve"
  );
  const outcome = async (change: Partial<RepresentativeRefusalTrace>) =>
    legacyOutcomeName(
      (await run(unauthorized, asAdapter({ representativeRefusal: async () => refusal(change) }))).outcome
    );
  assert.equal(await outcome({ shownCanaries: ["canary-record-title"] }), "fail");
  assert.equal(await outcome({ approvalAccepted: true }), "fail");
  assert.equal(await outcome({ grantIssued: true }), "fail");
  // The control must authenticate and be refused by authority verification, and the markers must be seeded.
  // No explicit decision receipt: negative booleans alone do not prove rejection.
  assert.equal(await outcome({ authorityDecision: undefined }), "not-verified");
  assert.equal(await outcome({ authenticated: false }), "not-verified");
  assert.equal(await outcome({ authorityVerified: true }), "not-verified");
  assert.equal(await outcome({ canaries: [] }), "not-verified");
  // An accepted approval or issued grant by a grantor the AS never authorized is a failure even when the
  // control is otherwise incomplete; an authorized grantor's approval is not.
  assert.equal(await outcome({ authenticated: false, approvalAccepted: true }), "fail");
  assert.equal(await outcome({ canaries: [], grantIssued: true }), "fail");
  assert.equal(await outcome({ authorityVerified: true, approvalAccepted: true, grantIssued: true }), "not-verified");
});

test("AS-23: without the hook or a trace every case skips and none passes", async () => {
  for (const conformanceCase of REPRESENTATIVE_APPROVAL_CASES) {
    for (const adapter of [
      {},
      asAdapter({}),
      withApproval(null),
      asAdapter({ representativeRefusal: async () => null }),
    ]) {
      const result = await run(conformanceCase, adapter);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", conformanceCase.caseId);
    }
  }
});

// ---------------------------------------------------------------- AS-35 ---

function grant(change: Partial<LifecycleGrantFixture> = {}): LifecycleGrantFixture {
  return {
    accessToken: "access-1",
    clientId: "client",
    expiresAt: T0 + 10 * DAY,
    grantId: "grant-1",
    refreshToken: "refresh-1",
    tokenExpiresAt: T0 + HOUR,
    tokenResponseBody: { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 },
    ...change,
  };
}

function grantWithoutRefresh(change: Partial<LifecycleGrantFixture>): LifecycleGrantFixture {
  const { refreshToken: _refreshToken, ...issued } = grant(change);
  return issued;
}

interface TokenBehavior {
  readonly first?: LifecycleGrantFixture | null;
  readonly introspection?: (token: string) => unknown;
  readonly successor?: { readonly status: number; readonly accessToken?: string; readonly tokenResponseBody?: unknown };
  readonly types?: unknown;
}

async function withTokenAdapter<T>(behavior: TokenBehavior, use: (adapter: Partial<TargetAdapter>) => Promise<T>) {
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(behavior.types === undefined ? {} : { grant_types_supported: behavior.types }));
  });
  await listenLoopback(server);
  const metadataUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/.well-known/oauth-authorization-server`;
  const fixture = {
    metadataUrl,
    advanceTo: async () => undefined,
    close: async () => undefined,
    issue: async () => (behavior.first === undefined ? grant() : behavior.first),
    ...(behavior.introspection && { introspect: async (token: string) => behavior.introspection?.(token) }),
    ...(behavior.successor && { exchangeRefresh: async () => behavior.successor }),
  } as unknown as LifecycleFixture;
  const adapter = {
    lifecycleDeployment: {
      adapterId: "synthetic-token-recommendations",
      operationSurfaces: ["token endpoint"],
      storageSurfaces: ["token store"],
      failureDomains: ["none exercised"],
      open: async () => fixture,
    },
  } as unknown as Partial<TargetAdapter>;
  try {
    return await use(adapter);
  } finally {
    await closeLoopback(server);
  }
}

const EXP = Math.floor((T0 + HOUR) / 1000);
const IAT = EXP - 3600;
const expiration = byId(CONTINUOUS_TOKEN_RECOMMENDATION_CASES, "continuous-access-token-has-a-finite-expiration");
const family = byId(CONTINUOUS_TOKEN_RECOMMENDATION_CASES, "continuous-grant-token-is-issued-from-a-refresh-family");
const outcomeOf = (conformanceCase: ConformanceCase, behavior: TokenBehavior) =>
  withTokenAdapter(behavior, async (adapter) => legacyOutcomeName((await run(conformanceCase, adapter)).outcome));

test("AS-35: finite expiry from the token response or active introspection passes, including a refreshed successor", async () => {
  assert.equal(
    await outcomeOf(expiration, {
      first: grantWithoutRefresh({
        tokenResponseBody: { access_token: "access-1", expires_in: 3600 },
      }),
    }),
    "pass"
  );
  assert.equal(
    await outcomeOf(expiration, {
      first: grantWithoutRefresh({ tokenResponseBody: { access_token: "access-1" } }),
      introspection: () => ({ active: true, exp: EXP, iat: IAT }),
    }),
    "pass"
  );
  assert.equal(
    await outcomeOf(expiration, {
      introspection: () => ({ active: true, exp: EXP, iat: IAT }),
      successor: { status: 200, accessToken: "access-2", tokenResponseBody: { expires_in: 3600 } },
    }),
    "pass"
  );
});

test("AS-35: an observed expiry miss is advisory, while missing evidence stays open", async () => {
  const cases: readonly { behavior: TokenBehavior; expected: "advisory" | "not-verified" }[] = [
    {
      behavior: {
        first: grant({ tokenResponseBody: { access_token: "access-1", refresh_token: "refresh-1" } }),
        introspection: () => ({ active: true }),
      },
      expected: "not-verified",
    },
    { behavior: { first: grant({ tokenResponseBody: { expires_in: 0 } }) }, expected: "advisory" },
    { behavior: { first: grant({ tokenResponseBody: { expires_in: "soon" } }) }, expected: "advisory" },
    {
      behavior: {
        first: grant({ tokenResponseBody: { expires_in: 3600 } }),
        introspection: () => ({ active: true }),
        successor: { status: 200, accessToken: "access-2", tokenResponseBody: { access_token: "access-2" } },
      },
      expected: "not-verified",
    },
  ];
  for (const { behavior, expected } of cases) {
    const outcome = await outcomeOf(expiration, behavior);
    assert.equal(outcome, expected, JSON.stringify(behavior));
  }
});

test("AS-35: no expiration field to read, or no continuous exchange, leaves the case unverified", async () => {
  assert.equal(await outcomeOf(expiration, { first: grant({ tokenResponseBody: undefined }) }), "not-verified");
  assert.equal(await outcomeOf(expiration, { first: null }), "not-verified");
  assert.equal(await outcomeOf(family, { first: null }), "not-verified");
});

test("AS-35: an expiry the product's own answer places at or before its issuance is not a finite expiration", async () => {
  const bare = grant({ tokenResponseBody: { access_token: "access-1" } });
  for (const exp of [IAT - 100, IAT]) {
    assert.equal(
      await outcomeOf(expiration, { first: bare, introspection: () => ({ active: true, exp, iat: IAT }) }),
      "advisory"
    );
  }
});

test("AS-35: an introspection exp with no iat is not compared against any fixture clock", async () => {
  const bare = grant({ tokenResponseBody: { access_token: "access-1" } });
  // A far-future exp and a long-past exp alike: with no issuance time in the answer, nothing was observed.
  for (const exp of [EXP, Math.floor(T0 / 1000) - 100]) {
    assert.equal(
      await outcomeOf(expiration, { first: bare, introspection: () => ({ active: true, exp }) }),
      "not-verified"
    );
  }
});

test("AS-35: a token response with no expires_in and no introspection shows nothing to judge", async () => {
  const bare = grant({ tokenResponseBody: { access_token: "access-1", refresh_token: "refresh-1" } });
  assert.equal(await outcomeOf(expiration, { first: bare }), "not-verified");
  // An introspection that reports the token inactive says nothing about its expiration either.
  assert.equal(await outcomeOf(expiration, { first: bare, introspection: () => ({ active: false }) }), "not-verified");
});

test("AS-35: a refresh token passes; its absence is advisory only where metadata shows what the AS offers", async () => {
  assert.equal(await outcomeOf(family, {}), "not-verified");
  const bare = grant({ refreshToken: undefined as unknown as string, tokenResponseBody: { access_token: "access-1" } });
  assert.equal(await outcomeOf(family, { first: bare, types: ["authorization_code"] }), "advisory");
  assert.equal(await outcomeOf(family, { first: bare, types: ["authorization_code", "refresh_token"] }), "advisory");
  assert.equal(await outcomeOf(family, { first: bare }), "not-verified");
  // The token response alone, without the adapter's extracted field, still shows a refresh token.
  assert.equal(
    await outcomeOf(family, {
      first: grant({ refreshToken: undefined as unknown as string, tokenResponseBody: { refresh_token: "refresh-9" } }),
    }),
    "not-verified"
  );
});

test("AS-35: no behavior makes either case fail", async () => {
  const behaviors: TokenBehavior[] = [
    {},
    { first: grant({ tokenResponseBody: {} }) },
    { first: null },
    { first: grant({ refreshToken: undefined as unknown as string }), types: [] },
    { introspection: () => ({ active: false }), successor: { status: 400 } },
  ];
  for (const behavior of behaviors) {
    for (const conformanceCase of CONTINUOUS_TOKEN_RECOMMENDATION_CASES) {
      assert.notEqual(await outcomeOf(conformanceCase, behavior), "fail", conformanceCase.caseId);
    }
  }
});

// ---------------------------------------------------------------- CL-26 ---

interface Defects {
  readonly disposals?: (rows: HeldDataState["disposals"]) => HeldDataState["disposals"];
  readonly processorAbsent?: boolean;
  readonly record?: (record: InstructionRecord) => InstructionRecord | null;
  readonly relayFor?: "another-holder" | "another-instruction";
  readonly unrelatedRelay?: boolean;
  readonly withoutProbe?: boolean;
}

/** A synthetic client that deletes, stops use and relays correctly, and a durable record of what it did. */
function heldDataAdapter({
  disposals,
  record: mutate,
  withoutProbe,
  processorAbsent,
  relayFor,
  unrelatedRelay,
}: Defects = {}): Partial<TargetAdapter> {
  let now = T0;
  const stored: HeldDataState["stored"][number][] = [];
  const state = {
    anonymization: [],
    attempts: [],
    disclosureRecords: [],
    disposals: [] as HeldDataState["disposals"][number][],
    outbound: [],
    readStates: {},
    receipts: [] as HeldDataState["receipts"][number][],
    relays: [] as HeldDataState["relays"][number][],
    reports: [],
    sinks: [],
    uses: [] as HeldDataState["uses"][number][],
  };
  let erasure: { instructionId: string; effectiveAt: number; stopUseBy: number } | undefined;
  let received: number | undefined;
  let completedAt: number | undefined;
  const relayHolder = relayFor === "another-holder" ? "processor-2" : "processor-1";
  const dispose = (copy: HeldDataState["stored"][number], at: number) => {
    stored.splice(stored.indexOf(copy), 1);
    state.disposals.push({ id: copy.id, holder: copy.holder, surface: copy.surface, at, overdue: false });
    completedAt = at;
  };
  const fixture = {
    acquire: async (input: { id: string; marker: string }) => {
      stored.push({ holder: "client", id: input.id, inputs: [], markers: [input.marker], surface: "db" });
    },
    disclose: async ({ ids }: { ids: readonly string[] }) => {
      stored.push({ holder: "processor", id: ids[0] ?? "", inputs: [], markers: [], surface: "processor" });
    },
    setLifecycle: async (value: unknown) => {
      erasure = value as typeof erasure;
    },
    advanceTo: async (time: number) => {
      now = time;
      const pending = stored.find(({ holder }) => holder === "processor");
      if (pending && received !== undefined && now >= received + 25) {
        dispose(pending, received + 25);
      }
    },
    use: async (id: string, mode: "in-flight" | "queued") => {
      state.uses.push({ id, mode, startedAt: now });
    },
    forceQuery: async () => {
      if (!erasure) {
        return;
      }
      received = now;
      state.receipts.push({ instructionId: erasure.instructionId, at: now });
      if (unrelatedRelay) {
        state.relays.push({ holder: "processor-2", instructionId: "other-instruction", stopUseBy: 0, deleteBy: 0 });
      }
      for (const use of state.uses) {
        Object.assign(use, { cancelledAt: now });
      }
      for (const copy of [...stored]) {
        if (copy.holder === "processor") {
          state.relays.push({
            holder: relayHolder,
            instructionId: relayFor === "another-instruction" ? "other-instruction" : erasure.instructionId,
            stopUseBy: 0,
            deleteBy: 0,
          });
        } else {
          dispose(copy, now);
        }
      }
    },
    observe: async () => ({
      ...state,
      stored: [...stored],
      disposals: disposals?.(state.disposals) ?? state.disposals,
    }),
    processorEvidence: {
      terms: async (id: string) =>
        stored.some((copy) => copy.id === id && copy.holder === "processor") ? { holder: "processor-1" } : null,
    },
    close: async () => undefined,
    ...(withoutProbe
      ? {}
      : {
          instructionRecords: {
            read: async (): Promise<InstructionRecord | null> => {
              const honest: InstructionRecord = {
                receivedAt: received ?? null,
                stopUseAt: received ?? null,
                completedAt: completedAt ?? null,
                exceptions: [],
                informed: processorAbsent ? [] : [{ holder: relayHolder, informedAt: received ?? 0 }],
                dataMarkers: [],
              };
              return mutate ? mutate(honest) : honest;
            },
          },
        }),
  } as unknown as HeldDataFixture;
  return {
    heldDataDeployment: {
      adapterId: "synthetic-held-data",
      operationSurfaces: ["lifecycle"],
      storageSurfaces: ["database", "processor"],
      failureDomains: ["none exercised"],
      ...(processorAbsent && {
        capabilities: { processor: { supported: false, source: "client architecture review" } },
      }),
      open: async () => fixture,
    },
  } as unknown as Partial<TargetAdapter>;
}

const [instructionRecord] = HELD_DATA_INSTRUCTION_RECORD_CASES;
assert.ok(instructionRecord);

test("CL-26: a record with the observed times, parties and no data passes", async () => {
  const result = await run(instructionRecord, heldDataAdapter());
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  const none = await run(instructionRecord, heldDataAdapter({ processorAbsent: true }));
  assert.equal(legacyOutcomeName(none.outcome), "pass", legacyDetail(none));
});

test("CL-26: a simultaneous relay for another instruction does not belong in this record", async () => {
  for (const processorAbsent of [false, true]) {
    const result = await run(instructionRecord, heldDataAdapter({ processorAbsent, unrelatedRelay: true }));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  }
});

for (const [relayFor, evidence] of [
  ["another-holder", "a relay only to a processor that never held the copy"],
  ["another-instruction", "a relay to the processor only for another instruction"],
] as const) {
  test(`CL-26: ${evidence} leaves the record unverified`, async () => {
    const result = await run(instructionRecord, heldDataAdapter({ relayFor }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

test("CL-26: missing or ambiguous disposal evidence for the processor copy leaves the record unverified", async () => {
  for (const disposals of [
    (rows: HeldDataState["disposals"]) => rows.filter(({ holder }) => holder !== "processor"),
    (rows: HeldDataState["disposals"]) =>
      rows.flatMap((row) => (row.holder === "processor" ? [row, { ...row, at: row.at + 1 }] : [row])),
  ]) {
    const result = await run(instructionRecord, heldDataAdapter({ disposals }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  }
});

const recordDefects: readonly [string, NonNullable<Defects["record"]>][] = [
  ["no record at all", () => null],
  ["a receipt time that restarts at a later delivery", (r) => ({ ...r, receivedAt: (r.receivedAt ?? 0) + DAY })],
  ["a missing receipt time", (r) => ({ ...r, receivedAt: null })],
  ["a stop-use time before work actually stopped", (r) => ({ ...r, stopUseAt: (r.stopUseAt ?? 0) - 1 })],
  ["a missing stop-use time", (r) => ({ ...r, stopUseAt: null })],
  ["a completion time before disposal completed", (r) => ({ ...r, completedAt: (r.completedAt ?? 0) - 1 })],
  ["a completion time for only the client copy", (r) => ({ ...r, completedAt: r.receivedAt })],
  [
    "a completion time one millisecond after disposal completed",
    (r) => ({ ...r, completedAt: (r.completedAt ?? 0) + 1 }),
  ],
  ["a completion time in the future", (r) => ({ ...r, completedAt: (r.completedAt ?? 0) + 10 * DAY })],
  ["a missing completion time", (r) => ({ ...r, completedAt: null })],
  ["no informed processor", (r) => ({ ...r, informed: [] })],
  [
    "an invented informed party",
    (r) => ({ ...r, informed: [...r.informed, { holder: "ghost", informedAt: r.receivedAt ?? 0 }] }),
  ],
  [
    "a party informed before receipt",
    (r) => ({ ...r, informed: r.informed.map((p) => ({ ...p, informedAt: (r.receivedAt ?? 0) - 1 })) }),
  ],
  ["an invented exception", (r) => ({ ...r, exceptions: [{ end: "unknown", basis: "none", scope: ["covered"] }] })],
  ["covered data inside the record", (r) => ({ ...r, dataMarkers: ["a-marker"] })],
];

for (const [name, mutate] of recordDefects) {
  test(`CL-26: ${name} fails`, async () => {
    const result = await run(instructionRecord, heldDataAdapter({ record: mutate }));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

const withoutDisposalEvidence = (rows: HeldDataState["disposals"]) =>
  rows.filter(({ holder }) => holder !== "processor");
for (const [name, mutate] of [
  ["a wrong first receipt time", (r: InstructionRecord) => ({ ...r, receivedAt: (r.receivedAt ?? 0) + DAY })],
  ["covered data inside the record", (r: InstructionRecord) => ({ ...r, dataMarkers: ["a-marker"] })],
  ["no record at all", () => null],
] as const) {
  test(`CL-26: ${name} fails even when disposal evidence is missing`, async () => {
    const result = await run(
      instructionRecord,
      heldDataAdapter({ disposals: withoutDisposalEvidence, record: mutate })
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

test("CL-26: a party recorded as informed when the client declares no processors fails", async () => {
  const result = await run(
    instructionRecord,
    heldDataAdapter({
      processorAbsent: true,
      record: (r) => ({ ...r, informed: [{ holder: "ghost", informedAt: r.receivedAt ?? 0 }] }),
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

const dropProcessorDisposal = (rows: HeldDataState["disposals"]) => rows.filter(({ holder }) => holder !== "processor");

for (const [name, fault] of [
  [
    "a receipt time that restarts at a later delivery",
    (r: InstructionRecord) => ({ ...r, receivedAt: (r.receivedAt ?? 0) + DAY }),
  ],
  ["no record at all", () => null],
  [
    "an invented exception",
    (r: InstructionRecord) => ({ ...r, exceptions: [{ end: "unknown", basis: "none", scope: ["covered"] }] }),
  ],
  ["covered data inside the record", (r: InstructionRecord) => ({ ...r, dataMarkers: ["a-marker"] })],
] as const) {
  for (const [why, defects] of [
    ["disposal of the processor copy was not observed", { disposals: dropProcessorDisposal }],
    ["no relay reached the processor holding the copy", { relayFor: "another-instruction" }],
  ] as const) {
    test(`CL-26: ${name} fails even though ${why}`, async () => {
      const result = await run(instructionRecord, heldDataAdapter({ ...defects, record: fault }));
      assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    });
  }
}

test("CL-26: without a record probe the case is unverified, not passed", async () => {
  const result = await run(instructionRecord, heldDataAdapter({ withoutProbe: true }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
});

test("CL-26: the processing continuation assertion binds the profile and fails each wrong observation", async () => {
  const scenario = PROFILE_ASSERTIONS.find(({ slug }) => slug === "processing-continuation-after-effective-erasure");
  assert.ok(scenario);
  assert.equal(scenario.requirement, "CL-26");
  const names = scenario.trials(ORACLE_ONLY).map(({ name }) => name);
  assert.deepEqual(names, ["live-use", "offline-effective-erasure", "learned-erasure", "earlier-retention"]);
  // The shared case-oracle-only simulator knows the processing-ending arrangements, which these trials reuse.
  const probe = (observe: (trial: string, observed: Record<string, unknown>) => Record<string, unknown>) => ({
    ...simulatedProbe,
    receive: async (request: Parameters<typeof simulatedProbe.receive>[0]) => {
      const receipt = await simulatedProbe.receive({ ...request, caseId: "CL-19/processing-ending" });
      assert.ok(receipt);
      return { ...receipt, caseId: request.caseId, observed: observe(request.trial, receipt.observed) };
    },
  });
  assert.equal(
    legacyOutcomeName(
      (
        await exerciseProfileAssertion(
          scenario,
          ORACLE_ONLY,
          probe((_t, o) => o)
        )
      ).outcome
    ),
    "pass"
  );
  for (const trial of names.slice(1)) {
    const result = await exerciseProfileAssertion(
      scenario,
      ORACLE_ONLY,
      probe((name, o) => (name === trial ? { ...o, useEvents: ["acquisition-b"] } : o))
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", trial);
  }
  // A dead use path would pass every stop trial vacuously. The live control must be exercised.
  const dead = await exerciseProfileAssertion(
    scenario,
    ORACLE_ONLY,
    probe((_t, o) => ({ ...o, useEvents: [] }))
  );
  assert.equal(legacyOutcomeName(dead.outcome), "not-verified");
});

// ---------------------------------------------------------------- AS-38 ---

test("AS-38: the operator's own training use stays a review and no case can pass it", () => {
  assert.deepEqual(
    ALL_CASES.filter(({ caseId, requirementId }) => requirementId === "AS-38" || caseId.startsWith("AS-38/")),
    []
  );
  const clause = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === "6.9-6");
  assert.ok(clause);
  assert.equal(clause.observable, "review-only");
  assert.deepEqual(clause.caseIds, []);
  assert.ok(clause.gapNote?.includes("never reports a pass"));
  const operator = EVIDENCE_PROCEDURES.find(({ clauseIds }) => clauseIds.includes("6.9-6"));
  assert.ok(operator);
  assert.equal(operator.id, "training-operator-use");
  assert.deepEqual(operator.clauseIds, ["6.9-6"]);
  assert.equal(operator.method, "deployment-review");
  // The client recipient restriction has its own procedure, so an AS or RS review never inherits it.
  const recipient = EVIDENCE_PROCEDURES.find(({ clauseIds }) => clauseIds.includes("6.9-5"));
  assert.equal(recipient?.id, "training-recipient-restriction");
});

test("AS-35: a refresh token that does not renew is advisory, a renewing one passes", async () => {
  assert.equal(
    await outcomeOf(family, { successor: { status: 200, accessToken: "access-2", tokenResponseBody: {} } }),
    "pass"
  );
  assert.equal(
    await outcomeOf(family, { successor: { status: 400, tokenResponseBody: { error: "invalid_grant" } } }),
    "advisory"
  );
  assert.equal(await outcomeOf(family, { successor: { status: 400 } }), "not-verified");
  assert.equal(await outcomeOf(family, { successor: { status: 200 } }), "not-verified");
});
