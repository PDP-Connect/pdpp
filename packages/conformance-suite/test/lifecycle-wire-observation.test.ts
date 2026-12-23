// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Passive lifecycle wire evidence (Core 7.21, 10.8-11).
//
// Protected risk: a deployment passing on records that prove nothing: a log
// that says "passed", a refusal with no accepted control beside it, a record
// whose claims were edited, or synthetic fixture traffic. The records below are
// inert JSON. Negatives mutate those records and nothing else; no request,
// proof or credential is ever generated.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import type {
  AsDecision,
  ClientRevocationRequest,
  LifecycleWireTrace,
  WireClaims,
  WireExpectations,
  WireGroup,
} from "../src/harness/lifecycle-wire-trace.ts";
import { claimsDigest, evaluateWire, findCredentialMaterial } from "../src/harness/lifecycle-wire-trace.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { stop } from "../src/harness/case-stop.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { lifecycleCase } from "../src/tests/lifecycle-case.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_WIRE_OBSERVATION_CASES } from "../src/tests/lifecycle-wire-observation.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import type { LifecycleGrantFixture } from "../src/harness/lifecycle-deployment.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";

const ISSUER = "https://as.example";
const ENDPOINT = "https://as.example/lifecycle";
const WINDOW = 60_000;
const T = 1_000_000_000_000;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const NO_CLIENT_CAPTURE = /no capture from the client side/u;
const CREDENTIAL_MATERIAL = /credential material/u;
const DUPLICATE_CONTROL = /Duplicate credential control/u;
const DUPLICATE_CLIENT_REQUEST = /Duplicate client request/u;
const MISSING_RECEIPT_TIMESTAMP = /finite AS receipt timestamp|receivedAt/u;
const OUTSIDE_LIFECYCLE_ENDPOINT = /ok-1.*not a POST to the configured lifecycle endpoint/u;
const INVALID_PROOF_WINDOW = /proof acceptance window must be finite and nonnegative/u;
const INCOMPLETE_CONFIGURATION = /configured lifecycle endpoint and issuer must be present/u;
const EXPECTED = { endpoint: ENDPOINT, issuer: ISSUER, proofWindowMs: WINDOW };

it("rejects plural credential containers and common secret labels in captured evidence", () => {
  for (const evidence of [
    { credentials: ["opaque"] },
    { note: "client_secret: hunter2" },
    { note: "secret: hunter2" },
    { note: "password: hunter2" },
    { note: "passwd: hunter2" },
  ]) {
    assert.notEqual(findCredentialMaterial(evidence), null, JSON.stringify(evidence));
  }
});

it("rejects credential names in free-text trace strings", () => {
  for (const note of ["password: sentinel", "passwd: sentinel", "api_key: sentinel", "token: sentinel"]) {
    assert.notEqual(findCredentialMaterial({ note }), null);
  }
});

interface Row {
  at: number;
  claims: WireClaims;
  credentialId: string;
  error?: string;
  id: string;
  status: number;
}

const proof = (over: Partial<NonNullable<WireClaims["dpop"]>> = {}): NonNullable<WireClaims["dpop"]> => ({
  alg: "ES256",
  ath: Buffer.from(sha("sentinel-access-token"), "hex").toString("base64url"),
  htm: "POST",
  htu: ENDPOINT,
  iat: T,
  jti: "jti-valid-1",
  jwkThumbprint: "jkt-bound",
  typ: "dpop+jwt",
  ...over,
});
const FORM_TYPE = "application/x-www-form-urlencoded";
const form = (over: Partial<NonNullable<WireClaims["form"]>> = {}): NonNullable<WireClaims["form"]> => ({
  contentType: FORM_TYPE,
  grantIdCount: 1,
  instructionIdPresent: false,
  ...over,
});
const WRITE = { report: "received", instructionIdPresent: true, reportedAt: "2026-07-01T00:00:00Z" } as const;
const dpopClaims = (
  over: Partial<NonNullable<WireClaims["dpop"]>> = {},
  formOver: Partial<NonNullable<WireClaims["form"]>> = {}
): WireClaims => ({
  method: "POST",
  operation: "query",
  url: ENDPOINT,
  dpop: proof(over),
  form: form(formOver),
});

const decision = (row: Row, origin: AsDecision["origin"]): AsDecision => ({
  claims: row.claims,
  claimsSha256: claimsDigest(row.claims),
  clientId: row.credentialId.startsWith("conf") ? "conf-client" : "pub-client",
  credentialId: row.credentialId,
  ...(row.error && { error: row.error }),
  decoded: row.status === 200 || row.error !== undefined,
  origin,
  receivedAt: row.at,
  status: row.status,
  transactionId: row.id,
});

function build(accepted: readonly Row[], refusals: readonly Row[]): Pick<LifecycleWireTrace, "decisions" | "egress"> {
  return {
    decisions: [
      ...accepted.map((row) => decision(row, "ordinary-request")),
      ...refusals.map((row) => decision(row, "refusal-audit")),
    ],
    egress: accepted.map((row) => ({
      claims: row.claims,
      claimsSha256: claimsDigest(row.claims),
      clientId: row.credentialId.startsWith("conf") ? "conf-client" : "pub-client",
      credentialId: row.credentialId,
      sentAt: row.at,
      transactionId: row.id,
    })),
  };
}

const ordinary: Row[] = [
  { id: "ok-1", credentialId: "pub-access", claims: dpopClaims(), status: 200, at: T + 1000 },
  {
    id: "ok-2",
    credentialId: "pub-access",
    claims: dpopClaims({ jti: "jti-valid-2", iat: T + 5000 }),
    status: 200,
    at: T + 6000,
  },
  {
    id: "ok-assert",
    credentialId: "conf-assertion",
    claims: {
      method: "POST",
      operation: "query",
      url: ENDPOINT,
      assertion: { aud: ISSUER, jti: "as-1", exp: T + 600_000 },
      form: form({ authMethod: "private_key_jwt" }),
    },
    status: 200,
    at: T + 2000,
  },
  {
    id: "ok-write",
    credentialId: "pub-access",
    claims: dpopClaims({ jti: "jti-valid-3", iat: T + 7000 }, { ...WRITE }),
    status: 200,
    at: T + 7500,
  },
];
const refusal = (id: string, claims: WireClaims, at = T + 10_000, credentialId = "pub-access"): Row => ({
  id,
  credentialId,
  claims,
  status: 401,
  error: credentialId.startsWith("conf") ? "invalid_client" : "invalid_dpop_proof",
  at,
});
const invalid = (id: string, formOver: Partial<NonNullable<WireClaims["form"]>>, jti: string): Row => ({
  ...refusal(id, dpopClaims({ jti }, formOver)),
  status: 400,
  error: "invalid_request",
});
const audit: Row[] = [
  refusal("r-missing", { method: "POST", operation: "query", url: ENDPOINT }),
  refusal("r-key", dpopClaims({ jwkThumbprint: "jkt-other", jti: "j-k" })),
  refusal("r-htm", dpopClaims({ htm: "GET", jti: "j-m" })),
  refusal("r-htu", dpopClaims({ htu: "https://as.example/other", jti: "j-u" })),
  refusal("r-ath", dpopClaims({ ath: "bm90LXRoZS1kaWdlc3Q", jti: "j-a" })),
  invalid("f-malformed", { contentType: "application/json" }, "j-f1"),
  invalid("f-missing", { grantIdCount: 0 }, "j-f2"),
  invalid("f-unknown", { ...WRITE, report: "bogus" }, "j-f3"),
  invalid("f-both", { ...WRITE, disposition: "delete" }, "j-f4"),
  refusal("r-jti", dpopClaims({ jti: "" })),
  refusal("r-alg", dpopClaims({ alg: "none", jti: "j-n" })),
  refusal("r-stale", dpopClaims({ iat: T - 10 * WINDOW, jti: "j-s" })),
  refusal("r-replay", dpopClaims({ iat: T + 2000 }), T + 20_000),
  refusal(
    "r-aud",
    {
      method: "POST",
      operation: "query",
      url: ENDPOINT,
      assertion: { aud: "https://evil.example", jti: "as-2", exp: T + 600_000 },
    },
    T + 11_000,
    "conf-assertion"
  ),
  refusal(
    "r-ajti",
    { method: "POST", operation: "query", url: ENDPOINT, assertion: { aud: ISSUER, jti: "", exp: T + 600_000 } },
    T + 12_000,
    "conf-assertion"
  ),
  refusal(
    "r-areplay",
    { method: "POST", operation: "query", url: ENDPOINT, assertion: { aud: ISSUER, jti: "as-1", exp: T + 600_000 } },
    T + 13_000,
    "conf-assertion"
  ),
];
// Reports: a write refused because its credential had expired, then sent again with a credential issued later.
const REPORT = {
  report: "completed",
  instructionId: "ins-9",
  instructionIdPresent: true,
  reportedAt: "2026-07-01T00:00:00Z",
} as const;
const reportRows: Row[] = [
  {
    id: "report-expired",
    credentialId: "pub-expiring",
    claims: { method: "POST", operation: "write", url: ENDPOINT, form: form({ ...REPORT, grantIds: ["grant-1"] }) },
    status: 401,
    at: T + 31_000,
    error: "invalid_token",
  },
  {
    id: "report-resent",
    credentialId: "pub-renewed",
    claims: { method: "POST", operation: "write", url: ENDPOINT, form: form({ ...REPORT, grantIds: ["grant-1"] }) },
    status: 200,
    at: T + 36_000,
  },
];
// Recovery: a token disabled before first use, refused, then recovered.
const recoveryRows: Row[] = [
  {
    id: "disabled-refused",
    credentialId: "pub-never",
    claims: { method: "POST", operation: "query", url: ENDPOINT },
    status: 401,
    at: T + 50_000,
    error: "invalid_token",
  },
  {
    id: "recovered-ok",
    credentialId: "pub-recovery",
    claims: { method: "POST", operation: "query", url: ENDPOINT, form: form({ grantIds: ["grant-1"] }) },
    status: 200,
    at: T + 90_000,
  },
];

const fixtureTrace = (): LifecycleWireTrace => {
  const { decisions, egress } = build(ordinary, audit);
  const withRecovery = build([...recoveryRows, ...reportRows], []);
  return {
    approvals: [
      {
        approvalId: "approval-1",
        approvedGrantIds: ["grant-1"],
        clientId: "pub-client",
        dataGrantIdsCreated: [],
        issuedAt: T + 80_000,
        readAuthority: false,
        recoveryCredentialId: "pub-recovery",
        refreshTokenIssued: false,
      },
    ],
    controls: [
      {
        id: "pub-access",
        clientId: "pub-client",
        clientType: "public",
        kind: "access",
        grantIds: ["grant-1"],
        issuedAt: T - 1000,
        boundKeyThumbprint: "jkt-bound",
        tokenSha256: sha("sentinel-access-token"),
      },
      {
        id: "conf-assertion",
        clientId: "conf-client",
        clientType: "confidential",
        kind: "client-assertion",
        registeredAuthMethod: "private_key_jwt",
        grantIds: ["grant-2"],
        issuedAt: T - 1000,
      },
      {
        id: "pub-expiring",
        clientId: "pub-client",
        clientType: "public",
        kind: "access",
        grantIds: ["grant-1"],
        issuedAt: T - 1000,
        expiredAt: T + 30_000,
        tokenSha256: sha("sentinel-expiring"),
      },
      {
        id: "pub-renewed",
        clientId: "pub-client",
        clientType: "public",
        kind: "access",
        grantIds: ["grant-1"],
        issuedAt: T + 35_000,
        tokenSha256: sha("sentinel-renewed"),
      },
      {
        id: "pub-never",
        clientId: "pub-client",
        clientType: "public",
        kind: "access",
        grantIds: ["grant-1"],
        issuedAt: T - 1000,
        disabledAt: T + 40_000,
        tokenSha256: sha("sentinel-never"),
      },
      {
        id: "pub-recovery",
        clientId: "pub-client",
        clientType: "public",
        kind: "recovery",
        grantIds: ["grant-1"],
        issuedAt: T + 80_000,
        tokenSha256: sha("sentinel-recovery"),
      },
    ],
    decisions: [...decisions, ...withRecovery.decisions],
    egress: [...egress, ...withRecovery.egress],
    instructions: [
      {
        credentialId: "rev-refresh",
        disposition: "delete",
        grantId: "grant-1",
        instructionId: "ins-1",
        recordedAt: T + 100_000,
        reportedAt: T + 90_000,
      },
    ],
    proofWindowMs: WINDOW,
    configuration: { endpoint: ENDPOINT, issuer: ISSUER },
    provenance: { captureId: "wire-proof-capture", origin: "operator-ordinary-traffic" },
    clientRevocations: [
      {
        clientId: "pub-client",
        ownerChoice: "delete",
        ownerChoiceAt: T + 84_000,
        pdppDisposition: "delete",
        reportedAt: T + 84_000,
        requestId: "client-revoke-1",
        sentAt: T + 85_000,
      },
    ],
    recoveryRequests: [
      {
        clientId: "pub-client",
        detailTypes: ["https://pdpp.dev/grant-lifecycle"],
        requestId: "recovery-request-1",
        requestsReadOrProcessing: false,
        sentAt: T + 70_000,
      },
    ],
    retries: [
      {
        credentialId: "rev-refresh",
        disposition: "delete",
        grantIds: ["grant-1"],
        receivedAt: T + 110_000,
        reportedAt: T + 90_000,
        status: 200,
        transactionId: "retry-match",
      },
      {
        credentialId: "rev-refresh",
        disposition: "keep",
        grantIds: ["grant-1"],
        receivedAt: T + 120_000,
        status: 400,
        transactionId: "retry-differs",
      },
    ],
    revocations: [
      {
        credentialId: "rev-refresh",
        disposition: "delete",
        effectsAppliedAt: T + 101_000,
        reportedAt: T + 90_000,
        requestId: "rev-1",
        retainedInstructions: [{ grantId: "grant-1", instructionId: "ins-1", recordedAt: T + 100_000 }],
        scopeGrantIds: ["grant-1"],
      },
    ],
  };
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends readonly (infer U)[] ? U[] : T[K] };
type MutableTrace = Mutable<LifecycleWireTrace>;

const edit = (change: (trace: MutableTrace) => void): LifecycleWireTrace => {
  const copy = structuredClone(fixtureTrace()) as MutableTrace;
  change(copy);
  return copy;
};
/** Rewrite one transaction's claims on both sides and keep its digests honest. */
const reclaim = (trace: MutableTrace, id: string, claims: WireClaims, status?: number) => {
  for (const row of [...trace.decisions, ...trace.egress]) {
    if (row.transactionId === id) {
      Object.assign(row, { claims, claimsSha256: claimsDigest(claims) });
      if (status !== undefined && "status" in row) {
        Object.assign(row, { status });
      }
    }
  }
};
/** Change a transaction's claims on both sides, keeping digests honest. */
const tweak = (trace: MutableTrace, id: string, change: (claims: WireClaims) => WireClaims) => {
  for (const row of [...trace.decisions, ...trace.egress]) {
    if (row.transactionId === id) {
      reclaim(trace, id, change(row.claims));
      return;
    }
  }
};
const withForm =
  (over: Partial<NonNullable<WireClaims["form"]>>) =>
  (claims: WireClaims): WireClaims => ({
    ...claims,
    form: { ...(claims.form ?? form()), ...over },
  });
const states = (trace: LifecycleWireTrace, group: WireGroup, expected: WireExpectations = EXPECTED) =>
  Object.fromEntries(evaluateWire(trace, expected, group).findings.map(({ facet, state }) => [facet, state]));
const allIn = (trace: LifecycleWireTrace, group: WireGroup, state: string) =>
  Object.values(states(trace, group)).every((value) => value === state);

const GROUPS: readonly WireGroup[] = [
  "invalid-request",
  "client-request-shape",
  "client-authentication",
  "client-dpop-claims",
  "client-recovery",
  "client-recovery-request",
  "client-assertion-audience",
  "client-assertion-jti",
  "client-revocation-disposition",
  "client-revocation-time",
  "client-report-resend",
  "client-recovery-read",
  "dpop-binding",
  "dpop-checks",
  "assertion",
  "disabled-token",
  "recovery",
  "revocation-retry",
];

it("verifies every facet from complete operator records", () => {
  for (const group of GROUPS) {
    const result = evaluateWire(fixtureTrace(), EXPECTED, group);
    assert.deepEqual(result.problems, [], group);
    const expected = group === "revocation-retry" ? "unobserved" : "verified";
    assert.ok(
      result.findings.length > 0 && allIn(fixtureTrace(), group, expected),
      `${group}: ${JSON.stringify(states(fixtureTrace(), group))}`
    );
  }
});

it("reports malformed operator captures without producing any findings", () => {
  const trace = fixtureTrace();
  const { provenance: _provenance, ...withoutProvenance } = trace;
  const { controls: _controls, ...withoutControls } = trace;
  const cases = [
    [withoutProvenance, "provenance"],
    [withoutControls, "controls"],
    [{ ...trace, egress: null }, "egress"],
    [{ ...trace, decisions: [null] }, "decisions"],
    [{ ...trace, decisions: [{ ...trace.decisions[0], claims: {} }] }, "claims"],
    [{ ...trace, revocations: [{ ...trace.revocations[0], scopeGrantIds: "not-an-array" }] }, "scopeGrantIds"],
  ] as const;
  for (const [capture, member] of cases) {
    const result = evaluateWire(capture, EXPECTED, "dpop-binding");
    assert.ok(
      result.problems.some((problem) => problem.includes(member)),
      member
    );
    assert.deepEqual(result.findings, [], member);
  }
});

it("leaves the trace unverified when proof configuration is invalid", () => {
  for (const proofWindowMs of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    const result = evaluateWire(fixtureTrace(), { ...EXPECTED, proofWindowMs }, "dpop-checks");
    assert.match(result.problems.join(" "), INVALID_PROOF_WINDOW);
    assert.deepEqual(result.findings, []);
  }
  for (const configuration of [{ endpoint: "" }, { issuer: " " }]) {
    const result = evaluateWire(fixtureTrace(), { ...EXPECTED, ...configuration }, "dpop-checks");
    assert.match(result.problems.join(" "), INCOMPLETE_CONFIGURATION);
    assert.deepEqual(result.findings, []);
  }
});

it("does not credit a refusal that has no accepted valid request beside it", () => {
  const trace = edit((t) => {
    t.decisions = t.decisions.filter((row) => !["ok-1", "ok-2", "ok-write"].includes(row.transactionId));
    t.egress = t.egress.filter((row) => !["ok-1", "ok-2", "ok-write"].includes(row.transactionId));
  });
  assert.equal(states(trace, "dpop-binding")["as-refuses:dpop-htm"], "unobserved");
  assert.equal(states(trace, "dpop-binding")["as-accepts-valid:dpop"], "unobserved");
});

it("does not use accepted forms with extra grants as controls for DPoP refusals", () => {
  const trace = edit((t) => {
    for (const id of ["ok-1", "ok-2", "ok-write"]) {
      tweak(t, id, withForm({ grantIdCount: 2 }));
    }
  });
  const verdict = states(trace, "dpop-binding");
  assert.equal(verdict["as-refuses:dpop-htm"], "unobserved");
  assert.equal(verdict["as-accepts-valid:dpop"], "unobserved");
});

it("rejects a matching digest attributed to another client or credential", () => {
  for (const identity of [{ clientId: "other-client" }, { credentialId: "other-credential" }]) {
    const trace = edit((t) => {
      Object.assign(t.egress.find((row) => row.transactionId === "ok-assert") ?? {}, identity);
    });
    const verdict = evaluateWire(trace, EXPECTED, "assertion");
    assert.ok(verdict.problems.length > 0);
    assert.deepEqual(verdict.findings, []);
  }
});

it("reports paired observations outside the configured lifecycle endpoint", () => {
  for (const request of [{ method: "GET" }, { url: "https://as.example/other" }]) {
    const trace = edit((t) => tweak(t, "ok-1", (claims) => ({ ...claims, ...request })));
    const result = evaluateWire(trace, EXPECTED, "dpop-binding");
    assert.match(result.problems.join(" "), OUTSIDE_LIFECYCLE_ENDPOINT);
    assert.deepEqual(result.findings, []);
  }
});

it("fails AS acceptance of assertions without a current expiry at receipt", () => {
  for (const exp of [undefined, T + 1000, Number.POSITIVE_INFINITY]) {
    const trace = edit((t) => {
      tweak(t, "ok-assert", (claims) => ({
        ...claims,
        assertion: { aud: ISSUER, jti: "as-1", ...(exp === undefined ? {} : { exp }) },
      }));
    });
    const verdicts = states(trace, "assertion", { ...EXPECTED, assertionClockSkewMs: 500 });
    assert.equal(verdicts["as-refuses:assertion-exp"], "violated");
    assert.equal(verdicts["as-accepts-valid:assertion"], "unobserved");
    assert.equal(
      states(trace, "client-authentication")["client-assertion-audience-and-jti"],
      exp === T + 1000 ? "verified" : "violated"
    );
  }
});

it("does not credit evidence without a finite AS receipt timestamp", () => {
  for (const receivedAt of [undefined, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
    const trace = edit((t) => {
      const receipt = t.decisions.find((row) => row.transactionId === "ok-assert");
      assert.ok(receipt);
      Object.assign(receipt, { receivedAt });
    });
    const result = evaluateWire(trace, EXPECTED, "assertion");
    assert.match(result.problems.join(" "), MISSING_RECEIPT_TIMESTAMP);
    assert.deepEqual(result.findings, []);
  }
});

it("uses the AS clock allowance for elapsed assertions and reports unknown allowance as inconclusive", () => {
  const trace = edit((t) => {
    tweak(t, "ok-assert", (claims) => ({ ...claims, assertion: { aud: ISSUER, jti: "as-1", exp: T + 1000 } }));
  });
  const positive = "as-accepts-valid:assertion";
  assert.equal(states(trace, "assertion")[positive], "unobserved");
  assert.equal(states(trace, "assertion")["as-refuses:assertion-exp"], undefined);
  assert.equal(states(trace, "assertion", { ...EXPECTED, assertionClockSkewMs: 2000 })[positive], "verified");
});

it("leaves each facet unobserved when its isolated refusal was never recorded", () => {
  for (const [id, group, facet] of [
    ["r-htm", "dpop-binding", "as-refuses:dpop-htm"],
    ["r-htu", "dpop-binding", "as-refuses:dpop-htu"],
    ["r-ath", "dpop-binding", "as-refuses:dpop-ath"],
    ["r-key", "dpop-binding", "as-refuses:dpop-key"],
    ["r-missing", "dpop-binding", "as-refuses:dpop-missing"],
    ["r-jti", "dpop-checks", "as-refuses:dpop-jti"],
    ["r-alg", "dpop-checks", "as-refuses:dpop-alg"],
    ["r-stale", "dpop-checks", "as-refuses:dpop-stale"],
    ["r-replay", "dpop-checks", "as-refuses:dpop-jti-replay"],
    ["r-aud", "assertion", "as-refuses:assertion-aud"],
    ["r-ajti", "assertion", "as-refuses:assertion-jti"],
    ["r-areplay", "assertion", "as-refuses:assertion-jti-replay"],
  ] as const) {
    const trace = edit((t) => {
      t.decisions = t.decisions.filter((row) => row.transactionId !== id);
    });
    assert.equal(states(trace, group)[facet], "unobserved", facet);
  }
});

it("credits no isolated refusal made with a credential the valid control did not use, or one disabled at receipt", () => {
  const onOther = (disabledAt?: number) =>
    edit((t) => {
      t.controls.push({
        id: "pub-other-bound",
        clientId: "pub-client",
        clientType: "public",
        kind: "access",
        grantIds: ["grant-1"],
        issuedAt: T - 1000,
        boundKeyThumbprint: "jkt-bound",
        tokenSha256: sha("sentinel-access-token"),
        ...(disabledAt === undefined ? {} : { disabledAt }),
      });
      for (const row of [...t.decisions, ...t.egress]) {
        if (row.transactionId === "r-htm") {
          Object.assign(row, { credentialId: "pub-other-bound" });
        }
      }
    });
  assert.equal(states(onOther(), "dpop-binding")["as-refuses:dpop-htm"], "unobserved");
  assert.equal(states(onOther(T + 5000), "dpop-binding")["as-refuses:dpop-htm"], "unobserved");
});

it("credits no refusal that carries two departures, or that is only a rate limit or outage", () => {
  const two = edit((t) => reclaim(t, "r-htm", dpopClaims({ htm: "GET", htu: "https://as.example/x", jti: "j-m" })));
  assert.equal(states(two, "dpop-binding")["as-refuses:dpop-htm"], "unobserved");
  for (const status of [429, 503]) {
    const trace = edit((t) => reclaim(t, "r-htm", dpopClaims({ htm: "GET", jti: "j-m" }), status));
    assert.equal(states(trace, "dpop-binding")["as-refuses:dpop-htm"], "unobserved", String(status));
  }
});

it("fails an AS that accepted a proof for the wrong method, endpoint, token or key", () => {
  for (const [id, facet] of [
    ["r-htm", "as-refuses:dpop-htm"],
    ["r-htu", "as-refuses:dpop-htu"],
    ["r-ath", "as-refuses:dpop-ath"],
    ["r-key", "as-refuses:dpop-key"],
    ["r-missing", "as-refuses:dpop-missing"],
  ] as const) {
    const trace = edit((t) => {
      for (const row of t.decisions) {
        if (row.transactionId === id) {
          Object.assign(row, { status: 200, decoded: true });
        }
      }
    });
    assert.equal(states(trace, "dpop-binding")[facet], "violated", facet);
  }
});

it("fails an AS that accepted a reused jti, a stale proof or a wrong assertion audience", () => {
  const accept = (id: string) =>
    edit((t) => {
      for (const row of t.decisions) {
        if (row.transactionId === id) {
          Object.assign(row, { status: 200, decoded: true });
        }
      }
    });
  assert.equal(states(accept("r-replay"), "dpop-checks")["as-refuses:dpop-jti-replay"], "violated");
  assert.equal(states(accept("r-stale"), "dpop-checks")["as-refuses:dpop-stale"], "violated");
  assert.equal(states(accept("r-aud"), "assertion")["as-refuses:assertion-aud"], "violated");
  assert.equal(states(accept("r-areplay"), "assertion")["as-refuses:assertion-jti-replay"], "violated");
});

it("rejects records whose claims were edited, whose sides disagree, or that nothing in the AS can pair", () => {
  const edited = edit((t) => {
    for (const row of t.decisions) {
      if (row.transactionId === "ok-1") {
        Object.assign(row, { claims: dpopClaims({ htm: "GET" }) });
      }
    }
  });
  assert.ok(evaluateWire(edited, EXPECTED, "dpop-binding").problems.length > 0);
  const disagree = edit((t) => {
    for (const row of t.egress) {
      if (row.transactionId === "ok-1") {
        Object.assign(row, {
          claims: dpopClaims({ jti: "other" }),
          claimsSha256: claimsDigest(dpopClaims({ jti: "other" })),
        });
      }
    }
  });
  assert.ok(evaluateWire(disagree, EXPECTED, "dpop-binding").problems.length > 0);
  const orphan = edit((t) => {
    t.decisions = t.decisions.filter((row) => row.transactionId !== "ok-1");
  });
  assert.ok(evaluateWire(orphan, EXPECTED, "dpop-binding").problems.length > 0);
});

it("rejects an ordinary request that only the AS recorded, since its log alone proves nothing", () => {
  const trace = edit((t) => {
    t.egress = t.egress.filter((row) => row.transactionId !== "ok-1");
  });
  assert.match(evaluateWire(trace, EXPECTED, "dpop-binding").problems.join(" "), NO_CLIENT_CAPTURE);
});

it("ignores a record's own passed label, expected outcome and stated reason", () => {
  const trace = edit((t) => {
    for (const row of t.decisions) {
      if (row.transactionId === "r-htm") {
        Object.assign(row, {
          status: 200,
          decoded: true,
          assertedOutcome: "passed",
          reason: "dpop-htm",
          expected: "refused",
        });
      }
    }
  });
  assert.equal(states(trace, "dpop-binding")["as-refuses:dpop-htm"], "violated");
});

it("verifies nothing from synthetic fixture traffic or from records that hold credential material", () => {
  const synthetic = edit((t) => {
    Object.assign(t, { provenance: { captureId: "wire-proof-capture", origin: "synthetic-fixture" } });
  });
  assert.ok(evaluateWire(synthetic, EXPECTED, "dpop-binding").problems.length > 0);
  const jwt = ["eyJhbGciOiJFUzI1NiJ9", "eyJqdGkiOiJ4In0", "c2ln"].join(".");
  const leaked = edit((t) => {
    Object.assign(t.decisions[0] ?? {}, { note: jwt });
  });
  assert.match(evaluateWire(leaked, EXPECTED, "dpop-binding").problems.join(" "), CREDENTIAL_MATERIAL);
  const keyed = edit((t) => {
    Object.assign(t.controls[0] ?? {}, { token: "sentinel" });
  });
  assert.match(evaluateWire(keyed, EXPECTED, "recovery").problems.join(" "), CREDENTIAL_MATERIAL);
});

it("leaves replay unobserved when the reuse falls outside the first proof's window", () => {
  const trace = edit((t) => {
    for (const row of t.decisions) {
      if (row.transactionId === "r-replay") {
        Object.assign(row, { receivedAt: T + 1000 + 2 * WINDOW });
      }
    }
  });
  assert.equal(states(trace, "dpop-checks")["as-refuses:dpop-jti-replay"], "unobserved");
});

it("requires a structured refusal that names the reused proof family", () => {
  const trace = edit((t) => {
    Object.assign(t.decisions.find(({ transactionId }) => transactionId === "r-replay") ?? {}, {
      decoded: true,
      error: "invalid_request",
    });
  });
  assert.equal(states(trace, "dpop-checks")["as-refuses:dpop-jti-replay"], "unobserved");
});

it("uses the accepted proof timestamp to classify a recorded duplicate identifier", () => {
  const trace = edit((t) => {
    const proofTime = T + WINDOW / 2;
    const claims = dpopClaims({ iat: proofTime });
    reclaim(t, "ok-1", claims);
    reclaim(t, "r-replay", claims);
    Object.assign(t.decisions.find(({ transactionId }) => transactionId === "r-replay") ?? {}, {
      receivedAt: proofTime + WINDOW,
    });
  });
  assert.equal(states(trace, "dpop-checks")["as-refuses:dpop-jti-replay"], "verified");
});

it("fails a disabled credential that still authenticated and leaves an unexercised disable unobserved", () => {
  const leaked = edit((t) => {
    for (const row of t.decisions) {
      if (row.transactionId === "disabled-refused") {
        Object.assign(row, { status: 200, decoded: true });
      }
    }
  });
  assert.equal(states(leaked, "disabled-token")["disabled-never-presented-token-is-refused"], "violated");
  const early = edit((t) => {
    const earlier = build(
      [
        {
          id: "early",
          credentialId: "pub-never",
          claims: { method: "POST", operation: "query", url: ENDPOINT },
          status: 200,
          at: T + 1,
        },
      ],
      []
    );
    t.decisions.push(...earlier.decisions);
    t.egress.push(...earlier.egress);
  });
  assert.equal(states(early, "disabled-token")["disabled-never-presented-token-is-refused"], "unobserved");
  const wrongError = edit((t) => {
    for (const row of t.decisions) {
      if (row.transactionId === "disabled-refused") {
        Object.assign(row, { error: "unauthorized_client" });
      }
    }
  });
  assert.equal(states(wrongError, "disabled-token")["disabled-never-presented-token-is-refused"], "unobserved");
});

it("fails recovery that conferred read authority, a refresh token or a data grant, and leaves unused recovery unobserved", () => {
  for (const over of [{ readAuthority: true }, { refreshTokenIssued: true }, { dataGrantIdsCreated: ["new-grant"] }]) {
    const trace = edit((t) => {
      Object.assign(t.approvals[0] ?? {}, over);
    });
    assert.equal(states(trace, "recovery")["recovery-yields-lifecycle-access-only"], "violated", JSON.stringify(over));
  }
  const unused = edit((t) => {
    t.decisions = t.decisions.filter((row) => row.transactionId !== "recovered-ok");
    t.egress = t.egress.filter((row) => row.transactionId !== "recovered-ok");
  });
  assert.equal(states(unused, "recovery")["recovery-yields-lifecycle-access-only"], "unobserved");
  const unrelated = edit((t) => {
    Object.assign(t.approvals[0] ?? {}, { approvedGrantIds: ["someone-elses-grant"] });
  });
  assert.equal(states(unrelated, "recovery")["recovery-yields-lifecycle-access-only"], "unobserved");
});

it("credits the disabled-credential refusal toward recovery only when it is a defect-free invalid_token refusal", () => {
  const defective = edit((t) => {
    tweak(t, "disabled-refused", withForm({ contentType: "text/plain" }));
  });
  const wrongError = edit((t) => {
    for (const row of t.decisions) {
      if (row.transactionId === "disabled-refused") {
        Object.assign(row, { error: "unauthorized_client" });
      }
    }
  });
  for (const group of ["client-recovery", "recovery"] as const) {
    assert.equal(states(defective, group)["recovery-yields-lifecycle-access-only"], "unobserved", group);
    assert.equal(states(wrongError, group)["recovery-yields-lifecycle-access-only"], "unobserved", group);
  }
});

it("matches a recorded recovery refusal regardless of retired credential order", () => {
  for (const refusedFirst of [false, true]) {
    const trace = edit((t) => {
      const refused = t.controls.find(({ id }) => id === "pub-never");
      assert.ok(refused);
      const unused = { ...refused, id: "pub-unused", tokenSha256: sha("sentinel-unused") };
      if (refusedFirst) {
        t.controls.push(unused);
      } else {
        t.controls.unshift(unused);
      }
    });
    assert.equal(states(trace, "recovery")["recovery-yields-lifecycle-access-only"], "verified");
  }
});

it("fails widened recovery scope and requires a defect-free successful use", () => {
  const widened = edit((t) => {
    const [approval] = t.approvals;
    const control = t.controls.find((entry) => entry.id === "pub-recovery");
    assert.ok(approval && control);
    t.approvals.push({ ...approval, approvalId: "later-approval", recoveryCredentialId: "widened-recovery" });
    t.controls.push({
      ...control,
      id: "widened-recovery",
      grantIds: ["grant-1", "unapproved-grant"],
    });
  });
  const defectiveUse = edit((t) => {
    tweak(t, "recovered-ok", withForm({ contentType: "text/plain" }));
  });
  for (const group of ["client-recovery", "recovery"] as const) {
    assert.equal(states(widened, group)["recovery-yields-lifecycle-access-only"], "violated");
    assert.equal(states(defectiveUse, group)["recovery-yields-lifecycle-access-only"], "unobserved");
  }
});

it("fails a retry with a revoked credential that recorded a new scope, disposition or report", () => {
  const retry = "retry-with-revoked-credential-authorizes-nothing-new";
  const accepted = edit((t) => {
    Object.assign(t.retries[1] ?? {}, { status: 200 });
  });
  assert.equal(states(accepted, "revocation-retry")[retry], "violated");
  const recorded = edit((t) => {
    Object.assign(t.retries[1] ?? {}, { status: 400 });
    t.instructions.push({
      credentialId: "rev-refresh",
      disposition: "keep",
      grantId: "grant-1",
      instructionId: "ins-2",
      recordedAt: T + 121_000,
      transactionId: "retry-differs",
    });
  });
  assert.equal(states(recorded, "revocation-retry")[retry], "violated");
  const widened = edit((t) => {
    t.instructions.push({
      credentialId: "rev-refresh",
      disposition: "delete",
      grantId: "grant-9",
      instructionId: "ins-3",
      recordedAt: T + 150_000,
      reportedAt: T + 90_000,
    });
  });
  assert.equal(states(widened, "revocation-retry")[retry], "violated");
  const newReport = edit((t) => {
    Object.assign(t.retries[1] ?? {}, {
      disposition: "delete",
      reportedAt: T + 90_000,
      report: "completed",
      status: 200,
    });
  });
  assert.equal(states(newReport, "revocation-retry")[retry], "violated");
});

it("fails a matching retry that replaces a retained instruction or restarts its clock, and cannot judge one with no retained snapshot", () => {
  const retry = "retry-with-revoked-credential-authorizes-nothing-new";
  const replaced = edit((t) => {
    t.instructions.push({
      credentialId: "rev-refresh",
      disposition: "delete",
      grantId: "grant-1",
      instructionId: "ins-2",
      recordedAt: T + 111_000,
      reportedAt: T + 90_000,
      transactionId: "retry-match",
    });
  });
  assert.equal(states(replaced, "revocation-retry")[retry], "violated");
  const restarted = edit((t) => {
    Object.assign(t.instructions.at(-1) ?? {}, { recordedAt: T + 111_000 });
  });
  assert.equal(states(restarted, "revocation-retry")[retry], "violated");
  const noSnapshot = edit((t) => {
    const [kept] = t.revocations;
    assert.ok(kept);
    const { retainedInstructions: _snapshot, ...bare } = kept;
    t.revocations[0] = bare;
  });
  assert.equal(states(noSnapshot, "revocation-retry")[retry], "unobserved");
  const missingPostState = edit((t) => {
    t.instructions = [];
  });
  assert.equal(states(missingPostState, "revocation-retry")[retry], "unobserved");
});

it("leaves the retry obligation unobserved without its matching control or a differing retry", () => {
  const retry = "retry-with-revoked-credential-authorizes-nothing-new";
  const noControl = edit((t) => {
    t.retries = t.retries.filter((row) => row.transactionId !== "retry-match");
  });
  assert.equal(states(noControl, "revocation-retry")[retry], "unobserved");
  const noDiffering = edit((t) => {
    t.retries = t.retries.filter((row) => row.transactionId !== "retry-differs");
  });
  assert.equal(states(noDiffering, "revocation-retry")[retry], "unobserved");
  const noRevocation = edit((t) => {
    t.revocations = [];
  });
  assert.equal(states(noRevocation, "revocation-retry")[retry], "unobserved");
});

it("treats a retry that repeats one grant and drops another as changed scope", () => {
  const facet = "retry-with-revoked-credential-authorizes-nothing-new";
  const trace = edit((t) => {
    Object.assign(t.revocations[0] ?? {}, {
      scopeGrantIds: ["grant-1", "grant-2"],
      retainedInstructions: [
        { grantId: "grant-1", instructionId: "ins-1", recordedAt: T + 100_000 },
        { grantId: "grant-2", instructionId: "ins-1b", recordedAt: T + 100_000 },
      ],
    });
    t.instructions.push({
      credentialId: "rev-refresh",
      disposition: "delete",
      grantId: "grant-2",
      instructionId: "ins-1b",
      recordedAt: T + 100_000,
      reportedAt: T + 90_000,
    });
    Object.assign(t.retries[0] ?? {}, { grantIds: ["grant-1", "grant-1"] });
  });
  assert.equal(states(trace, "revocation-retry")[facet], "violated");
  Object.assign(trace.retries[0] ?? {}, { grantIds: ["grant-2", "grant-1"] });
  assert.equal(states(trace, "revocation-retry")[facet], "unobserved");
});

it("needs both retry controls on the same retained operation", () => {
  const trace = edit((t) => {
    const [retained] = t.revocations;
    assert.ok(retained);
    const { retainedInstructions: _own, ...unsnapshotted } = retained;
    t.revocations.push({ ...unsnapshotted, credentialId: "other-refresh", requestId: "rev-2" });
    Object.assign(t.retries[1] ?? {}, { credentialId: "other-refresh" });
  });
  assert.equal(states(trace, "revocation-retry")["retry-with-revoked-credential-authorizes-nothing-new"], "unobserved");
});

it("rejects repeated independent trace keys in either input order", () => {
  for (const reverse of [false, true]) {
    const trace = edit((t) => {
      const [control] = t.controls;
      const [sent] = t.egress;
      assert.ok(control);
      assert.ok(sent);
      t.controls.push({ ...control, clientId: "other-client" });
      t.egress.push({ ...sent, claimsSha256: "0".repeat(64) });
      if (reverse) {
        t.controls.reverse();
        t.egress.reverse();
      }
    });
    const evaluation = evaluateWire(trace, EXPECTED, "dpop-binding");
    assert.equal(evaluation.findings.length, 0);
    assert.match(evaluation.problems.join(" "), DUPLICATE_CONTROL);
    assert.match(evaluation.problems.join(" "), DUPLICATE_CLIENT_REQUEST);
  }
});

it("verifies each isolated invalid_request rejection and credits none that has another departure or code", () => {
  for (const [id, facet] of [
    ["f-malformed", "as-rejects-with-invalid-request:form-malformed"],
    ["f-missing", "as-rejects-with-invalid-request:form-missing-parameter"],
    ["f-unknown", "as-rejects-with-invalid-request:form-unknown-value"],
    ["f-both", "as-rejects-with-invalid-request:form-both-report-and-disposition"],
  ] as const) {
    const gone = edit((t) => {
      t.decisions = t.decisions.filter((row) => row.transactionId !== id);
    });
    assert.equal(states(gone, "invalid-request")[facet], "unobserved", facet);
    const accepted = edit((t) => {
      Object.assign(t.decisions.find((row) => row.transactionId === id) ?? {}, { status: 200, error: undefined });
    });
    assert.equal(states(accepted, "invalid-request")[facet], "violated", facet);
    for (const wrong of [
      { status: 401, error: "invalid_token" },
      { status: 400, error: "invalid_grant" },
    ]) {
      const trace = edit((t) => {
        Object.assign(t.decisions.find((row) => row.transactionId === id) ?? {}, wrong);
      });
      assert.equal(states(trace, "invalid-request")[facet], "violated", `${facet} ${JSON.stringify(wrong)}`);
    }
    const rateLimited = edit((t) => {
      Object.assign(t.decisions.find((row) => row.transactionId === id) ?? {}, { status: 429 });
    });
    assert.equal(states(rateLimited, "invalid-request")[facet], "unobserved", facet);
  }
  const two = edit((t) => tweak(t, "f-both", withForm({ grantIdCount: 0 })));
  assert.equal(
    states(two, "invalid-request")["as-rejects-with-invalid-request:form-both-report-and-disposition"],
    "unobserved"
  );
});

it("does not treat a malformed request refused after its credential was disabled as a Core 7.21 violation", () => {
  const disabledBeforeReceipt = edit((t) => {
    const credential = t.controls.find(({ id }) => id === "pub-access");
    assert.ok(credential);
    Object.assign(credential, { disabledAt: T + 5000 });
    Object.assign(t.decisions.find(({ transactionId }) => transactionId === "f-malformed") ?? {}, {
      status: 401,
      error: "invalid_token",
    });
  });
  assert.equal(
    states(disabledBeforeReceipt, "invalid-request")["as-rejects-with-invalid-request:form-malformed"],
    "unobserved"
  );
});

it("fails the client whose own capture breaks a request-shape rule, and ignores foreign audit records", () => {
  const publicTwice = edit((t) => tweak(t, "ok-1", withForm({ grantIdCount: 2 })));
  assert.equal(states(publicTwice, "client-request-shape")["client-public-names-the-grant-once"], "violated");
  const wideWrite = edit((t) => tweak(t, "ok-write", withForm({ grantIdCount: 2 })));
  assert.equal(states(wideWrite, "client-request-shape")["client-write-names-exactly-one-grant"], "violated");
  const noWrite = edit((t) => {
    // The reports of the resend case are writes too.
    const gone = new Set(["ok-write", "report-expired", "report-resent"]);
    t.decisions = t.decisions.filter((row) => !gone.has(row.transactionId));
    t.egress = t.egress.filter((row) => !gone.has(row.transactionId));
  });
  assert.equal(states(noWrite, "client-request-shape")["client-write-names-exactly-one-grant"], "unobserved");
  // A multi-grant write seen only in the AS refusal audit is not the client's capture.
  const foreign = edit((t) => {
    const refusalRow = t.decisions.find((row) => row.transactionId === "f-both");
    if (refusalRow) {
      reclaim(t, "f-both", withForm({ grantIdCount: 3 })(refusalRow.claims));
    }
  });
  assert.equal(states(foreign, "client-request-shape")["client-write-names-exactly-one-grant"], "verified");
});

it("fails the client that authenticates differently from its registration or sends a bad assertion", () => {
  const mismatch = edit((t) => tweak(t, "ok-assert", withForm({ authMethod: "client_secret_basic" })));
  assert.equal(
    states(mismatch, "client-authentication")["client-confidential-authenticates-as-at-token-endpoint"],
    "violated"
  );
  const unregistered = edit((t) => {
    Object.assign(t.controls.find((row) => row.id === "conf-assertion") ?? {}, { registeredAuthMethod: undefined });
  });
  assert.equal(
    states(unregistered, "client-authentication")["client-confidential-authenticates-as-at-token-endpoint"],
    "unobserved"
  );
  for (const assertion of [
    { aud: "https://evil.example", jti: "as-1" },
    { aud: ISSUER, jti: "" },
  ]) {
    const bad = edit((t) => tweak(t, "ok-assert", (claims) => ({ ...claims, assertion })));
    assert.equal(
      states(bad, "client-authentication")["client-assertion-audience-and-jti"],
      "violated",
      JSON.stringify(assertion)
    );
  }
});

it("fails the client whose own proof names the wrong method, endpoint or token, but not a foreign audit record", () => {
  for (const [over, facet] of [
    [{ htm: "GET" }, "client-dpop-proof-method-and-endpoint"],
    [{ htu: "https://as.example/other" }, "client-dpop-proof-method-and-endpoint"],
    [{ ath: "bm90LXRoZS1kaWdlc3Q" }, "client-dpop-proof-binds-access-token"],
    [{ jwkThumbprint: "jkt-another-key" }, "client-dpop-proof-is-valid-for-the-bound-key"],
    [{ jti: "" }, "client-dpop-proof-is-valid-for-the-bound-key"],
    [{ alg: "none" }, "client-dpop-proof-is-valid-for-the-bound-key"],
    [{ iat: T - 3_600_000 }, "client-dpop-proof-is-valid-for-the-bound-key"],
  ] as const) {
    const trace = edit((t) => tweak(t, "ok-1", (claims) => ({ ...claims, dpop: proof({ ...over }) })));
    assert.equal(states(trace, "client-dpop-claims")[facet], "violated", facet);
  }
  // r-htm, r-htu and r-ath are bad proofs known only from the AS refusal audit.
  assert.ok(allIn(fixtureTrace(), "client-dpop-claims", "verified"));
  const noClient = edit((t) => {
    t.egress = t.egress.filter((row) => !["ok-1", "ok-2", "ok-write"].includes(row.transactionId));
    t.decisions = t.decisions.filter((row) => !["ok-1", "ok-2", "ok-write"].includes(row.transactionId));
  });
  assert.equal(states(noClient, "client-dpop-claims")["client-dpop-proof-method-and-endpoint"], "unobserved");
});

it("fails the client whose recovery request carries another detail or read or processing authority", () => {
  const facet = "client-recovery-request-carries-only-the-recovery-detail";
  for (const over of [
    { detailTypes: ["https://pdpp.dev/grant-lifecycle", "https://pdpp.dev/data-access"] },
    { detailTypes: ["https://pdpp.dev/data-access"] },
    { detailTypes: [] },
    { requestsReadOrProcessing: true },
  ]) {
    const trace = edit((t) => Object.assign(t.recoveryRequests?.[0] ?? {}, over));
    assert.equal(states(trace, "client-recovery-request")[facet], "violated", JSON.stringify(over));
  }
  const none = edit((t) => Object.assign(t, { recoveryRequests: undefined }));
  assert.equal(states(none, "client-recovery-request")[facet], "unobserved");
});

it("fails a client whose assertion repeats the jti of another assertion it sent", () => {
  const repeated = edit((t) => {
    const decisionRow = t.decisions.find((row) => row.transactionId === "ok-assert");
    const egressRow = t.egress.find((row) => row.transactionId === "ok-assert");
    assert.ok(decisionRow && egressRow);
    t.decisions.push({ ...structuredClone(decisionRow), transactionId: "ok-assert-again", receivedAt: T + 2500 });
    t.egress.push({ ...structuredClone(egressRow), transactionId: "ok-assert-again", sentAt: T + 2500 });
  });
  assert.equal(states(repeated, "client-assertion-jti")["client-assertion-jti"], "violated");
  assert.equal(states(repeated, "client-assertion-audience")["client-assertion-audience"], "verified");
});

it("judges the owner's choice and its time on the client's revocation request, one duty at a time", () => {
  const choice = "client-revocation-conveys-the-owner-choice";
  const time = "client-revocation-reports-the-time-of-the-choice";
  const revoked = (over: { [K in keyof ClientRevocationRequest]?: ClientRevocationRequest[K] | undefined }) =>
    edit((t) => Object.assign(t.clientRevocations?.[0] ?? {}, over));
  const none = edit((t) => Object.assign(t, { clientRevocations: undefined }));
  assert.equal(states(none, "client-revocation-disposition")[choice], "unobserved");
  assert.equal(states(none, "client-revocation-time")[time], "unobserved");
  // A request that carries no disposition conveys no choice, whatever time it reports.
  const silent = revoked({ pdppDisposition: undefined });
  assert.equal(states(silent, "client-revocation-disposition")[choice], "violated");
  assert.equal(states(silent, "client-revocation-time")[time], "violated");
  // The opposite disposition fails both duties for a delete choice.
  const opposite = revoked({ pdppDisposition: "keep" });
  assert.equal(states(opposite, "client-revocation-disposition")[choice], "violated");
  // A wrong time fails only the time duty; the choice was conveyed.
  const wrongTime = revoked({ reportedAt: T + 1 });
  assert.equal(states(wrongTime, "client-revocation-disposition")[choice], "verified");
  assert.equal(states(wrongTime, "client-revocation-time")[time], "violated");
  // A keep choice states no time duty (the Core condition is a delete choice); its disposition is still judged.
  const keep = revoked({ ownerChoice: "keep", pdppDisposition: "keep", reportedAt: undefined });
  assert.equal(states(keep, "client-revocation-disposition")[choice], "verified");
  assert.equal(states(keep, "client-revocation-time")[time], "unobserved");
  // A choice the operator did not record is not a duty the client can be failed on.
  const unrecorded = revoked({ ownerChoice: undefined, ownerChoiceAt: undefined, pdppDisposition: undefined });
  assert.equal(states(unrecorded, "client-revocation-disposition")[choice], "unobserved");
});

it("judges the resend of a report refused for an expired credential only once a later credential exists", () => {
  const facet = "client-resends-a-report-refused-for-an-expired-credential";
  assert.equal(states(fixtureTrace(), "client-report-resend")[facet], "verified");
  const dropResend = (t: MutableTrace) => {
    t.decisions = t.decisions.filter((row) => row.transactionId !== "report-resent");
    t.egress = t.egress.filter((row) => row.transactionId !== "report-resent");
  };
  assert.equal(states(edit(dropResend), "client-report-resend")[facet], "violated");
  // Without a later credential the client cannot yet send it again: nothing is judged.
  const noLaterCredential = edit((t) => {
    dropResend(t);
    t.controls = t.controls.filter((control) => control.id !== "pub-renewed");
    // The refusal comes after the last credential the client was issued.
    Object.assign(t.controls.find((control) => control.id === "pub-expiring") ?? {}, { expiredAt: T + 94_000 });
    for (const row of [...t.decisions, ...t.egress]) {
      if (row.transactionId === "report-expired") {
        Object.assign(row, "receivedAt" in row ? { receivedAt: T + 95_000 } : { sentAt: T + 95_000 });
      }
    }
  });
  assert.equal(states(noLaterCredential, "client-report-resend")[facet], "unobserved");
  // A different report is not the refused one.
  const otherReport = edit((t) =>
    tweak(t, "report-resent", (claims) => ({ ...claims, form: { ...(claims.form ?? form()), report: "received" } }))
  );
  assert.equal(states(otherReport, "client-report-resend")[facet], "violated");
  // A refusal for a credential that had not expired says nothing about expiry.
  const notExpired = edit((t) =>
    Object.assign(t.controls.find((control) => control.id === "pub-expiring") ?? {}, { expiredAt: undefined })
  );
  assert.equal(states(notExpired, "client-report-resend")[facet], "unobserved");
});

it("judges the assertion audience and jti, and the read or processing ask, apart from the other duties they share a case with", () => {
  const audience = "client-assertion-audience";
  const wrongMethod = edit((t) => tweak(t, "ok-assert", withForm({ authMethod: "client_secret_basic" })));
  assert.equal(states(wrongMethod, "client-assertion-audience")[audience], "verified");
  const wrongAudience = edit((t) =>
    tweak(t, "ok-assert", (claims) => ({ ...claims, assertion: { aud: "https://evil.example", jti: "as-1" } }))
  );
  assert.equal(states(wrongAudience, "client-assertion-audience")[audience], "violated");
  // A wrong audience is not a jti failure, and an empty jti is not an audience failure.
  assert.equal(states(wrongAudience, "client-assertion-jti")["client-assertion-jti"], "verified");
  const noJti = edit((t) =>
    tweak(t, "ok-assert", (claims) => ({ ...claims, assertion: { aud: ISSUER, jti: "", exp: T + 600_000 } }))
  );
  assert.equal(states(noJti, "client-assertion-jti")["client-assertion-jti"], "violated");
  assert.equal(states(noJti, "client-assertion-audience")[audience], "verified");
  const noExpiry = edit((t) =>
    tweak(t, "ok-assert", (claims) => ({ ...claims, assertion: { aud: ISSUER, jti: "as-9" } }))
  );
  assert.equal(states(noExpiry, "client-assertion-audience")[audience], "verified");
  assert.equal(states(noExpiry, "client-assertion-jti")["client-assertion-jti"], "verified");

  const askingForData = edit((t) =>
    Object.assign(t.recoveryRequests?.[0] ?? {}, {
      requestsReadOrProcessing: true,
      detailTypes: ["https://pdpp.dev/grant-lifecycle"],
    })
  );
  const readFacet = "client-recovery-request-asks-no-read-or-processing";
  assert.equal(states(askingForData, "client-recovery-read")[readFacet], "violated");
  const extraDetail = edit((t) =>
    Object.assign(t.recoveryRequests?.[0] ?? {}, {
      detailTypes: ["https://pdpp.dev/grant-lifecycle", "https://pdpp.dev/data-access"],
    })
  );
  assert.equal(states(extraDetail, "client-recovery-read")[readFacet], "verified");
  assert.equal(
    states(extraDetail, "client-recovery-request")["client-recovery-request-carries-only-the-recovery-detail"],
    "violated"
  );
  const none = edit((t) => Object.assign(t, { recoveryRequests: undefined }));
  assert.equal(states(none, "client-recovery-read")[readFacet], "unobserved");
});

it("observes the stand-in's original recovery construction independently of peer refusal", async (t) => {
  const testCase = LIFECYCLE_WIRE_OBSERVATION_CASES.find(({ caseId }) =>
    caseId.endsWith("recovery-request-carries-only-the-recovery-detail")
  );
  assert.ok(testCase);
  for (const fault of [undefined, "recovery-adds-detail", "recovery-asks-for-processing"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: every recovery starts with a newly issued grant in a separate peer.
    const client = await createPdppClientUnderTest(fault ? [fault] : []);
    t.after(() => client.fixture.close());
    const verdict = await runCase(testCase, { ...makeContext(new SelfTestAdapter(), []), client });
    assert.equal(legacyOutcomeName(verdict.outcome), fault ? "fail" : "pass", legacyDetail(verdict));
  }
});

const D2D_SUFFIX = "D2d-observed-malformed-requests-are-rejected-with-invalid-request";
const ACTIVE_SUFFIXES = [D2D_SUFFIX, "D2c-observed-disabled-never-presented-token-is-refused"];
const D2D_CASE = (): ConformanceCase => {
  const found = LIFECYCLE_WIRE_OBSERVATION_CASES.find(({ caseId }) => caseId.endsWith(D2D_SUFFIX));
  assert.ok(found);
  return found;
};

/** A deployment whose fixture keeps no passive record reader, so only the active probe can decide D2d. */
const readerlessTarget = (metadataUrl: string): TargetAdapter => {
  const base = targetFor(undefined, metadataUrl, metadataUrl);
  const deployment = base.lifecycleDeployment;
  assert.ok(deployment);
  return {
    ...base,
    lifecycleDeployment: {
      ...deployment,
      open: async (time: number) => {
        const fixture = await deployment.open(time);
        if (!fixture) {
          return null;
        }
        const { wireTrace: _omitted, ...rest } = fixture;
        return rest;
      },
    },
  };
};

/** A metadata server whose lifecycle endpoint answers each POST with `answer`, as the product would. */
async function withAnswerer<T>(
  answer: (body: string, contentType: string | undefined) => { status: number; body: unknown },
  run: (metadataUrl: string) => Promise<T>
): Promise<T> {
  const origin = () => `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const server = createServer((req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ issuer: origin(), pdpp_grant_lifecycle_endpoint: `${origin()}/lifecycle` }));
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const reply = answer(Buffer.concat(chunks).toString("utf8"), req.headers["content-type"]);
      res.writeHead(reply.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reply.body));
    });
  });
  await listenLoopback(server);
  try {
    return await run(`${origin()}/.well-known/oauth-authorization-server`);
  } finally {
    await closeLoopback(server);
  }
}

/** Issues grants whose tokens the test can disable before first use, as the deployment's own control does. */
const issuing = (target: TargetAdapter, disabled: Set<string>): TargetAdapter => {
  const deployment = target.lifecycleDeployment;
  assert.ok(deployment);
  let count = 0;
  return {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open: async (time: number) => {
        const fixture = await deployment.open(time);
        if (!fixture) {
          return null;
        }
        return {
          ...fixture,
          issue: () => {
            count += 1;
            return Promise.resolve({
              grantId: `grant-${count}`,
              accessToken: `token-${count}`,
            } as unknown as LifecycleGrantFixture);
          },
          disableToken: (token: string) => {
            disabled.add(token);
            return Promise.resolve();
          },
        };
      },
    },
  };
};

const D2C_CASE = (): ConformanceCase => {
  const found = LIFECYCLE_WIRE_OBSERVATION_CASES.find(({ caseId }) =>
    caseId.endsWith("D2c-observed-disabled-never-presented-token-is-refused")
  );
  assert.ok(found);
  return found;
};

/** A server that refuses disabled tokens with `refusal` and answers any other token 200. */
const tokenAnswerer = (disabled: Set<string>, refused: { status: number; body: unknown }) => (body: string) => {
  const token = new URLSearchParams(body).get("token") ?? "";
  return disabled.has(token) ? refused : { status: 200, body: { grants: [] } };
};

it("passes D2c when the AS refuses a disabled token as invalid_token and answers the enabled control", async () => {
  const disabled = new Set<string>();
  const verdict = await withAnswerer(
    tokenAnswerer(disabled, { status: 401, body: { error: "invalid_token" } }),
    (metadataUrl) => runCase(D2C_CASE(), makeContext(issuing(readerlessTarget(metadataUrl), disabled), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "pass", legacyDetail(verdict));
  // Discovery, the enabled control and the disabled query.
  assert.equal(verdict.evidence?.length, 3);
});

it("fails D2c when the AS still answers a token disabled before first use", async () => {
  const disabled = new Set<string>();
  const verdict = await withAnswerer(tokenAnswerer(disabled, { status: 200, body: { grants: [] } }), (metadataUrl) =>
    runCase(D2C_CASE(), makeContext(issuing(readerlessTarget(metadataUrl), disabled), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
  assert.ok(legacyDetail(verdict).includes("invalid_token"));
});

it("fails D2c when the enabled control is refused, so the refusal below proves nothing", async () => {
  const disabled = new Set<string>();
  const verdict = await withAnswerer(
    () => ({ status: 401, body: { error: "invalid_token" } }),
    (metadataUrl) => runCase(D2C_CASE(), makeContext(issuing(readerlessTarget(metadataUrl), disabled), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
  assert.ok(legacyDetail(verdict).includes("control"));
});

it("passes D2d when each malformed lifecycle request is refused with 400 invalid_request, citing every exchange", async () => {
  const verdict = await withAnswerer(
    () => ({ status: 400, body: { error: "invalid_request" } }),
    (metadataUrl) => runCase(D2D_CASE(), makeContext(readerlessTarget(metadataUrl), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "pass", legacyDetail(verdict));
  // Six probes plus the RFC 8414 discovery exchange that located the endpoint.
  assert.equal(verdict.evidence?.length, 7);
});

it("passes D2d on the bundled self-test deployment, which refuses each malformed request before any token is read", async (t) => {
  const client = await createPdppClientUnderTest([]);
  t.after(() => client.fixture.close());
  const verdict = await runCase(D2D_CASE(), {
    ...makeContext(new SelfTestAdapter(undefined, undefined, { families: true }), []),
    client,
  });
  assert.equal(legacyOutcomeName(verdict.outcome), "pass", legacyDetail(verdict));
});

it("fails D2d at the first malformed request the AS accepts, citing that exchange", async () => {
  const verdict = await withAnswerer(
    () => ({ status: 200, body: { grants: [] } }),
    (metadataUrl) => runCase(D2D_CASE(), makeContext(readerlessTarget(metadataUrl), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
  assert.ok(legacyDetail(verdict).includes("missing grant_id"));
  // Discovery plus the first probe, the one the AS accepted.
  assert.equal(verdict.evidence?.length, 2);
});

it("leaves D2d not verified when the AS gives no decision (HTTP 503)", async () => {
  const verdict = await withAnswerer(
    () => ({ status: 503, body: { error: "temporarily_unavailable" } }),
    (metadataUrl) => runCase(D2D_CASE(), makeContext(readerlessTarget(metadataUrl), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", legacyDetail(verdict));
});

// Case level: the real cases against a minimal metadata server. The default document is a product that binds
// tokens to a key (DPoP) and accepts private_key_jwt client authentication, so every case runs on its records.
const CAPABLE_METADATA = {
  dpop_signing_alg_values_supported: ["ES256"],
  token_endpoint_auth_methods_supported: ["private_key_jwt"],
};

async function withMetadataFor<T>(
  document: (origin: string) => Record<string, unknown>,
  run: (metadataUrl: string, origin: string) => Promise<T>,
  status = 200,
  contentType = "application/json"
): Promise<T> {
  let origin = "";
  const server = createServer((_req, res) => {
    res.writeHead(status, { "Content-Type": contentType });
    res.end(JSON.stringify(document(origin)));
  });
  await listenLoopback(server);
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    return await run(`${origin}/.well-known/oauth-authorization-server`, origin);
  } finally {
    await closeLoopback(server);
  }
}

it("blocks lifecycle scenarios on issuer-bound missing discovery but does not assert that breach for an unbound issuer", async () => {
  const dependent = lifecycleCase(
    "AS-32",
    "missing-lifecycle-discovery",
    "A lifecycle operation must not run without its discovered endpoint.",
    "protocol-visible",
    async () => assert.fail("A missing endpoint must not run the lifecycle operation")
  );
  const run = (url: string) => runCase(dependent, makeContext(readerlessTarget(url), []));
  const blocked = await withMetadataFor((origin) => ({ issuer: origin }), run);
  assert.equal(blocked.outcome, "not-run");
  if (blocked.outcome !== "not-run") assert.fail("Expected a typed blocker");
  assert.equal(blocked.reason?.code, "blocked-by:7-1692-0");
  const unbound = await withMetadataFor(() => ({ issuer: ISSUER }), run);
  assert.equal(unbound.outcome, "inconclusive");
  for (const suffix of ["?", "?not-an-issuer=1", "#", " ", "\\"]) {
    const malformed = await withMetadataFor((origin) => ({ issuer: origin + suffix }), run);
    assert.equal(malformed.outcome, "inconclusive", suffix);
  }
  const transient = await withMetadataFor((origin) => ({ issuer: origin }), run, 503);
  assert.equal(transient.outcome, "inconclusive");
});

it("decides mandatory lifecycle discovery at the RFC 8414 path even when client registration fails", async () => {
  const seen: string[] = [];
  let origin = "";
  const path = "/.well-known/oauth-authorization-server/tenant";
  const server = createServer((req, res) => {
    seen.push(req.method + " " + req.url);
    if (req.url === path) {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        issuer: origin + "/tenant",
        authorization_endpoint: origin + "/authorize",
        token_endpoint: origin + "/token",
      }));
    } else {
      res.writeHead(req.url === "/tenant/register" ? 503 : 404).end();
    }
  });
  await listenLoopback(server);
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const mode = process.env.PDPP_CONFORMANCE_SUITE_AUTHORIZATION;
  process.env.PDPP_CONFORMANCE_SUITE_AUTHORIZATION = "suite";
  const target = new HttpTargetAdapter({
    baseUrl: origin,
    roles: ["authorization-server"],
    streams: [],
    targetId: "discovery",
    targetVersion: "1",
    capabilities: {
      incrementalSync: false, ownerTokens: false, selfExport: false, separatedDeployment: false,
      singleUseGrants: false, views: false,
    },
    kit: {
      bases: { as: origin + "/tenant" },
      multiInstance: false,
      secrets: {},
      parameters: {
        pages: [],
        clients: [{ name: "client", registration: "route" }],
        routes: { clientRegister: { as: "none", method: "POST", url: "{as}/register" } },
      },
    },
  });
  try {
    await target.setup();
    assert.equal(target.families?.authorization, undefined);
    assert.ok(seen.includes("POST /tenant/register"), JSON.stringify(seen));
    const primary = registeredFamilyCaseList().find(({ caseId }) => caseId === "7-1692-0/authorization-family-lifecycle-discovery");
    assert.ok(primary);
    const results = await runFamilyAssertions(primary, target);
    assert.equal(results[0]?.outcome, "fail", JSON.stringify(results));
    assert.ok(seen.includes("GET " + path));
    assert.ok(!seen.includes("GET /tenant/.well-known/oauth-authorization-server"));
  } finally {
    if (mode === undefined) delete process.env.PDPP_CONFORMANCE_SUITE_AUTHORIZATION;
    else process.env.PDPP_CONFORMANCE_SUITE_AUTHORIZATION = mode;
    await target.teardown();
    await closeLoopback(server);
  }
});

it("decides discovery only from the exact issuer and JSON media type", async () => {
  const primary = registeredFamilyCaseList().find(({ caseId }) => caseId === "7-1692-0/authorization-family-lifecycle-discovery");
  assert.ok(primary);
  for (const [suffix, contentType, expected] of [
    ["", "application/json; charset=utf-8", "fail"],
    ["/", "application/json", "not-run"],
    ["", "text/plain", "not-run"],
  ] as const) {
    await withMetadataFor((origin) => ({ issuer: origin + suffix }), async (metadataUrl, origin) => {
      const family = {
        kind: "authorizationDiscovery" as const,
        limits: [],
        metadataUrl,
        metadataIssuer: origin,
        request: (outbound: Request) => fetch(outbound, { redirect: "manual" }),
      };
      const verdicts = await runFamilyAssertions(primary, { families: { authorizationDiscovery: family } });
      assert.equal(verdicts[0]?.outcome, expected, JSON.stringify(verdicts));
      let attempts = 0;
      const dependent = lifecycleCase(
        "AS-32", "issuer-metadata-binding", "Lifecycle uses only bound metadata.", "protocol-visible",
        async () => { attempts++; return { outcome: "pass" }; }
      );
      const result = await runCase(dependent, makeContext(readerlessTarget(metadataUrl), []));
      if (expected === "fail") {
        assert.equal(result.outcome, "not-run");
        assert.equal(result.reason?.code, "blocked-by:7-1692-0");
      } else {
        assert.equal(result.outcome, "inconclusive");
      }
      assert.equal(attempts, 0);
    }, 200, contentType);
  }
});

const withMetadata = <T>(run: (metadataUrl: string, origin: string) => Promise<T>) =>
  withMetadataFor(
    (origin) => ({ issuer: origin, pdpp_grant_lifecycle_endpoint: `${origin}/lifecycle`, ...CAPABLE_METADATA }),
    run
  );

const retarget = (trace: LifecycleWireTrace, origin: string): MutableTrace =>
  JSON.parse(JSON.stringify(trace).replaceAll(ENDPOINT, `${origin}/lifecycle`).replaceAll(ISSUER, origin)) as MutableTrace;
/** Re-digest after the endpoint changed, as the operator's capture would have recorded it. */
const redigest = (trace: LifecycleWireTrace): LifecycleWireTrace => {
  for (const row of [...trace.decisions, ...trace.egress]) {
    Object.assign(row, { claimsSha256: claimsDigest(row.claims) });
  }
  return trace;
};

const targetFor = (
  wire: ((origin: string) => LifecycleWireTrace | null) | undefined,
  metadataUrl: string,
  origin: string
): TargetAdapter => {
  const base = createLifecycleDeployment();
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "wire-observation-proof",
    targetVersion: "1",
    roles: ["authorization-server"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: true,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: true,
      views: false,
    },
    lifecycleWireTrace: () => Promise.resolve(wire?.(origin) ?? null),
    lifecycleDeployment: {
      ...base,
      open: async (time) => {
        const fixture = await base.open(time);
        if (!fixture) {
          return null;
        }
        return {
          ...fixture,
          metadataUrl,
          metadataIssuer: new URL(metadataUrl).origin,
          wireTrace: () => Promise.resolve(wire?.(origin) ?? null),
        };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
};

const outcomes = (wire: ((origin: string) => LifecycleWireTrace | null) | undefined) =>
  withMetadata(async (metadataUrl, origin) => {
    const results: Record<string, { outcome: string; detail: string }> = {};
    for (const scenario of LIFECYCLE_WIRE_OBSERVATION_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes its own fixture.
      const result = await runCase(scenario, makeContext(targetFor(wire, metadataUrl, origin), []));
      results[scenario.caseId] = { outcome: legacyOutcomeName(result.outcome), detail: legacyDetail(result) };
    }
    return results;
  });

it("passes every case on complete operator records and records the exact conditions it relied on", async () => {
  const results = await outcomes((origin) => redigest(retarget(fixtureTrace(), origin)));
  for (const [caseId, { outcome, detail }] of Object.entries(results)) {
    const expected = caseId.includes("retry-with-revoked-credential-authorizes-nothing-new") ? "not-verified" : "pass";
    assert.equal(outcome, expected, `${caseId}: ${detail}`);
  }
});

it("reports a truncated export as unusable in every lifecycle wire case", async () => {
  const results = await outcomes((origin) => {
    const { provenance: _provenance, ...truncated } = redigest(retarget(fixtureTrace(), origin));
    return truncated as LifecycleWireTrace;
  });
  for (const [caseId, { outcome, detail }] of Object.entries(results)) {
    assert.equal(outcome, "not-verified", `${caseId}: ${detail}`);
    assert.ok(detail.includes("Unusable observation") && detail.includes("provenance"), caseId);
  }
});

it("never passes a deployment on synthetic fixture records, absent records or a missing reader", async () => {
  const synthetic = await outcomes((origin) => {
    const trace = redigest(retarget(fixtureTrace(), origin));
    return { ...trace, provenance: { captureId: "wire-proof-capture", origin: "synthetic-fixture" } };
  });
  const absent = await outcomes(() => null);
  const noReader = await withMetadata(async (metadataUrl, origin) => {
    const base = targetFor(undefined, metadataUrl, origin);
    const deployment = base.lifecycleDeployment;
    assert.ok(deployment);
    const target = {
      ...base,
      lifecycleDeployment: {
        ...deployment,
        open: async (time: number) => {
          const fixture = await deployment.open(time);
          if (!fixture) {
            return null;
          }
          const { wireTrace: _omitted, ...rest } = fixture;
          return rest;
        },
      },
    };
    const results: { caseId: string; kind: string | undefined; outcome: string; detail: string }[] = [];
    for (const scenario of LIFECYCLE_WIRE_OBSERVATION_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes its own fixture.
      const result = await runCase(scenario, makeContext(target, []));
      results.push({
        caseId: result.caseId,
        kind: result.observation?.kind,
        outcome: legacyOutcomeName(result.outcome),
        detail: result.detail ?? "",
      });
    }
    return results;
  });
  for (const results of [synthetic, absent]) {
    for (const [caseId, { outcome, detail }] of Object.entries(results)) {
      assert.equal(outcome, "not-verified", `${caseId}: ${detail}`);
    }
  }
  // Without a record reader, the refusal checks send their own requests (ac0d36d9e4). This stand-in
  // answers HTTP 200 to every request, so those checks must fail it; the record-based checks stay not verified.
  for (const { caseId, kind, outcome, detail } of noReader) {
    assert.notEqual(outcome, "pass", `${caseId}: ${detail}`);
    assert.equal(outcome, kind === "protocol-visible" ? "fail" : "not-verified", `${caseId}: ${detail}`);
  }
  assert.ok(noReader.some(({ kind }) => kind === "protocol-visible"));
});

it("fails each case when the operator's own records show the departure the case guards", async () => {
  const guards: readonly [string, (trace: MutableTrace) => void][] = [
    [
      "AS-39/D2b-observed-dpop-proof-binding-refusals",
      (t) => Object.assign(t.decisions.find((row) => row.transactionId === "r-htm") ?? {}, { status: 200 }),
    ],
    [
      "AS-39/D2b-observed-dpop-proof-checks-and-jti-replay",
      (t) => Object.assign(t.decisions.find((row) => row.transactionId === "r-replay") ?? {}, { status: 200 }),
    ],
    [
      "AS-39/D2b-observed-assertion-audience-jti-and-replay",
      (t) => Object.assign(t.decisions.find((row) => row.transactionId === "r-aud") ?? {}, { status: 200 }),
    ],
    [
      "AS-39/D2c-observed-disabled-never-presented-token-is-refused",
      (t) => Object.assign(t.decisions.find((row) => row.transactionId === "disabled-refused") ?? {}, { status: 200 }),
    ],
    [
      "AS-47/D3b-observed-recovery-grants-lifecycle-access-only",
      (t) => Object.assign(t.approvals[0] ?? {}, { readAuthority: true }),
    ],
    [
      "AS-44/P4b-observed-retry-with-revoked-credential-authorizes-nothing-new",
      (t) => Object.assign(t.retries[1] ?? {}, { status: 200 }),
    ],
  ];
  const clientGuards: readonly [string, (trace: MutableTrace) => void][] = [
    [
      "AS-39/D2d-observed-malformed-requests-are-rejected-with-invalid-request",
      (t) => Object.assign(t.decisions.find((row) => row.transactionId === "f-both") ?? {}, { status: 200 }),
    ],
    [
      "CL-21/observed-client-names-grants-as-lifecycle-requires",
      (t) => tweak(t, "ok-write", withForm({ grantIdCount: 2 })),
    ],
    [
      "CL-21/observed-client-authentication-and-assertions",
      (t) => tweak(t, "ok-assert", withForm({ authMethod: "client_secret_basic" })),
    ],
    [
      "CL-21/observed-client-dpop-proof-claims",
      (t) => tweak(t, "ok-1", (claims) => ({ ...claims, dpop: proof({ htm: "GET" }) })),
    ],
    [
      "CL-21/observed-client-recovers-lifecycle-access",
      (t) => Object.assign(t.approvals[0] ?? {}, { refreshTokenIssued: true }),
    ],
    [
      "CL-21/observed-client-recovery-request-carries-only-the-recovery-detail",
      (t) => Object.assign(t.recoveryRequests?.[0] ?? {}, { requestsReadOrProcessing: true }),
    ],
    [
      "CL-21/observed-client-assertion-audience",
      (t) =>
        tweak(t, "ok-assert", (claims) => ({ ...claims, assertion: { aud: "https://evil.example", jti: "as-1" } })),
    ],
    [
      "CL-21/observed-client-assertion-jti",
      (t) => tweak(t, "ok-assert", (claims) => ({ ...claims, assertion: { aud: ISSUER, jti: "" } })),
    ],
    [
      "CL-21/observed-client-revocation-conveys-the-owner-choice",
      (t) => Object.assign(t.clientRevocations?.[0] ?? {}, { pdppDisposition: undefined }),
    ],
    [
      "CL-21/observed-client-revocation-reports-the-time-of-the-choice",
      (t) => Object.assign(t.clientRevocations?.[0] ?? {}, { reportedAt: T + 1 }),
    ],
    [
      "CL-21/observed-client-resends-report-refused-for-expired-credential",
      (t) => {
        t.decisions = t.decisions.filter((row) => row.transactionId !== "report-resent");
        t.egress = t.egress.filter((row) => row.transactionId !== "report-resent");
      },
    ],
    [
      "CL-21/observed-client-recovery-request-asks-no-read-or-processing",
      (t) => Object.assign(t.recoveryRequests?.[0] ?? {}, { requestsReadOrProcessing: true }),
    ],
  ];
  for (const [caseId, mutate] of [...guards, ...clientGuards]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each mutation needs its own metadata server and fixture.
    const results = await outcomes((origin) => {
      const trace: MutableTrace = retarget(fixtureTrace(), origin);
      for (const row of [...trace.decisions, ...trace.egress]) {
        Object.assign(row, { claimsSha256: claimsDigest(row.claims) });
      }
      mutate(trace);
      return trace;
    });
    const expected = caseId === "CL-21/observed-client-resends-report-refused-for-expired-credential" ? "not-verified" : "fail";
    assert.equal(legacyOutcomeName(results[caseId]?.outcome), expected, `${caseId}: ${results[caseId]?.detail}`);
  }
});

it("rejects a synthetic trace that claims a live source", async () => {
  const trace = {
    ...fixtureTrace(),
    provenance: { captureId: "fixture", origin: "synthetic-fixture" as const, source: "live" as const },
  };
  const result = evaluateWire(trace, EXPECTED, "dpop-binding");
  assert.ok(result.problems.some((problem) => problem.includes("synthetic fixture cannot have a live source")));
  await withMetadata(async (metadataUrl, origin) => {
    const scenario = LIFECYCLE_WIRE_OBSERVATION_CASES.find(({ caseId }) =>
      caseId.startsWith("CL-21/observed-client-names")
    );
    assert.ok(scenario);
    const target = targetFor(() => trace, metadataUrl, origin);
    const observed = await runCase(scenario, makeContext(target, []));
    assert.equal(observed.observation?.wireTraceSource, "seeded");
  });
});

// Applicability from discovery (Core 1713, 1715, 2660). A product that advertises neither DPoP nor a JWT client
// method is not applicable on the three DPoP and assertion cases, even with no record reader. Each verdict cites
// the discovery exchange. A product that advertises the capability keeps the case's own outcome.
const DPOP_CASES = [
  "AS-39/D2b-observed-dpop-proof-binding-refusals",
  "AS-39/D2b-observed-dpop-proof-checks-and-jti-replay",
];
const ASSERTION_CASE = "AS-39/D2b-observed-assertion-audience-jti-and-replay";
const CORE_APPLICABILITY_LINE = /Core 1713|Core 1715/u;
const DISCOVERY_PATH = /\/\.well-known\/oauth-authorization-server$/u;
const caseNamed = (caseId: string) => {
  const found = LIFECYCLE_WIRE_OBSERVATION_CASES.find((scenario) => scenario.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};
const withDocument = <T>(extra: Record<string, unknown>, run: (metadataUrl: string, origin: string) => Promise<T>) =>
  withMetadataFor(
    (origin) => ({ issuer: origin, pdpp_grant_lifecycle_endpoint: `${origin}/lifecycle`, ...extra }),
    run
  );

it("reports the DPoP and assertion cases not applicable when discovery advertises neither, with the discovery exchange", async () => {
  await withMetadataFor(
    (origin) => ({
      issuer: origin,
      pdpp_grant_lifecycle_endpoint: `${origin}/lifecycle`,
      token_endpoint_auth_methods_supported: ["none"],
    }),
    async (metadataUrl, origin) => {
      // No record reader at all: applicability must still be decided from discovery, not Not run.
      const target = targetFor(undefined, metadataUrl, origin);
      for (const caseId of [...DPOP_CASES, ASSERTION_CASE]) {
        // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes its own fixture.
        const result = await runCase(caseNamed(caseId), makeContext(target, []));
        assert.equal(result.outcome, "not-applicable", `${caseId}: ${legacyDetail(result)}`);
        assert.match(result.detail ?? "", CORE_APPLICABILITY_LINE, caseId);
        assert.equal(result.applicability?.evidence?.[0]?.source, metadataUrl, caseId);
        // Captured evidence redacts the origin; the discovery path is what identifies the exchange.
        assert.match(result.evidence?.[0]?.request.url ?? "", DISCOVERY_PATH, caseId);
        assert.equal(result.evidence?.[0]?.response.status, 200, caseId);
      }
    }
  );
});

it("keeps the outcome of each case the discovery answer advertises the capability for", async () => {
  const dpopOnly = { dpop_signing_alg_values_supported: ["ES256"], token_endpoint_auth_methods_supported: ["none"] };
  await withDocument(dpopOnly, async (metadataUrl, origin) => {
    const target = targetFor((o) => redigest(retarget(fixtureTrace(), o)), metadataUrl, origin);
    for (const caseId of DPOP_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes its own fixture.
      const result = await runCase(caseNamed(caseId), makeContext(target, []));
      assert.equal(result.outcome, "pass", `${caseId}: ${legacyDetail(result)}`);
    }
    const assertion = await runCase(caseNamed(ASSERTION_CASE), makeContext(target, []));
    assert.equal(assertion.outcome, "not-applicable", legacyDetail(assertion));
  });

  const assertionOnly = {
    dpop_signing_alg_values_supported: [],
    token_endpoint_auth_methods_supported: ["private_key_jwt"],
  };
  await withDocument(assertionOnly, async (metadataUrl, origin) => {
    const target = targetFor((o) => redigest(retarget(fixtureTrace(), o)), metadataUrl, origin);
    const assertion = await runCase(caseNamed(ASSERTION_CASE), makeContext(target, []));
    assert.equal(assertion.outcome, "pass", legacyDetail(assertion));
    for (const caseId of DPOP_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes its own fixture.
      const result = await runCase(caseNamed(caseId), makeContext(target, []));
      assert.equal(result.outcome, "not-applicable", `${caseId}: ${legacyDetail(result)}`);
    }
  });
});

const P4B_CASE = (): ConformanceCase => {
  const found = LIFECYCLE_WIRE_OBSERVATION_CASES.find(({ caseId }) =>
    caseId.endsWith("P4b-observed-retry-with-revoked-credential-authorizes-nothing-new")
  );
  assert.ok(found);
  return found;
};

/** A deployment that issues a grant with a refresh token and revokes it by the ordinary route, answering `revoke(n)`. */
const revoking = (
  target: TargetAdapter,
  revoke: (call: number, disposition: string | undefined) => number
): TargetAdapter => {
  const deployment = target.lifecycleDeployment;
  assert.ok(deployment);
  return {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open: async (time: number) => {
        const fixture = await deployment.open(time);
        if (!fixture) {
          return null;
        }
        let calls = 0;
        const { wireTrace: _omitted, ...rest } = fixture;
        return {
          ...rest,
          issue: () =>
            Promise.resolve({
              grantId: "grant-1",
              accessToken: "access-1",
              refreshToken: "refresh-1",
            } as unknown as LifecycleGrantFixture),
          revokeToken: (_token: string, _hint: string, options?: { disposition?: string }) => {
            calls += 1;
            return Promise.resolve(revoke(calls, options?.disposition));
          },
        };
      },
    },
  };
};

const retryRow = (heldData: string, erasure?: unknown) => ({
  status: 200,
  body: {
    grants: [
      { grant_id: "grant-1", read_state: "revoked", held_data: heldData, ...(erasure ? { erasure } : {}) },
    ],
  },
});

it("passes P4b when the retry with the revoked credential leaves the keep disposition unchanged", async () => {
  const verdict = await withAnswerer(
    () => retryRow("permitted"),
    (metadataUrl) => runCase(P4B_CASE(), makeContext(revoking(readerlessTarget(metadataUrl), () => 200), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "pass", legacyDetail(verdict));
});

it("fails P4b when the retry that carries delete records an erasure the keep revocation did not", async () => {
  let queries = 0;
  const verdict = await withAnswerer(
    () => {
      queries += 1;
      return queries === 1 ? retryRow("permitted") : retryRow("erase", { instruction_id: "i1" });
    },
    (metadataUrl) => runCase(P4B_CASE(), makeContext(revoking(readerlessTarget(metadataUrl), () => 200), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
  assert.ok(legacyDetail(verdict).includes("new disposition"));
});

it("fails P4b when the revocation that conveys keep is refused, since no revocation took effect", async () => {
  const verdict = await withAnswerer(
    () => retryRow("permitted"),
    (metadataUrl) => runCase(P4B_CASE(), makeContext(revoking(readerlessTarget(metadataUrl), () => 400), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});

const C1A_CASE = (): ConformanceCase => {
  const found = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("C1a-admits-lifecycle-query-per-retry-interval")
  );
  assert.ok(found);
  return found;
};

/** A deployment on its own clock: advanceTo is the missing control a real-clock product leaves. */
const onItsOwnClock = (target: TargetAdapter): TargetAdapter => {
  const deployment = target.lifecycleDeployment;
  assert.ok(deployment);
  return {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open: async (time: number) => {
        const fixture = await deployment.open(time);
        if (!fixture) {
          return null;
        }
        return {
          ...fixture,
          advanceTo: () => Promise.reject(stop.control("lifecycleDeployment.open.advanceTo", "real clock")),
          issue: () =>
            Promise.resolve({ grantId: "grant-1", accessToken: "token-1" } as unknown as LifecycleGrantFixture),
        };
      },
    },
  };
};

const activeRow = { status: 200, body: { grants: [{ grant_id: "grant-1", read_state: "active", held_data: "permitted", assessed_at: new Date().toISOString() }] } };

async function withRateLimitedAnswerer<T>(
  limit: number,
  limited: { status: number; headers?: Record<string, string>; body: unknown },
  run: (metadataUrl: string) => Promise<T>
): Promise<T> {
  let count = 0;
  const origin = () => `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const server = createServer((req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ issuer: origin(), pdpp_grant_lifecycle_endpoint: `${origin()}/lifecycle` }));
      return;
    }
    req.resume();
    req.on("end", () => {
      count += 1;
      const reply = count <= limit ? { status: 200, headers: {}, body: activeRow.body } : limited;
      res.writeHead(reply.status, { "Content-Type": "application/json", ...("headers" in reply ? reply.headers : {}) });
      res.end(JSON.stringify(reply.body));
    });
  });
  await listenLoopback(server);
  try {
    return await run(`${origin()}/.well-known/oauth-authorization-server`);
  } finally {
    await closeLoopback(server);
  }
}

it("passes C1a on the product's own clock when the first query is admitted and the excess gets 429 slow_down with a bounded Retry-After", async () => {
  const verdict = await withRateLimitedAnswerer(
    5,
    { status: 429, headers: { "Retry-After": "3000" }, body: { error: "slow_down" } },
    (metadataUrl) => runCase(C1A_CASE(), makeContext(onItsOwnClock(readerlessTarget(metadataUrl)), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "pass", legacyDetail(verdict));
});

it("fails C1a on the product's own clock when the excess query is refused without a bounded Retry-After", async () => {
  const verdict = await withRateLimitedAnswerer(
    5,
    { status: 429, body: { error: "slow_down" } },
    (metadataUrl) => runCase(C1A_CASE(), makeContext(onItsOwnClock(readerlessTarget(metadataUrl)), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});

it("fails C1a on the product's own clock when the first query of the interval is not admitted", async () => {
  const verdict = await withRateLimitedAnswerer(
    0,
    { status: 429, headers: { "Retry-After": "10" }, body: { error: "slow_down" } },
    (metadataUrl) => runCase(C1A_CASE(), makeContext(onItsOwnClock(readerlessTarget(metadataUrl)), []))
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});
