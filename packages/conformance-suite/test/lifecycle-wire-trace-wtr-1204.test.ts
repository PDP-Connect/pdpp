// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Review findings on the passive lifecycle wire trace, each pinned by the input that told the
// wrong verdict. Records are inert JSON; nothing is sent. Core 7.21 (the grant lifecycle
// operation) fixes the success answer, the refusals and the replay rule these cases judge.

import assert from "node:assert/strict";
import { it } from "node:test";
import type {
  AsDecision,
  CredentialControl,
  LifecycleForm,
  LifecycleWireTrace,
  RetainedRevocation,
  WireClaims,
  WireGroup,
} from "../src/harness/lifecycle-wire-trace.ts";
import { claimsDigest, evaluateWire, findCredentialMaterial } from "../src/harness/lifecycle-wire-trace.ts";

const ENDPOINT = "https://as.example/lifecycle";
const EXPECTED = { endpoint: ENDPOINT, issuer: "https://as.example", proofWindowMs: 60_000 };
const T = 1_000_000_000_000;
const FORM_TYPE = "application/x-www-form-urlencoded";
const RETRY = "retry-with-revoked-credential-authorizes-nothing-new";

const baseTrace = (over: Partial<LifecycleWireTrace> = {}): LifecycleWireTrace => ({
  approvals: [],
  controls: [],
  decisions: [],
  egress: [],
  instructions: [],
  proofWindowMs: EXPECTED.proofWindowMs,
  provenance: { captureId: "synthetic-unit-only", origin: "operator-ordinary-traffic" },
  retries: [],
  revocations: [],
  ...over,
});

const stateOf = (trace: LifecycleWireTrace, group: WireGroup, facet: string) => {
  const result = evaluateWire(trace, EXPECTED, group);
  assert.deepEqual(result.problems, []);
  const found = result.findings.find((finding) => finding.facet === facet);
  assert.ok(found, facet);
  return found.state;
};

// A retained revocation over two grants, a matching accepted retry and a differing refused retry.
const retryTrace = (
  retained: RetainedRevocation["retainedInstructions"],
  instructions: LifecycleWireTrace["instructions"]
): LifecycleWireTrace =>
  baseTrace({
    instructions,
    retries: [
      {
        credentialId: "rev",
        disposition: "delete",
        grantIds: ["g1", "g2"],
        receivedAt: T + 2000,
        reportedAt: T + 10,
        status: 200,
        transactionId: "retry-match",
      },
      {
        credentialId: "rev",
        disposition: "keep",
        grantIds: ["g1", "g2"],
        receivedAt: T + 3000,
        status: 400,
        transactionId: "retry-differs",
      },
    ],
    revocations: [
      {
        credentialId: "rev",
        disposition: "delete",
        effectsAppliedAt: T + 1000,
        reportedAt: T + 10,
        requestId: "revocation",
        retainedInstructions: retained ?? [],
        scopeGrantIds: ["g1", "g2"],
      },
    ],
  });
const instruction = (grantId: string, instructionId: string, recordedAt: number) => ({
  credentialId: "rev",
  disposition: "delete" as const,
  grantId,
  instructionId,
  recordedAt,
  reportedAt: T + 10,
});
const SNAPSHOT = [
  { grantId: "g1", instructionId: "ins-1", recordedAt: T + 100 },
  { grantId: "g2", instructionId: "ins-2", recordedAt: T + 200 },
];

it("retry facet: the retained instructions are kept by grant, so two grants that swap tuples are replaced", () => {
  const same = retryTrace(SNAPSHOT, [instruction("g1", "ins-1", T + 100), instruction("g2", "ins-2", T + 200)]);
  assert.equal(stateOf(same, "revocation-retry", RETRY), "unobserved");
  const swapped = retryTrace(SNAPSHOT, [instruction("g1", "ins-2", T + 200), instruction("g2", "ins-1", T + 100)]);
  assert.equal(stateOf(swapped, "revocation-retry", RETRY), "violated");
});

it("retry facet: a grant with two instruction records, or none, is not preserved", () => {
  const duplicate = retryTrace(SNAPSHOT, [
    instruction("g1", "ins-1", T + 100),
    instruction("g1", "ins-2", T + 200),
    instruction("g2", "ins-2", T + 200),
  ]);
  assert.equal(stateOf(duplicate, "revocation-retry", RETRY), "violated");
  const missing = retryTrace(SNAPSHOT, [instruction("g1", "ins-1", T + 100)]);
  assert.equal(stateOf(missing, "revocation-retry", RETRY), "unobserved");
});

it("credential scan: plural credential names and a bare form string are credential material", () => {
  for (const member of [{ credentials: "opaque-value" }, { tokens: "opaque-value" }, { access_tokens: "x" }]) {
    assert.notEqual(findCredentialMaterial({ note: member }), null, JSON.stringify(member));
  }
  for (const text of [
    "access_token=opaque-value",
    "grant_id=g1&refresh_token=opaque-value",
    "note: client_secret=abc",
  ]) {
    assert.notEqual(findCredentialMaterial({ note: text }), null, text);
  }
  for (const clean of [{ tokenCount: "2" }, { credentialId: "c1" }, { note: "grant_id=g1&report=received" }]) {
    assert.equal(findCredentialMaterial(clean), null, JSON.stringify(clean));
  }
});

it("credential scan: credential parameter names are refused in structured evidence", () => {
  for (const field of ["code", "codeVerifier", "code_verifier", "sessionId"]) {
    const trace = { ...baseTrace(), note: { [field]: "fixture-only-not-a-credential" } };
    assert.equal(findCredentialMaterial(trace), `trace.note.${field}`);
    const result = evaluateWire(trace, EXPECTED, "invalid-request");
    assert.ok(result.problems.join(" ").includes("credential material at trace.note."));
    assert.deepEqual(result.findings, []);
  }
  assert.equal(findCredentialMaterial({ note: { credentialId: "c1", codeDigest: "fixture-digest" } }), null);
  // A recorded protocol error code is not an authorization code.
  assert.equal(findCredentialMaterial({ replay: { response: { status: 400, code: "invalid_cursor" } } }), null);
  assert.equal(findCredentialMaterial({ body: { error: { code: "invalid_request" } } }), null);
  assert.equal(findCredentialMaterial({ body: { result: { code: "fixture-only" } } }), "trace.body.result.code");
});

it("credential scan: private keys, session cookies and serialized name-value credentials are rejected", () => {
  for (const value of [
    { privateKey: ["-----BEGIN", "PRIVATE KEY-----"].join(" ") },
    { sessionCookie: "session-value" },
    '{"access_token":"opaque-value"}',
    "private_key: opaque-value",
  ]) {
    assert.notEqual(findCredentialMaterial(value), null, JSON.stringify(value));
  }
  assert.equal(findCredentialMaterial({ note: "tokenSha256: abcdef" }), null);
  assert.equal(findCredentialMaterial({ provenance: { captureId: "private key: unavailable" } }), null);
  const trace = baseTrace({
    provenance: { captureId: "private key: unavailable", origin: "operator-ordinary-traffic" },
  });
  assert.deepEqual(evaluateWire(trace, EXPECTED, "revocation-retry").problems, []);
});

const form = (over: Partial<LifecycleForm> = {}): LifecycleForm => ({
  contentType: FORM_TYPE,
  grantIdCount: 1,
  instructionIdPresent: false,
  ...over,
});
const control = (over: Partial<CredentialControl> = {}): CredentialControl => ({
  clientId: "client",
  clientType: "public",
  grantIds: ["g1"],
  id: "c1",
  issuedAt: T - 1000,
  kind: "access",
  ...over,
});
const row = (
  id: string,
  at: number,
  status: number,
  claims: Omit<WireClaims, "method" | "operation" | "url">,
  over: Partial<AsDecision> = {}
) => {
  const full: WireClaims = { method: "POST", operation: "query", url: ENDPOINT, ...claims };
  const common = {
    claims: full,
    claimsSha256: claimsDigest(full),
    clientId: over.clientId ?? "client",
    credentialId: over.credentialId ?? "c1",
    transactionId: id,
  };
  return {
    decision: {
      ...common,
      origin: "ordinary-request" as const,
      receivedAt: at,
      status,
      decoded: status === 200 || over.error !== undefined,
      ...over,
    },
    sent: { ...common, sentAt: at },
  };
};
const traceOf = (rows: readonly ReturnType<typeof row>[], controls: readonly CredentialControl[] = [control()]) =>
  baseTrace({ controls, decisions: rows.map((r) => r.decision), egress: rows.map((r) => r.sent) });

it("pairs lifecycle captures only within the declared client-to-AS clock allowance", () => {
  const grantFacet = "client-public-names-the-grant-once";
  const request = row("ordered", T, 200, { form: form() });
  const at = (sentAt: number) => ({ ...request, sent: { ...request.sent, sentAt } });
  const early = traceOf([at(T - 1)]);
  assert.equal(stateOf(early, "client-request-shape", grantFacet), "verified");
  const late = traceOf([at(T + 10)]);
  assert.equal(stateOf(late, "client-request-shape", grantFacet), "unobserved");
  assert.equal(stateOf({ ...late, egressClockSkewMs: 10 }, "client-request-shape", grantFacet), "verified");
  assert.equal(stateOf({ ...late, egressClockSkewMs: 9 }, "client-request-shape", grantFacet), "unobserved");
  const invalid = evaluateWire({ ...late, egressClockSkewMs: -1 }, EXPECTED, "client-request-shape");
  assert.ok(invalid.problems.join(" ").includes("clock allowance"));
  assert.deepEqual(invalid.findings, []);
  assert.equal(stateOf(traceOf([at(Number.NaN)]), "client-request-shape", grantFacet), "unobserved");

  const independentlyInvalid = row("separate", T, 200, { form: form({ grantIdCount: 2 }) });
  const combined = traceOf([at(T + 10), independentlyInvalid]);
  assert.equal(stateOf(combined, "client-request-shape", grantFacet), "violated");

  // A late client record only stops the client-side pairing; the AS decision still counts.
  assert.equal(stateOf(early, "invalid-request", "as-accepts-valid:form"), "verified");
  assert.equal(stateOf(late, "invalid-request", "as-accepts-valid:form"), "verified");
});

it("AS decisions cannot verify a credential before its control records issuance", () => {
  const facet = "as-rejects-with-invalid-request:form-malformed";
  const accepted = row("accepted", T, 200, { form: form() });
  const rejected = row(
    "rejected",
    T + 10,
    400,
    { form: form({ contentType: "application/json" }) },
    { error: "invalid_request" }
  );
  const beforeIssue = traceOf([accepted, rejected], [control({ issuedAt: T + 20 })]);
  const refused = evaluateWire(beforeIssue, EXPECTED, "invalid-request");
  assert.ok(refused.problems.join(" ").includes("received before the credential was issued"));
  assert.deepEqual(refused.findings, []);
  const afterIssue = traceOf([accepted, rejected], [control({ issuedAt: T - 1 })]);
  assert.equal(stateOf(afterIssue, "invalid-request", facet), "verified");

  const configuration = { endpoint: ENDPOINT, issuer: EXPECTED.issuer, assertionClockSkewMs: 20 };
  assert.equal(stateOf({ ...beforeIssue, configuration }, "invalid-request", facet), "verified");
  const tooSmall = evaluateWire(
    { ...beforeIssue, configuration: { ...configuration, assertionClockSkewMs: 19 } },
    EXPECTED,
    "invalid-request"
  );
  assert.ok(tooSmall.problems.join(" ").includes("received before the credential was issued"));
  assert.deepEqual(tooSmall.findings, []);
  const invalidAllowance = evaluateWire(
    { ...afterIssue, configuration: { ...configuration, assertionClockSkewMs: -1 } },
    EXPECTED,
    "invalid-request"
  );
  assert.ok(invalidAllowance.problems.join(" ").includes("issuance clock allowance"));
  assert.deepEqual(invalidAllowance.findings, []);
});

it("form positive control: a formless accepted request is not a valid-form control", () => {
  const formless = traceOf([row("ok", T, 200, {})]);
  assert.equal(stateOf(formless, "invalid-request", "as-accepts-valid:form"), "unobserved");
  const refusal = row(
    "bad",
    T + 10,
    400,
    { form: form({ contentType: "application/json" }) },
    { error: "invalid_request" }
  );
  const paired = traceOf([row("ok", T, 200, {}), refusal]);
  assert.equal(stateOf(paired, "invalid-request", "as-rejects-with-invalid-request:form-malformed"), "unobserved");
  const real = traceOf([row("ok", T, 200, { form: form() }), refusal]);
  assert.equal(stateOf(real, "invalid-request", "as-rejects-with-invalid-request:form-malformed"), "verified");
});

it("form media types ignore parameters and case", () => {
  const accepted = traceOf([
    row("ok", T, 200, { form: form({ contentType: " Application/X-WWW-Form-Urlencoded; charset=UTF-8 " }) }),
  ]);
  assert.equal(stateOf(accepted, "invalid-request", "as-accepts-valid:form"), "verified");
});

it("an undecoded HTTP 200 is not a positive lifecycle-support control", () => {
  const undecoded = traceOf([row("ok", T, 200, { form: form() }, { decoded: false })]);
  assert.equal(stateOf(undecoded, "invalid-request", "as-accepts-valid:form"), "unobserved");
});

it("recovery form grant IDs must match count, be unique, and stay inside credential scope", () => {
  const malformed = traceOf(
    [row("ok", T, 200, { form: form({ grantIds: ["g1", "outside"] }) })],
    [control({ kind: "recovery", grantIds: ["g1"] })]
  );
  assert.equal(stateOf(malformed, "invalid-request", "as-accepts-valid:form"), "unobserved");
});

it("positive control: only the success answer Core fixes (HTTP 200) is a positive decision", () => {
  const empty = traceOf([row("ok", T, 204, { form: form() })]);
  assert.equal(stateOf(empty, "invalid-request", "as-accepts-valid:form"), "unobserved");
  const refusal = row(
    "bad",
    T + 10,
    400,
    { form: form({ contentType: "application/json" }) },
    { error: "invalid_request" }
  );
  const beside204 = traceOf([row("ok", T, 204, { form: form() }), refusal]);
  assert.equal(stateOf(beside204, "invalid-request", "as-rejects-with-invalid-request:form-malformed"), "unobserved");
  const ok = traceOf([row("ok", T, 200, { form: form() })]);
  assert.equal(stateOf(ok, "invalid-request", "as-accepts-valid:form"), "verified");
});

it("positive control: an empty 2xx beside a disabled-token refusal does not verify the refusal", () => {
  const facet = "disabled-never-presented-token-is-refused";
  const controls = [control({ disabledAt: T + 500, id: "c-never" }), control({ id: "c-live" })];
  const refusal = row(
    "refused",
    T + 1000,
    401,
    {},
    { credentialId: "c-never", error: "invalid_token", origin: "refusal-audit" }
  );
  const beside = (status: number) =>
    baseTrace({
      controls,
      decisions: [refusal.decision, row("ok", T + 900, status, {}, { credentialId: "c-live" }).decision],
      egress: [row("ok", T + 900, status, {}, { credentialId: "c-live" }).sent],
    });
  assert.equal(stateOf(beside(204), "disabled-token", facet), "unobserved");
  assert.equal(stateOf(beside(200), "disabled-token", facet), "verified");
});

it("positive control: an empty 2xx on a recovery credential does not show recovered lifecycle access", () => {
  const facet = "recovery-yields-lifecycle-access-only";
  const controls = [
    control({ disabledAt: T + 100, id: "c-lost" }),
    control({ id: "c-recovery", issuedAt: T + 600, kind: "recovery", tokenSha256: "00" }),
  ];
  const refusal = row(
    "refused",
    T + 300,
    401,
    {},
    { credentialId: "c-lost", error: "invalid_token", origin: "refusal-audit" }
  );
  const used = (status: number, decoded = status === 200, recoveryDisabledAt?: number) => {
    const after = row(
      "after",
      T + 700,
      status,
      { form: form({ grantIds: ["g1"] }) },
      { credentialId: "c-recovery", decoded }
    );
    return baseTrace({
      approvals: [
        {
          approvalId: "approval",
          approvedGrantIds: ["g1"],
          clientId: "client",
          dataGrantIdsCreated: [],
          issuedAt: T + 600,
          readAuthority: false,
          recoveryCredentialId: "c-recovery",
          refreshTokenIssued: false,
        },
      ],
      controls: controls.map((item) =>
        item.id === "c-recovery"
          ? { ...item, ...(recoveryDisabledAt === undefined ? {} : { disabledAt: recoveryDisabledAt }) }
          : item
      ),
      decisions: [refusal.decision, after.decision],
      egress: [after.sent],
    });
  };
  assert.equal(stateOf(used(204), "recovery", facet), "unobserved");
  assert.equal(stateOf(used(200, false), "recovery", facet), "unobserved");
  assert.equal(stateOf(used(200, true, T + 650), "recovery", facet), "unobserved");
  assert.equal(stateOf(used(200), "recovery", facet), "verified");
});

it("positive control: a matching retry answered with an empty 2xx does not verify the retry obligation", () => {
  const withMatch = (status: number) => {
    const trace = retryTrace(SNAPSHOT, [instruction("g1", "ins-1", T + 100), instruction("g2", "ins-2", T + 200)]);
    return {
      ...trace,
      retries: trace.retries.map((retry) => (retry.transactionId === "retry-match" ? { ...retry, status } : retry)),
    };
  };
  assert.equal(stateOf(withMatch(204), "revocation-retry", RETRY), "unobserved");
  assert.equal(stateOf(withMatch(200), "revocation-retry", RETRY), "unobserved");
});

const proof = (jti: string, iat: number) => ({
  alg: "ES256",
  htm: "POST",
  htu: ENDPOINT,
  iat,
  jti,
  jwkThumbprint: "jkt",
  typ: "dpop+jwt",
});

it("replay facet: a jti refusal for a credential already disabled is not a replay refusal", () => {
  const bound = (disabledAt?: number) =>
    control({ boundKeyThumbprint: "jkt", kind: "refresh", ...(disabledAt === undefined ? {} : { disabledAt }) });
  const first = row("first", T, 200, { dpop: proof("j1", T), form: form() });
  const reuse = row(
    "reuse",
    T + 2000,
    401,
    { dpop: proof("j1", T + 2000), form: form() },
    { error: "invalid_dpop_proof" }
  );
  const live = traceOf([first, reuse], [bound()]);
  assert.equal(stateOf(live, "dpop-checks", "as-refuses:dpop-jti-replay"), "verified");
  const disabled = traceOf([first, reuse], [bound(T + 1000)]);
  assert.equal(stateOf(disabled, "dpop-checks", "as-refuses:dpop-jti-replay"), "unobserved");
});

it("replay facet: status-only refusals and an unrelated 200 cannot prove a replay control", () => {
  const bound = [control({ boundKeyThumbprint: "jkt", kind: "refresh" })];
  const first202 = row("first-202", T, 202, { dpop: proof("j1", T), form: form() }, { decoded: true });
  const unrelated200 = row("other", T + 1000, 200, { dpop: proof("j-other", T + 1000), form: form() });
  const replay = row("replay", T + 2000, 401, { dpop: proof("j1", T + 2000), form: form() }, { decoded: false });
  assert.equal(
    stateOf(traceOf([first202, unrelated200, replay], bound), "dpop-checks", "as-refuses:dpop-jti-replay"),
    "unobserved"
  );
  const statusOnly = row(
    "bad",
    T + 10,
    400,
    { dpop: { ...proof("j-bad", T + 10), htm: "GET" }, form: form() },
    { decoded: false }
  );
  const good = row("good", T, 200, { dpop: proof("j-good", T), form: form() });
  assert.equal(stateOf(traceOf([good, statusOnly], bound), "dpop-binding", "as-refuses:dpop-htm"), "unobserved");
});

// Recovery must be one story about one grant: the credential that was disabled, the approval, the recovery
// authority and the accepted request all name it. Grant ids are non-secret and ride in the paired trace.
const RECOVERY_FACET = "recovery-yields-lifecycle-access-only";
const recoveryScenario = (opts: {
  readonly approved?: readonly string[];
  readonly disabledScope?: readonly string[];
  readonly recoveryScope?: readonly string[];
  readonly requestNames?: readonly string[] | undefined;
  readonly refusalOrigin?: AsDecision["origin"];
}) => {
  const controls = [
    control({ disabledAt: T + 100, grantIds: [...(opts.disabledScope ?? ["A"])], id: "c-lost" }),
    control({
      grantIds: [...(opts.recoveryScope ?? ["A"])],
      id: "c-recovery",
      issuedAt: T + 600,
      kind: "recovery",
      tokenSha256: "00",
    }),
  ];
  const refusal = row(
    "refused",
    T + 300,
    401,
    {},
    {
      credentialId: "c-lost",
      error: "invalid_token",
      origin: opts.refusalOrigin ?? "ordinary-request",
    }
  );
  const names = "requestNames" in opts ? opts.requestNames : ["A"];
  const after = row("after", T + 700, 200, names ? { form: form({ grantIds: [...names] }) } : {}, {
    credentialId: "c-recovery",
  });
  return baseTrace({
    approvals: [
      {
        approvalId: "approval",
        approvedGrantIds: [...(opts.approved ?? ["A"])],
        clientId: "client",
        dataGrantIdsCreated: [],
        issuedAt: T + 600,
        readAuthority: false,
        recoveryCredentialId: "c-recovery",
        refreshTokenIssued: false,
      },
    ],
    controls,
    decisions: [refusal.decision, after.decision],
    egress: [...(opts.refusalOrigin === "refusal-audit" ? [] : [refusal.sent]), after.sent],
  });
};

it("recovery facet: the disabled, approved, recovered and requested grant must be one common grant", () => {
  assert.equal(stateOf(recoveryScenario({}), "recovery", RECOVERY_FACET), "verified");
  // Grant A's credential was disabled; the client approved [A, B]; recovery and the accepted request are for B only.
  const differentGrant = recoveryScenario({ approved: ["A", "B"], recoveryScope: ["B"], requestNames: ["B"] });
  assert.equal(stateOf(differentGrant, "recovery", RECOVERY_FACET), "unobserved");
  assert.equal(stateOf(differentGrant, "client-recovery", RECOVERY_FACET), "unobserved");
  // The recovery covers A but the accepted request names only B.
  const requestElsewhere = recoveryScenario({ approved: ["A", "B"], recoveryScope: ["A", "B"], requestNames: ["B"] });
  assert.equal(stateOf(requestElsewhere, "recovery", RECOVERY_FACET), "unobserved");
  // A request that names no grant cannot be bound to the disabled one.
  assert.equal(stateOf(recoveryScenario({ requestNames: undefined }), "recovery", RECOVERY_FACET), "unobserved");
});

it("recovery facet: a refusal-audit record cannot stand in for the client's ordinary request", () => {
  const audited = recoveryScenario({ refusalOrigin: "refusal-audit" });
  assert.equal(stateOf(audited, "recovery", RECOVERY_FACET), "verified");
  assert.equal(stateOf(audited, "client-recovery", RECOVERY_FACET), "unobserved");
  assert.equal(stateOf(recoveryScenario({}), "client-recovery", RECOVERY_FACET), "verified");
});

it("retry facet: an out-of-scope record in the same tick as the effects cannot be ordered, so nothing is proved", () => {
  const inScope = [instruction("g1", "ins-1", T + 100), instruction("g2", "ins-2", T + 200)];
  const stray = { ...instruction("g3", "ins-3", T + 1000) };
  // Recorded in the same millisecond the revocation took effect: before or after it, the trace cannot say.
  assert.equal(stateOf(retryTrace(SNAPSHOT, [...inScope, stray]), "revocation-retry", RETRY), "unobserved");
  // A causal reference orders it: the record belongs to a retry received after the effects.
  const caused = { ...stray, transactionId: "retry-differs" };
  assert.equal(stateOf(retryTrace(SNAPSHOT, [...inScope, caused]), "revocation-retry", RETRY), "violated");
  // Strictly earlier is part of the original operation, strictly later is a mutation.
  const earlier = { ...stray, recordedAt: T + 999 };
  assert.equal(stateOf(retryTrace(SNAPSHOT, [...inScope, earlier]), "revocation-retry", RETRY), "unobserved");
  const later = { ...stray, recordedAt: T + 1001 };
  assert.equal(stateOf(retryTrace(SNAPSHOT, [...inScope, later]), "revocation-retry", RETRY), "violated");
});

it("refusal credit: only the refusals Core 7.21 fixes (400, 401) prove an AS check, not any 4xx", () => {
  const ok = row("ok", T, 200, { dpop: proof("j-ok", T), form: form() });
  const bad = (status: number) =>
    row(
      "bad",
      T + 10,
      status,
      { dpop: { ...proof("j-bad", T + 10), htm: "GET" }, form: form() },
      { error: "invalid_token" }
    );
  const bound = [control({ boundKeyThumbprint: "jkt", kind: "refresh" })];
  assert.equal(stateOf(traceOf([ok, bad(401)], bound), "dpop-binding", "as-refuses:dpop-htm"), "unobserved");
  const correctlyCoded = row(
    "bad",
    T + 10,
    401,
    { dpop: { ...proof("j-bad", T + 10), htm: "GET" }, form: form() },
    { error: "invalid_dpop_proof" }
  );
  assert.equal(stateOf(traceOf([ok, correctlyCoded], bound), "dpop-binding", "as-refuses:dpop-htm"), "verified");
  const unrelatedCode = row(
    "bad",
    T + 10,
    400,
    { dpop: { ...proof("j-bad", T + 10), htm: "GET" }, form: form() },
    { error: "invalid_request" }
  );
  assert.equal(stateOf(traceOf([ok, unrelatedCode], bound), "dpop-binding", "as-refuses:dpop-htm"), "unobserved");
  for (const status of [403, 404, 405]) {
    assert.equal(
      stateOf(traceOf([ok, bad(status)], bound), "dpop-binding", "as-refuses:dpop-htm"),
      "unobserved",
      String(status)
    );
  }
  const first = row("first", T, 200, { dpop: proof("j1", T), form: form() });
  const reuse = (status: number) =>
    row("reuse", T + 2000, status, { dpop: proof("j1", T + 2000), form: form() }, { error: "invalid_token" });
  assert.equal(
    stateOf(
      traceOf([first, reuse(404)], [control({ boundKeyThumbprint: "jkt", kind: "refresh" })]),
      "dpop-checks",
      "as-refuses:dpop-jti-replay"
    ),
    "unobserved"
  );
});

it("accepts the registered ES256K signature algorithm as an asymmetric DPoP alg", () => {
  const acceptedEs256k = row("es256k", T, 200, { dpop: { ...proof("j-es256k", T), alg: "ES256K" }, form: form() });
  assert.equal(
    stateOf(
      traceOf([acceptedEs256k], [control({ boundKeyThumbprint: "jkt", kind: "refresh" })]),
      "dpop-checks",
      "as-refuses:dpop-alg"
    ),
    "unobserved"
  );
});
