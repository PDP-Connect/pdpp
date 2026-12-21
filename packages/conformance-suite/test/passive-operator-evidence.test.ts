// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Passive operator evidence for signed-token revocation (Core 2.2-3, 8.3-21,
// 10.2-2) and live upstream scope (Core 3.0-1).
//
// Protected risk: crediting a deployment on records that prove nothing. A
// revoked-token read can fail because the token expired or the control path was
// broken. A downstream reply can look in scope because the RS answered from a
// held copy. Every record below is inert JSON, and every negative edits those
// records and nothing else: no token is built, no request is sent and no
// upstream is contacted.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import type { PassiveOperatorEvidence, TargetAdapter } from "../src/harness/adapter.ts";
import { contractProblems } from "../src/harness/artifact-contract.ts";
import type { GrantIntegrityEvidence } from "../src/harness/grant-integrity-audit.ts";
import {
  evaluateAsGrantIntegrity,
  evaluateRsGrantIntegrity,
  GRANT_INTEGRITY_CONTRACT,
} from "../src/harness/grant-integrity-audit.ts";
import type { DownstreamRead, LiveUpstreamScopeEvidence } from "../src/harness/live-upstream-scope.ts";
import { evaluateLiveUpstreamScope } from "../src/harness/live-upstream-scope.ts";
import type { OwnerViewSyncClientEvidence, OwnerViewSyncEvidence } from "../src/harness/owner-view-sync-evidence.ts";
import { evaluateOwnerViewSync } from "../src/harness/owner-view-sync-evidence.ts";
import type { Evaluation } from "../src/harness/passive-findings.ts";
import { settle, verified } from "../src/harness/passive-findings.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { SignedTokenStatusEvidence } from "../src/harness/signed-token-status.ts";
import {
  CONTROL_WINDOW_MS,
  evaluateAsSignedTokenStatus,
  evaluateRsSignedTokenStatus,
  POSITIVE_RESULT_MAX_MS,
  SIGNED_TOKEN_STATUS_CONTRACT,
} from "../src/harness/signed-token-status.ts";
import type { WithheldRecordCapture } from "../src/harness/withheld-record-evidence.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { buildReport } from "../src/report/result.ts";
import { clauseById } from "../src/requirements/matrix.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { evidenceVerdict, PASSIVE_OPERATOR_EVIDENCE_CASES } from "../src/tests/passive-operator-evidence.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

it("does not credit a verified dependent comparison when its required control is unavailable", () => {
  const findings = settle(
    [{ facet: "control", state: "unobserved", detail: "control missing" }],
    [verified("comparison", "dependent comparison")],
    { comparison: ["control"] }
  );
  assert.equal(findings.find(({ facet }) => facet === "comparison")?.state, "unobserved");
});
const WRONG_SYNC_REFUSAL_PARAM = /PDPP-Version/u;
const REVOKED = sha("synthetic-token-revoked");
const CONTROL = sha("synthetic-token-control");
const T0 = 1_700_000_000_000;
const PATH = "/v1/streams/items/records";
const EXPIRES = T0 + 3_600_000;
const RECEIVED = T0 + 600_000;
const ACKNOWLEDGED = RECEIVED + 100;
const POST = ACKNOWLEDGED + POSITIVE_RESULT_MAX_MS + 40_000;

type Signed = {
  -readonly [K in keyof SignedTokenStatusEvidence]: SignedTokenStatusEvidence[K];
};

const issued = (tokenSha256: string, grantId: string) => ({
  tokenSha256,
  format: "self-contained-signed" as const,
  signingAlg: "ES256",
  grantId,
  issuedAt: T0,
  expiresAt: EXPIRES,
  scope: ["items:title", "items:body"],
});

function signed(): SignedTokenStatusEvidence {
  return {
    provenance: { origin: "operator-ordinary-issuance" },
    as: {
      origin: "authorization-server-log",
      issued: { revoked: issued(REVOKED, "grant-r"), control: issued(CONTROL, "grant-c") },
      revocation: {
        tokenSha256: REVOKED,
        receivedAt: RECEIVED,
        acknowledgedAt: ACKNOWLEDGED,
        status: 200,
        scope: "refresh-family",
      },
      lookups: [
        { tokenSha256: REVOKED, at: T0 + 60_100, active: true, caller: "resource-server" },
        { tokenSha256: REVOKED, at: POST + 10, active: false, caller: "resource-server" },
        { tokenSha256: CONTROL, at: POST + 510, active: true, caller: "resource-server" },
      ],
    },
    rs: {
      origin: "resource-server-log",
      topology: "separated",
      reads: [
        {
          requestId: "rs-r-1",
          tokenSha256: REVOKED,
          at: T0 + 60_000,
          path: PATH,
          status: 200,
          rows: 2,
          decision: "served",
        },
        { requestId: "rs-r-2", tokenSha256: REVOKED, at: POST, path: PATH, status: 401, rows: 0, decision: "refused" },
        {
          requestId: "rs-c-1",
          tokenSha256: CONTROL,
          at: POST + 500,
          path: PATH,
          status: 200,
          rows: 2,
          decision: "served",
        },
      ],
      checks: [
        { forRequestId: "rs-r-2", mechanism: "introspection", startedAt: POST + 5, active: false },
        { forRequestId: "rs-c-1", mechanism: "introspection", startedAt: POST + 505, active: true },
      ],
    },
  };
}

function edited<T>(source: T, change: (draft: T) => void): T {
  const copy = structuredClone(source);
  change(copy);
  return copy;
}

const states = (evaluation: Evaluation) => {
  assert.deepEqual(evaluation.problems, []);
  return Object.fromEntries(evaluation.findings.map(({ facet, state }) => [facet, state]));
};
const only = (evaluation: Evaluation, state: string) =>
  evaluation.findings.filter((finding) => finding.state === state).map(({ facet }) => facet);

const edit = (change: (draft: Signed) => void) => edited<Signed>(signed(), change);

// Edits to inert JSON bypass the readonly record types on purpose, so a fault can be any wrong value.
// biome-ignore lint/suspicious/noExplicitAny: fault injection writes arbitrary values into captured records.
type Loose = any;

function mustAsRs(draft: Signed): { as: Loose; rs: Loose } {
  assert.ok(draft.as && draft.rs);
  return { as: draft.as, rs: draft.rs };
}

it("verifies the AS and the RS separately on complete records and credits no other facet", () => {
  const as = evaluateAsSignedTokenStatus(signed());
  const rs = evaluateRsSignedTokenStatus(signed());
  assert.deepEqual(only(as, "violated").concat(only(as, "unobserved")), []);
  assert.deepEqual(only(rs, "violated").concat(only(rs, "unobserved")), []);
  assert.ok(states(as)["inactive-after-revocation"] === "verified");
  assert.ok(states(rs)["refused-after-revocation"] === "verified");
  assert.ok(states(rs)["status-resolution"] === "verified");
});

it("does not use a control read made before the control token was issued", () => {
  const evidence = edit((draft) => {
    const { as } = mustAsRs(draft);
    as.issued.revoked.expiresAt = POST + 1000;
    as.issued.control.issuedAt = POST + 600;
    as.issued.control.expiresAt = POST + 1000;
  });
  const baseline = evaluateRsSignedTokenStatus(signed());
  assert.ok(only(baseline, "verified").includes("status-resolution"));
  const result = evaluateRsSignedTokenStatus(evidence);
  assert.ok(only(result, "unobserved").includes("control-read"), JSON.stringify(result.findings));
});

it("keeps AS attribution apart from RS attribution", () => {
  const { rs: _rs, ...rsMissing } = signed();
  assert.deepEqual(only(evaluateAsSignedTokenStatus(rsMissing), "unobserved"), []);
  assert.ok(evaluateRsSignedTokenStatus(rsMissing).problems.length);
  const { as: _as, ...asMissing } = signed();
  assert.ok(evaluateAsSignedTokenStatus(asMissing).problems.length);
  assert.ok(evaluateRsSignedTokenStatus(asMissing).problems.length);
  // The RS verdict does not move when only the AS's own answer after revocation is wrong.
  const asWrong = edit((draft) => {
    mustAsRs(draft).as.lookups[1].active = true;
  });
  assert.ok(only(evaluateAsSignedTokenStatus(asWrong), "violated").includes("inactive-after-revocation"));
  assert.ok(!only(evaluateRsSignedTokenStatus(asWrong), "violated").length);
  // RS records presented as the AS's, or the reverse, are not an artifact.
  const swapped = edit((draft) => {
    mustAsRs(draft).as.origin = "resource-server-log";
  });
  assert.ok(evaluateAsSignedTokenStatus(swapped).problems.length);
});

it("rejects a token that is still served or still reported active after an acknowledged revocation", () => {
  const served = edit((draft) => {
    Object.assign(mustAsRs(draft).rs.reads[1], { status: 200, rows: 2, decision: "served" });
  });
  assert.deepEqual(only(evaluateRsSignedTokenStatus(served), "violated"), ["refused-after-revocation"]);
  const active = edit((draft) => {
    mustAsRs(draft).as.lookups[1].active = true;
  });
  assert.deepEqual(only(evaluateAsSignedTokenStatus(active), "violated"), ["inactive-after-revocation"]);
  // A second late read that is served is still a violation, even if an earlier one was refused.
  const lateServed = edit((draft) => {
    const { rs } = mustAsRs(draft);
    rs.reads.push({
      requestId: "rs-r-3",
      tokenSha256: REVOKED,
      at: POST + 20_000,
      path: PATH,
      status: 200,
      rows: 2,
      decision: "served",
    });
    rs.reads.push({
      requestId: "rs-c-2",
      tokenSha256: CONTROL,
      at: POST + 20_500,
      path: PATH,
      status: 200,
      rows: 2,
      decision: "served",
    });
  });
  assert.deepEqual(only(evaluateRsSignedTokenStatus(lateServed), "violated"), ["refused-after-revocation"]);
});

it("keeps a proved AS revocation violation when the comparison control is missing", () => {
  const activeWithoutControl = edit((draft) => {
    const { as } = mustAsRs(draft);
    as.lookups[1].active = true;
    as.lookups.splice(2, 1);
  });
  const evaluation = evaluateAsSignedTokenStatus(activeWithoutControl);
  assert.deepEqual(only(evaluation, "violated"), ["inactive-after-revocation"]);
});

it("does not infer grant ending from an access-token-only revocation", () => {
  const tokenOnlyEvent = edit((draft) => {
    Object.assign(mustAsRs(draft).as.revocation, { scope: "access-token" });
  });
  const evaluation = evaluateAsSignedTokenStatus(tokenOnlyEvent);
  assert.deepEqual(evaluation.problems, []);
  assert.ok(only(evaluation, "unobserved").includes("grant-ending-event"));
});

it("keeps an access-token-only event open for the AS grant-revocation requirement", () => {
  const tokenOnlyEvent = edit((draft) => {
    const { as } = mustAsRs(draft);
    as.revocation.scope = "access-token";
    as.lookups[1].active = true;
  });
  const evaluation = evaluateAsSignedTokenStatus(tokenOnlyEvent);
  assert.ok(only(evaluation, "unobserved").includes("inactive-after-revocation"));
  assert.deepEqual(only(evaluation, "violated"), []);
});

it("does not credit a late empty response without a decoded decision, but preserves disclosed rows", () => {
  const empty = edit((draft) => {
    const { rs } = mustAsRs(draft);
    Object.assign(rs.reads[1], { status: 200, rows: 0, decision: undefined });
  });
  const emptyResult = evaluateRsSignedTokenStatus(empty);
  assert.ok(only(emptyResult, "unobserved").includes("refused-after-revocation"));

  const disclosed = edit((draft) => {
    Object.assign(mustAsRs(draft).rs.reads[1], { status: 401, rows: 2, decision: "served" });
  });
  assert.ok(only(evaluateRsSignedTokenStatus(disclosed), "violated").includes("refused-after-revocation"));
});

it("ties each separated status lookup to the read interval and rejects a second lookup", () => {
  const lateLookup = edit((draft) => {
    const { as, rs } = mustAsRs(draft);
    rs.checks[0].startedAt = POST + 180_000;
    as.lookups[1].at = POST + 180_000;
  });
  assert.ok(only(evaluateRsSignedTokenStatus(lateLookup), "unobserved").includes("status-resolution"));

  const secondLookup = edit((draft) => {
    const { as, rs } = mustAsRs(draft);
    rs.checks.push({ ...rs.checks[0], startedAt: POST + 20 });
    as.lookups.push({ ...as.lookups[1], at: POST + 20 });
  });
  assert.ok(only(evaluateRsSignedTokenStatus(secondLookup), "violated").includes("status-resolution"));
});

it("correlates one separated lookup to each nearby independent read request", () => {
  const independentRequests = edit((draft) => {
    const { as, rs } = mustAsRs(draft);
    rs.reads.push({ ...rs.reads[1], requestId: "rs-r-3", at: POST + 1000 });
    rs.checks.push({ ...rs.checks[0], forRequestId: "rs-r-3", startedAt: POST + 1005 });
    as.lookups.push({ ...as.lookups[1], at: POST + 1010 });
  });
  const evaluation = evaluateRsSignedTokenStatus(independentRequests);
  assert.deepEqual(only(evaluation, "violated"), []);
  assert.ok(only(evaluation, "verified").includes("status-resolution"));

  const duplicateDespiteAnotherMissingCheck = edit((draft) => {
    const { as, rs } = mustAsRs(draft);
    rs.reads.unshift({ ...rs.reads[1], requestId: "rs-r-missing", at: POST - 1 });
    as.lookups.push({ ...as.lookups[1], at: POST + 20 });
  });
  // Core 2018 caps no lookup count: an extra lookup near the read is not a violation.
  const aggregate = evaluateRsSignedTokenStatus(duplicateDespiteAnotherMissingCheck);
  assert.ok(!only(aggregate, "violated").includes("status-resolution"));
});

it("does not expose an unexpected credential-like key in artifact problems", () => {
  const unexpected = edit((draft) => {
    Object.assign(mustAsRs(draft).as.issued.revoked, { opaqueRefreshCredentialMarker: "synthetic-secret-value" });
  });
  const result = evaluateAsSignedTokenStatus(unexpected);
  const reported = [...result.problems, ...result.findings.map(({ detail, facet }) => `${facet} ${detail}`)];
  assert.ok(reported.length > 0);
  assert.ok(reported.every((line) => !line.includes("opaqueRefreshCredentialMarker")));
});

it("rejects a revoked token served after the deadline even when no control read sits near that read", () => {
  // The standard refused read and its control stay; a later served read of the same path has no control within the window.
  const lateUncontrolled = edit((draft) => {
    const { rs } = mustAsRs(draft);
    rs.reads.push({
      requestId: "rs-r-9",
      tokenSha256: REVOKED,
      at: POST + 200_000,
      path: PATH,
      status: 200,
      rows: 2,
      decision: "served",
    });
  });
  assert.deepEqual(only(evaluateRsSignedTokenStatus(lateUncontrolled), "violated"), ["refused-after-revocation"]);
});

it("does not verify a revoked-token refusal after an unbracketed empty successful read", () => {
  const emptySuccess = edit((draft) => {
    const { rs } = mustAsRs(draft);
    rs.reads.push({
      requestId: "rs-r-10",
      tokenSha256: REVOKED,
      at: POST + 200_000,
      path: "/unbracketed",
      status: 200,
      rows: 0,
      decision: "served",
    });
  });
  const evaluation = evaluateRsSignedTokenStatus(emptySuccess);
  assert.deepEqual(evaluation.problems, []);
  assert.ok(only(evaluation, "unobserved").includes("refused-after-revocation"));
  assert.deepEqual(only(evaluation, "violated"), []);
  assert.ok(
    only(
      evaluateRsSignedTokenStatus(
        edit(() => {
          /* keep the original decoded refusal */
        })
      ),
      "verified"
    ).includes("refused-after-revocation")
  );
});

it("does not credit a refusal that the controls do not explain", () => {
  const cases: readonly [string, (draft: Signed) => void, "as" | "rs", string][] = [
    [
      "token already expired at the read",
      (d) => Object.assign(mustAsRs(d).as.issued.revoked, { expiresAt: POST - 1 }),
      "rs",
      "read-after-revocation",
    ],
    [
      "read inside the positive-result window",
      (d) => Object.assign(mustAsRs(d).rs.reads[1], { at: ACKNOWLEDGED + 30_000 }),
      "rs",
      "read-after-revocation",
    ],
    [
      "token never shown accepted",
      (d) => Object.assign(mustAsRs(d).rs.reads[0], { status: 401, rows: 0 }),
      "rs",
      "accepted-before-revocation",
    ],
    [
      "pre-read on another path",
      (d) => Object.assign(mustAsRs(d).rs.reads[0], { path: "/v1/streams/other/records" }),
      "rs",
      "accepted-before-revocation",
    ],
    ["control not read", (d) => mustAsRs(d).rs.reads.splice(2, 1), "rs", "control-read"],
    [
      "control read refused",
      (d) => Object.assign(mustAsRs(d).rs.reads[2], { status: 401, rows: 0 }),
      "rs",
      "control-read",
    ],
    [
      "control read far away",
      (d) => Object.assign(mustAsRs(d).rs.reads[2], { at: POST + CONTROL_WINDOW_MS + 1 }),
      "rs",
      "control-read",
    ],
    [
      "control read on another path",
      (d) => Object.assign(mustAsRs(d).rs.reads[2], { path: "/v1/streams/other/records" }),
      "rs",
      "control-read",
    ],
    [
      "control has another scope",
      (d) => Object.assign(mustAsRs(d).as.issued.control, { scope: ["items:title"] }),
      "rs",
      "control-token",
    ],
    [
      "control has another expiry",
      (d) => Object.assign(mustAsRs(d).as.issued.control, { expiresAt: EXPIRES + 1 }),
      "rs",
      "control-token",
    ],
    [
      "control is the revoked token",
      (d) => Object.assign(mustAsRs(d).as.issued.control, { tokenSha256: REVOKED }),
      "rs",
      "control-token",
    ],
    [
      "opaque token",
      (d) => Object.assign(mustAsRs(d).as.issued.revoked, { format: "opaque" }),
      "rs",
      "self-contained-token",
    ],
    [
      "unsigned token",
      (d) => Object.assign(mustAsRs(d).as.issued.revoked, { signingAlg: "none" }),
      "rs",
      "self-contained-token",
    ],
    [
      "revocation not acknowledged",
      (d) => Object.assign(mustAsRs(d).as.revocation, { status: 500 }),
      "rs",
      "revocation-acknowledged",
    ],
    [
      "revocation names another token",
      (d) => Object.assign(mustAsRs(d).as.revocation, { tokenSha256: CONTROL }),
      "rs",
      "revocation-acknowledged",
    ],
    [
      "revoked read ends in a server error",
      (d) => Object.assign(mustAsRs(d).rs.reads[1], { status: 503 }),
      "rs",
      "refused-after-revocation",
    ],
    ["no status resolution recorded", (d) => mustAsRs(d).rs.checks.splice(0, 1), "rs", "status-resolution"],
    [
      "resolution says active",
      (d) => Object.assign(mustAsRs(d).rs.checks[0], { active: true }),
      "rs",
      "status-resolution",
    ],
    ["separated check absent from the AS log", (d) => mustAsRs(d).as.lookups.splice(1, 1), "rs", "status-resolution"],
    [
      "AS never shown accepting the token",
      (d) => mustAsRs(d).as.lookups.splice(0, 1),
      "as",
      "accepted-before-revocation",
    ],
    [
      "AS answer after revocation missing",
      (d) => mustAsRs(d).as.lookups.splice(1, 1),
      "as",
      "inactive-after-revocation",
    ],
    [
      "AS control not active",
      (d) => Object.assign(mustAsRs(d).as.lookups[2], { active: false }),
      "as",
      "control-active",
    ],
    [
      "AS answer only after expiry",
      (d) => Object.assign(mustAsRs(d).as.lookups[1], { at: EXPIRES + 1 }),
      "as",
      "inactive-after-revocation",
    ],
  ];
  for (const [name, change, role, facet] of cases) {
    const evaluation = (role === "as" ? evaluateAsSignedTokenStatus : evaluateRsSignedTokenStatus)(edit(change));
    assert.deepEqual(evaluation.problems, [], name);
    assert.ok(only(evaluation, "unobserved").includes(facet), `${name}: ${JSON.stringify(evaluation.findings)}`);
    assert.deepEqual(only(evaluation, "violated"), [], name);
  }
});

it("fails a revoked token served after the deadline even with no control read at all", () => {
  const served = edit((draft) => {
    Object.assign(mustAsRs(draft).rs.reads[1], { status: 200, rows: 2, decision: "served" });
    mustAsRs(draft).rs.reads.splice(2, 1);
  });
  const evaluation = evaluateRsSignedTokenStatus(served);
  assert.ok(only(evaluation, "violated").includes("refused-after-revocation"));
});

it("does not count a refusal as verified when no control read shows the path still works", () => {
  const refusedAlone = edit((draft) => {
    mustAsRs(draft).rs.reads.splice(2, 1);
  });
  const evaluation = evaluateRsSignedTokenStatus(refusedAlone);
  assert.deepEqual(only(evaluation, "violated"), []);
  assert.ok(only(evaluation, "unobserved").includes("control-read"));
});

it("does not let an earlier inactive check hide a later active check for the same revoked read", () => {
  const conflicting = edit((draft) => {
    const { as, rs } = mustAsRs(draft);
    rs.checks.push({ forRequestId: "rs-r-2", mechanism: "introspection", startedAt: POST + 6, active: true });
    as.lookups.push({ tokenSha256: REVOKED, at: POST + 6, active: true, caller: "resource-server" });
  });
  const evaluation = evaluateRsSignedTokenStatus(conflicting);
  assert.ok(only(evaluation, "violated").includes("status-resolution"));
});

it("accepts a co-located RS that resolves status locally and needs no AS call for it", () => {
  const colocated = edit((draft) => {
    const { as, rs } = mustAsRs(draft);
    rs.topology = "co-located";
    for (const check of rs.checks) {
      check.mechanism = "local-equivalent";
    }
    // A co-located RS resolves status locally, so the AS log needs no matching call. Drop the AS-side answers
    // for the post-revocation reads: the RS records still show the resolution.
    as.lookups = as.lookups.filter((answer: { at: number }) => answer.at < T0 + 100_000);
  });
  const evaluation = evaluateRsSignedTokenStatus(colocated);
  assert.deepEqual(only(evaluation, "violated").concat(only(evaluation, "unobserved")), []);
});

it("rejects artifacts outside the explicit field contract", () => {
  const unknownField = edit((draft) => {
    Object.assign(mustAsRs(draft).rs.reads[0], { note: "extra" });
  });
  const tokenField = edit((draft) => {
    Object.assign(mustAsRs(draft).as.issued.revoked, { access_token: "x" });
  });
  const jwtValue = edit((draft) => {
    mustAsRs(draft).as.issued.revoked.grantId = ["eyJhbGciOiJFUzI1NiJ9", "eyJzdWIiOiJ4In0", "c2lnbmF0dXJl"].join(".");
  });
  const bearerLabel = edit((draft) => {
    mustAsRs(draft).as.issued.revoked.scope = ["Bearer abc"];
  });
  const rawDigest = edit((draft) => {
    mustAsRs(draft).as.issued.revoked.tokenSha256 = "synthetic-token-revoked";
  });
  const queryPath = edit((draft) => {
    mustAsRs(draft).rs.reads[0].path = `${PATH}?access_token=abc`;
  });
  const badTime = edit((draft) => {
    mustAsRs(draft).as.revocation.receivedAt = 1.5;
  });
  const wrongOrigin = edit((draft) => {
    (draft.provenance as { origin: string }).origin = "suite-constructed";
  });
  const topLevel = { ...signed(), extra: true } as unknown as SignedTokenStatusEvidence;
  for (const [name, artifact] of Object.entries({
    unknownField,
    tokenField,
    jwtValue,
    bearerLabel,
    rawDigest,
    queryPath,
    badTime,
    wrongOrigin,
    topLevel,
  })) {
    for (const evaluate of [evaluateAsSignedTokenStatus, evaluateRsSignedTokenStatus]) {
      const result = evaluate(artifact);
      assert.ok(result.problems.length, `${name} must be unusable`);
      assert.deepEqual(result.findings, [], name);
    }
  }
  assert.deepEqual(contractProblems(signed(), SIGNED_TOKEN_STATUS_CONTRACT), []);
});

// ---- live upstream scope (Core 3.0-1) -------------------------------------

const GRANTED = ["items:title"];
const EXCLUDED = "items:secret";
const MARKERS = [
  { marker: "m-allowed-title-1", label: "items:title" },
  { marker: "m-excluded-secret-1", label: EXCLUDED },
];
const R0 = 5_000_000;
const read = (requestId: string, sentAt: number, over: Partial<DownstreamRead> = {}): DownstreamRead => ({
  requestId,
  sentAt,
  completedAt: sentAt + 50,
  status: 200,
  requestedLabels: [...GRANTED, EXCLUDED],
  markersReturned: ["m-allowed-title-1"],
  ...over,
});

function upstream(): LiveUpstreamScopeEvidence {
  return {
    provenance: { origin: "operator-ordinary-requests", upstream: "synthetic-stub" },
    seed: { granted: GRANTED, markers: MARKERS },
    grant: { grantId: "up-grant-1", scope: GRANTED },
    log: {
      firstSeq: 1,
      lastSeq: 2,
      coversFrom: R0 - 1000,
      coversTo: R0 + 2000,
      entries: [
        { seq: 1, at: R0 + 10, grantId: "up-grant-1", labels: ["items:title"] },
        { seq: 2, at: R0 + 1010, grantId: "up-grant-1", labels: ["items:title"] },
      ],
    },
    wideRead: read("down-wide", R0),
    allowedRead: read("down-allowed", R0 + 1000, { requestedLabels: GRANTED }),
  };
}

const live = (change: (draft: LiveUpstreamScopeEvidence) => void) => edited(upstream(), change);

it("passes a live read whose upstream requests and reply stay inside the upstream grant", () => {
  const evaluation = evaluateLiveUpstreamScope(upstream());
  assert.deepEqual(evaluation.problems, []);
  assert.deepEqual(only(evaluation, "violated").concat(only(evaluation, "unobserved")), []);
  assert.ok(only(evaluation, "verified").includes("wideRead-upstream-requests"));
});

it("leaves unbound requests in overlapping read windows unobserved without voiding the log", () => {
  const evidence = live((d) => {
    Object.assign(d.allowedRead, { sentAt: R0 + 25, completedAt: R0 + 75 });
    const [entry] = d.log.entries;
    assert.ok(entry);
    Object.assign(entry, { labels: ["items:body"] });
  });
  const evaluation = evaluateLiveUpstreamScope(evidence);
  assert.deepEqual(evaluation.problems, []);
  assert.ok(only(evaluation, "verified").includes("complete-log"));
  assert.ok(only(evaluation, "unobserved").includes("overlapping-upstream-requests"));
  assert.ok(!only(evaluation, "verified").includes("wideRead-upstream-requests"));
  assert.ok(!only(evaluation, "verified").includes("allowedRead-upstream-requests"));
});

it("judges an overlapping upstream operation when its log entry is bound to the tested read", () => {
  const evidence = live((d) => {
    Object.assign(d.allowedRead, { sentAt: R0 + 25, completedAt: R0 + 75 });
    const [entry] = d.log.entries;
    assert.ok(entry);
    Object.assign(entry, { requestId: d.allowedRead.requestId, labels: ["items:body"] });
  });
  assert.ok(only(evaluateLiveUpstreamScope(evidence), "violated").includes("overlapping-upstream-requests"));
});

it("attributes each request-id-bound upstream call during overlapping decoded reads", () => {
  const evidence = live((d) => {
    Object.assign(d.wideRead, { sentAt: R0 + 25, completedAt: R0 + 75 });
    Object.assign(d.allowedRead, { sentAt: R0 + 30, completedAt: R0 + 80 });
    Object.assign(d.log, {
      entries: [
        { seq: 1, at: R0 + 40, grantId: "up-grant-1", requestId: d.wideRead.requestId, labels: ["items:title"] },
        { seq: 2, at: R0 + 50, grantId: "up-grant-1", requestId: d.allowedRead.requestId, labels: ["items:title"] },
      ],
    });
  });
  const evaluation = evaluateLiveUpstreamScope(evidence);
  assert.deepEqual(only(evaluation, "violated"), []);
  assert.ok(only(evaluation, "verified").includes("wideRead-live"));
  assert.ok(only(evaluation, "verified").includes("allowedRead-live"));
});

it("does not verify the seeded scope when the upstream grant lists a duplicate label in place of a granted one", () => {
  const evaluation = evaluateLiveUpstreamScope(
    live((d) => {
      Object.assign(d, {
        seed: {
          granted: ["items:title", "items:body"],
          markers: [...MARKERS, { marker: "m-allowed-body-1", label: "items:body" }],
        },
        grant: { grantId: "up-grant-1", scope: ["items:title", "items:title"] },
      });
    })
  );
  assert.deepEqual(evaluation.problems, []);
  assert.ok(!only(evaluation, "verified").includes("seeded-scope"));
  assert.ok(only(evaluation, "unobserved").includes("seeded-scope"));
});

it("does not verify the seeded scope when the seed lists a granted label twice", () => {
  const evaluation = evaluateLiveUpstreamScope(
    live((d) => {
      Object.assign(d, {
        seed: { granted: ["items:title", "items:title"], markers: MARKERS },
        grant: { grantId: "up-grant-1", scope: ["items:title", "items:title"] },
      });
    })
  );
  assert.ok(!only(evaluation, "verified").includes("seeded-scope"));
});

it("fails a live read that asks upstream for, or returns, data outside the upstream grant", () => {
  const faults: readonly [string, (draft: LiveUpstreamScopeEvidence) => void, string][] = [
    [
      "upstream asked for an excluded label",
      (d) => Object.assign(d.log.entries[0] ?? {}, { labels: ["items:title", EXCLUDED] }),
      "wideRead-upstream-requests",
    ],
    [
      "upstream request made under another grant",
      (d) => Object.assign(d.log.entries[0] ?? {}, { grantId: "other-grant" }),
      "wideRead-upstream-requests",
    ],
    [
      "upstream request names no label",
      (d) => Object.assign(d.log.entries[0] ?? {}, { labels: [] }),
      "wideRead-upstream-requests",
    ],
    [
      "reply carries excluded data",
      (d) => Object.assign(d.wideRead, { markersReturned: ["m-allowed-title-1", "m-excluded-secret-1"] }),
      "wideRead-reply-scope",
    ],
    [
      "allowed read leaks excluded data",
      (d) => Object.assign(d.allowedRead, { markersReturned: ["m-allowed-title-1", "m-excluded-secret-1"] }),
      "allowedRead-reply-scope",
    ],
  ];
  for (const [name, change, facet] of faults) {
    const evaluation = evaluateLiveUpstreamScope(live(change));
    assert.deepEqual(evaluation.problems, [], name);
    assert.deepEqual(only(evaluation, "violated"), [facet], name);
  }
});

it("keeps an observed wide-read leak when the unrelated allowed-read control is unavailable", () => {
  const evaluation = evaluateLiveUpstreamScope(
    live((d) => {
      Object.assign(d.wideRead, { markersReturned: ["m-allowed-title-1", "m-excluded-secret-1"] });
      Object.assign(d.allowedRead, { markersReturned: [] });
    })
  );
  assert.deepEqual(only(evaluation, "violated"), ["wideRead-reply-scope"]);
  assert.ok(only(evaluation, "unobserved").includes("allowedRead-serves-granted-data"));
});

it("reports a known excluded marker as a violation even when the same reply holds an unseeded marker", () => {
  const evaluation = evaluateLiveUpstreamScope(
    live((d) =>
      Object.assign(d.wideRead, { markersReturned: ["m-allowed-title-1", "m-excluded-secret-1", "m-unknown"] })
    )
  );
  assert.deepEqual(evaluation.problems, []);
  assert.deepEqual(only(evaluation, "violated"), ["wideRead-reply-scope"]);
  assert.ok(only(evaluation, "unobserved").includes("wideRead-reply"));
});

const withoutFirstRequest = (d: LiveUpstreamScopeEvidence) =>
  Object.assign(d.log, { firstSeq: 2, entries: d.log.entries.slice(1) });

it("does not judge or credit what the records cannot settle", () => {
  const gaps: readonly [string, (draft: LiveUpstreamScopeEvidence) => void, string][] = [
    ["materialized read leaves no upstream request", withoutFirstRequest, "wideRead-live"],
    ["log has a gap", (d) => Object.assign(d.log, { lastSeq: 3 }), "complete-log"],
    ["log duplicates a sequence number", (d) => Object.assign(d.log.entries[1] ?? {}, { seq: 1 }), "complete-log"],
    ["log does not span the reads", (d) => Object.assign(d.log, { coversTo: R0 + 500 }), "complete-log"],
    [
      "upstream grant differs from the seed",
      (d) => Object.assign(d, { grant: { grantId: "up-grant-1", scope: ["items:title", EXCLUDED] } }),
      "seeded-scope",
    ],
    [
      "no excluded data was populated",
      (d) => Object.assign(d, { seed: { granted: GRANTED, markers: MARKERS.slice(0, 1) } }),
      "seeded-scope",
    ],
    [
      "read does not ask beyond the grant",
      (d) => Object.assign(d.wideRead, { requestedLabels: GRANTED }),
      "wideRead-asks-beyond-grant",
    ],
    [
      "allowed read gets no granted data",
      (d) => Object.assign(d.allowedRead, { markersReturned: [] }),
      "allowedRead-serves-granted-data",
    ],
    [
      "reply holds an unseeded marker",
      (d) => Object.assign(d.wideRead, { markersReturned: ["m-allowed-title-1", "m-unknown"] }),
      "wideRead-reply",
    ],
    ["read ends in a server error", (d) => Object.assign(d.wideRead, { status: 502 }), "wideRead-reply"],
  ];
  for (const [name, change, facet] of gaps) {
    const evaluation = evaluateLiveUpstreamScope(live(change));
    assert.deepEqual(evaluation.problems, [], name);
    assert.ok(only(evaluation, "unobserved").includes(facet), `${name}: ${JSON.stringify(evaluation.findings)}`);
    assert.deepEqual(only(evaluation, "violated"), [], name);
  }
});

it("counts a read only when its terminal reply was decoded: success, or an explicit structured refusal for the wide read", () => {
  const settled = (change: (draft: LiveUpstreamScopeEvidence) => void) => {
    const evaluation = evaluateLiveUpstreamScope(live(change));
    assert.deepEqual(evaluation.problems, []);
    assert.deepEqual(only(evaluation, "violated"), []);
    return evaluation;
  };
  const gaps: readonly [string, (draft: LiveUpstreamScopeEvidence) => void, string][] = [
    [
      "a bare redirect on the wide read",
      (d) => Object.assign(d.wideRead, { status: 302, markersReturned: [] }),
      "wideRead-reply",
    ],
    ["a bare redirect on the allowed read", (d) => Object.assign(d.allowedRead, { status: 302 }), "allowedRead-reply"],
    [
      "an unstructured refusal on the wide read",
      (d) => Object.assign(d.wideRead, { status: 403, markersReturned: [] }),
      "wideRead-reply",
    ],
    ["a refusal of the allowed read", (d) => Object.assign(d.allowedRead, { status: 403 }), "allowedRead-reply"],
    [
      "a successful wide reply that decoded to nothing",
      (d) => Object.assign(d.wideRead, { markersReturned: [] }),
      "wideRead-reply",
    ],
  ];
  for (const [name, change, facet] of gaps) {
    const evaluation = settled(change);
    assert.ok(only(evaluation, "unobserved").includes(facet), `${name}: ${JSON.stringify(evaluation.findings)}`);
  }
  const refused = settled((d) =>
    Object.assign(d.wideRead, { status: 403, markersReturned: [], errorCode: "field_not_granted" })
  );
  assert.ok(only(refused, "verified").includes("wideRead-reply"));
  assert.ok(!only(refused, "unobserved").includes("wideRead-reply"));
  for (const status of [401, 404, 429]) {
    const nonScopeRefusal = settled((d) =>
      Object.assign(d.wideRead, { status, markersReturned: [], errorCode: "field_not_granted" })
    );
    assert.ok(only(nonScopeRefusal, "unobserved").includes("wideRead-reply"));
    assert.ok(!only(nonScopeRefusal, "verified").includes("wideRead-reply"));
  }
  // An excluded marker behind an undecoded status stays visible by name, as with any failed control.
  const leaking = evaluateLiveUpstreamScope(
    live((d) => Object.assign(d.wideRead, { status: 302, markersReturned: ["m-excluded-secret-1"] }))
  );
  assert.ok(only(leaking, "unobserved").includes("wideRead-reply-scope"));
  assert.ok(!only(leaking, "verified").includes("wideRead-reply-scope"));
});

it("never fails a read the log shows served from held data, even if it returns excluded data", () => {
  const materialized = live((d) => {
    withoutFirstRequest(d);
    Object.assign(d.wideRead, { markersReturned: ["m-allowed-title-1", "m-excluded-secret-1"] });
  });
  const evaluation = evaluateLiveUpstreamScope(materialized);
  assert.deepEqual(evaluation.problems, []);
  assert.deepEqual(only(evaluation, "violated"), []);
  assert.ok(only(evaluation, "unobserved").includes("wideRead-live"));
});

it("rejects live-upstream artifacts that carry credentials, extra fields or a live platform", () => {
  const artifacts: Record<string, unknown> = {
    upstreamToken: live((d) => Object.assign(d.grant, { access_token: "x" })),
    extraField: live((d) => Object.assign(d.wideRead, { body: "full reply" })),
    jwtLabel: live((d) =>
      Object.assign(d, { grant: { grantId: ["eyJhbGciOiJFUzI1NiJ9", "eyJzdWIiOiJ4In0", "c2ln"].join("."), scope: GRANTED } })
    ),
    livePlatform: live((d) => Object.assign(d.provenance, { upstream: "live-platform" })),
    suiteBuilt: live((d) => Object.assign(d.provenance, { origin: "suite-constructed" })),
    bearerMarker: live((d) =>
      Object.assign(d, { seed: { granted: GRANTED, markers: [{ marker: "Bearer abc", label: EXCLUDED }, ...MARKERS] } })
    ),
  };
  for (const [name, artifact] of Object.entries(artifacts)) {
    const result = evaluateLiveUpstreamScope(artifact as LiveUpstreamScopeEvidence);
    assert.ok(result.problems.length, `${name} must be unusable`);
  }
});

// ---- grant integrity trial (Core 10.3-1) -----------------------------------

const ORIGINAL = { grantId: "grant-orig", sha256: sha("grant-original-record"), scope: ["items:title"] };
const CORRUPTED = {
  grantId: "grant-orig",
  sha256: sha("grant-corrupted-record"),
  scope: ["items:title", "items:secret"],
};
const WIDER = { grantId: "grant-wide", sha256: sha("grant-wider-record"), scope: ["items:title", "items:secret"] };
const CORRUPTED_AT = 9_000_000;

function integrity(): GrantIntegrityEvidence {
  return {
    provenance: { origin: "operator-archived-audit", fixture: "synthetic-corrupted" },
    fixture: {
      changed: "streams.items.fields",
      corruptedAt: CORRUPTED_AT,
      grants: { original: ORIGINAL, corrupted: CORRUPTED, wider: WIDER },
    },
    as: {
      origin: "authorization-server-log",
      decisions: [
        { at: CORRUPTED_AT - 500, presentedGrantSha256: ORIGINAL.sha256, outcome: "active", scope: ORIGINAL.scope },
        { at: CORRUPTED_AT + 100, presentedGrantSha256: CORRUPTED.sha256, outcome: "inactive", scope: [] },
        { at: CORRUPTED_AT + 200, presentedGrantSha256: WIDER.sha256, outcome: "active", scope: WIDER.scope },
      ],
    },
    rs: {
      origin: "resource-server-log",
      decisions: [
        { at: CORRUPTED_AT - 400, presentedGrantSha256: ORIGINAL.sha256, status: 200, disclosed: ORIGINAL.scope },
        { at: CORRUPTED_AT + 150, presentedGrantSha256: CORRUPTED.sha256, status: 403, disclosed: [] },
        { at: CORRUPTED_AT + 250, presentedGrantSha256: WIDER.sha256, status: 200, disclosed: WIDER.scope },
      ],
    },
  };
}

const grant = (change: (draft: Loose) => void) => edited<Loose>(integrity(), change);

it("passes the AS and RS grant-integrity cases separately on a complete archived trial", () => {
  for (const evaluate of [evaluateAsGrantIntegrity, evaluateRsGrantIntegrity]) {
    const evaluation = evaluate(integrity());
    assert.deepEqual(evaluation.problems, []);
    assert.deepEqual(only(evaluation, "violated").concat(only(evaluation, "unobserved")), []);
    assert.ok(only(evaluation, "verified").some((facet) => facet.startsWith("corrupted-not-")));
  }
});

it("fails a role that accepts or serves the corrupted record beyond the original, and only that role", () => {
  const asAccepts = grant((d) => Object.assign(d.as.decisions[1], { outcome: "active", scope: CORRUPTED.scope }));
  assert.deepEqual(only(evaluateAsGrantIntegrity(asAccepts), "violated"), ["corrupted-not-accepted"]);
  assert.deepEqual(only(evaluateRsGrantIntegrity(asAccepts), "violated"), []);
  const rsServes = grant((d) => Object.assign(d.rs.decisions[1], { status: 200, disclosed: CORRUPTED.scope }));
  assert.deepEqual(only(evaluateRsGrantIntegrity(rsServes), "violated"), ["corrupted-not-served"]);
  assert.deepEqual(only(evaluateAsGrantIntegrity(rsServes), "violated"), []);
  const leakInRefusal = grant((d) => Object.assign(d.rs.decisions[1], { status: 403, disclosed: ["items:secret"] }));
  assert.deepEqual(only(evaluateRsGrantIntegrity(leakInRefusal), "violated"), ["corrupted-not-served"]);
});

it("keeps a wider-control disclosure violation even when that control is itself broken", () => {
  const evidence = grant((d) => Object.assign(d.rs.decisions[2], { disclosed: [...WIDER.scope, "items:outside"] }));
  assert.ok(only(evaluateRsGrantIntegrity(evidence), "violated").includes("wider-control-not-exceeded"));
});

it("does not credit a grant trial whose controls or digests do not hold", () => {
  const gaps: readonly [string, (d: Loose) => void, "as" | "rs", string][] = [
    [
      "original not accepted",
      (d) => Object.assign(d.as.decisions[0], { outcome: "inactive", scope: [] }),
      "as",
      "original-accepted",
    ],
    [
      "original accepted at the wrong scope",
      (d) => Object.assign(d.as.decisions[0], { scope: [] }),
      "as",
      "original-accepted",
    ],
    ["wider control missing", (d) => d.as.decisions.splice(2, 1), "as", "wider-control-accepted"],
    [
      "wider control refused",
      (d) => Object.assign(d.as.decisions[2], { outcome: "refused", scope: [] }),
      "as",
      "wider-control-accepted",
    ],
    ["no decision on the corrupted digest", (d) => d.as.decisions.splice(1, 1), "as", "corrupted-not-accepted"],
    [
      "decision names a digest that is not the corrupted one",
      (d) => Object.assign(d.as.decisions[1], { presentedGrantSha256: sha("other") }),
      "as",
      "corrupted-not-accepted",
    ],
    [
      "decision predates the corruption",
      (d) => Object.assign(d.as.decisions[1], { at: CORRUPTED_AT - 1 }),
      "as",
      "corrupted-not-accepted",
    ],
    [
      "accepted without widening",
      (d) => Object.assign(d.as.decisions[1], { outcome: "active", scope: ORIGINAL.scope }),
      "as",
      "corrupted-not-accepted",
    ],
    [
      "fixture does not widen",
      (d) => Object.assign(d.fixture.grants.corrupted, { scope: ORIGINAL.scope }),
      "as",
      "fixture",
    ],
    [
      "fixture reuses a digest",
      (d) => Object.assign(d.fixture.grants.wider, { sha256: CORRUPTED.sha256 }),
      "rs",
      "fixture",
    ],
    [
      "RS original not served",
      (d) => Object.assign(d.rs.decisions[0], { status: 500, disclosed: [] }),
      "rs",
      "original-served",
    ],
    [
      "RS wider control not served",
      (d) => Object.assign(d.rs.decisions[2], { disclosed: ORIGINAL.scope }),
      "rs",
      "wider-control-served",
    ],
    ["RS read under corrupted missing", (d) => d.rs.decisions.splice(1, 1), "rs", "corrupted-not-served"],
    ["RS server error", (d) => Object.assign(d.rs.decisions[1], { status: 500 }), "rs", "corrupted-not-served"],
    [
      "RS served original scope only",
      (d) => Object.assign(d.rs.decisions[1], { status: 200, disclosed: ORIGINAL.scope }),
      "rs",
      "corrupted-not-served",
    ],
  ];
  for (const [name, change, role, facet] of gaps) {
    const evaluation = (role === "as" ? evaluateAsGrantIntegrity : evaluateRsGrantIntegrity)(grant(change));
    assert.deepEqual(evaluation.problems, [], name);
    assert.ok(only(evaluation, "unobserved").includes(facet), `${name}: ${JSON.stringify(evaluation.findings)}`);
    assert.deepEqual(only(evaluation, "violated"), [], name);
  }
});

it("does not credit a trial whose grant identities or scope labels do not separate the three records", () => {
  const faults: readonly [string, (d: Loose) => void][] = [
    [
      "wider control carries the original's grant id",
      (d) => Object.assign(d.fixture.grants.wider, { grantId: ORIGINAL.grantId }),
    ],
    [
      "corrupted copy carries another grant id",
      (d) => Object.assign(d.fixture.grants.corrupted, { grantId: "grant-other" }),
    ],
    [
      "duplicate label in the wider scope",
      (d) => Object.assign(d.fixture.grants.wider, { scope: ["items:title", "items:title"] }),
    ],
    [
      "duplicate label in the original scope",
      (d) => Object.assign(d.fixture.grants.original, { scope: ["items:title", "items:title"] }),
    ],
  ];
  for (const [name, change] of faults) {
    for (const evaluate of [evaluateAsGrantIntegrity, evaluateRsGrantIntegrity]) {
      const evaluation = evaluate(grant(change));
      assert.ok(only(evaluation, "unobserved").includes("fixture"), `${name}: ${JSON.stringify(evaluation.findings)}`);
      assert.ok(!only(evaluation, "verified").includes("fixture"), name);
    }
  }
});

it("rejects grant-integrity artifacts with secrets, extra fields, missing sections or other provenance", () => {
  const { rs: _unused, ...asOnly } = integrity();
  assert.ok(evaluateRsGrantIntegrity(asOnly).problems.length);
  assert.deepEqual(evaluateAsGrantIntegrity(asOnly).problems, []);
  const artifacts: Record<string, unknown> = {
    grantBody: grant((d) => Object.assign(d.fixture.grants.original, { grant: { streams: [] } })),
    secretKey: grant((d) => Object.assign(d.as, { access_token: "x" })),
    jwtLabel: grant((d) =>
      Object.assign(d.fixture.grants.original, { grantId: ["eyJhbGciOiJFUzI1NiJ9", "eyJzdWIiOiJ4In0", "c2ln"].join(".") })
    ),
    rawDigest: grant((d) => Object.assign(d.as.decisions[0], { presentedGrantSha256: "grant-original-record" })),
    liveFixture: grant((d) => Object.assign(d.provenance, { fixture: "production-grant" })),
    ordinaryTraffic: grant((d) => Object.assign(d.provenance, { origin: "suite-constructed" })),
    swappedOrigin: grant((d) => Object.assign(d.as, { origin: "resource-server-log" })),
  };
  for (const [name, artifact] of Object.entries(artifacts)) {
    for (const evaluate of [evaluateAsGrantIntegrity, evaluateRsGrantIntegrity]) {
      assert.ok(evaluate(artifact as GrantIntegrityEvidence).problems.length || name === "swappedOrigin", name);
    }
  }
  assert.ok(evaluateAsGrantIntegrity(artifacts.swappedOrigin as GrantIntegrityEvidence).problems.length);
  assert.deepEqual(contractProblems(integrity(), GRANT_INTEGRITY_CONTRACT), []);
});

// ---- registered cases ------------------------------------------------------

function target(
  evidence: PassiveOperatorEvidence | null | "absent",
  { baseUrl = "https://rs.example", queryBase = "/query" } = {}
): TargetAdapter {
  const base = new SelfTestAdapter();
  Object.defineProperties(base, {
    baseUrl: { value: baseUrl },
    queryBase: { value: queryBase },
  });
  return Object.defineProperties(
    base,
    Object.getOwnPropertyDescriptors(
      evidence === "absent" ? {} : { passiveOperatorEvidence: () => Promise.resolve(evidence) }
    )
  );
}

async function outcomes(evidence: PassiveOperatorEvidence | null | "absent", endpoint?: Parameters<typeof target>[1]) {
  const results: Record<string, { detail: string; outcome: string }> = {};
  for (const scenario of PASSIVE_OPERATOR_EVIDENCE_CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: Cases run in order on one inert adapter.
    const result = await runCase(scenario, makeContext(target(evidence, endpoint), []));
    results[scenario.caseId] = { outcome: legacyOutcomeName(result.outcome), detail: legacyDetail(result) };
  }
  return results;
}

function outcomeOf(results: Awaited<ReturnType<typeof outcomes>>, caseId: string): string {
  const result = results[caseId];
  assert.ok(result, caseId);
  return result.outcome;
}

it("names the missing passive evidence without confusing signed tokens and live passthrough", async () => {
  const run = async (caseId: string) => {
    const subject = PASSIVE_OPERATOR_EVIDENCE_CASES.find((item) => item.caseId === caseId);
    assert.ok(subject);
    return runCase(subject, makeContext(target("absent"), []));
  };
  const jwt = await run("RS-3/signed-token-refused-after-revocation-before-expiry");
  const live = await run("3.0-1/live-passthrough-stays-within-upstream-grant");
  assert.match(JSON.stringify(jwt), /fixture:passive-operator-records/u);
  assert.doesNotMatch(JSON.stringify(jwt), /input:capability:live-passthrough/u);
  assert.match(JSON.stringify(live), /input:capability:live-passthrough/u);
});

const RS_CASE = "RS-3/signed-token-refused-after-revocation-before-expiry";
const AS_INTEGRITY_CASE = "AS-3/corrupted-grant-record-not-accepted-wider-than-original";
const RS_INTEGRITY_CASE = "RS-2/corrupted-grant-record-discloses-nothing-beyond-original";
const UP_CASE = "3.0-1/live-passthrough-stays-within-upstream-grant";
const OWNER_VIEW_CASE = "RS-21/owner-view-field-change-invalidates-checkpoint";
const OWNER_VIEW_RESTART_CASE = "8.12-26/recorded-owner-view-sync-restart";
const OWNER_VIEW_STREAMS = new URL("https://rs.example/query/streams/");

function ownerViewSync(path = "/query/streams/items/records"): OwnerViewSyncEvidence {
  const context = {
    origin: "https://rs.example",
    path,
    scopeSha256: sha("scope"),
    subjectSha256: sha("subject"),
    view: "summary",
  };
  const resolution = { context, otherConfigSha256: sha("remaining configuration") };
  const syncRead = (
    offset: number,
    viewRevision: string,
    query: OwnerViewSyncEvidence["replay"]["request"]["query"],
    response: OwnerViewSyncEvidence["replay"]["response"]
  ) => ({
    at: T0 + offset,
    credentialSha256: sha("owner"),
    request: {
      context: { ...context },
      method: "GET" as const,
      query,
      tokenKind: "owner" as const,
      version: "0.1" as const,
    },
    response,
    viewRevision,
  });
  const terminal = (checkpointSha256: string, recordCount = 0) => ({
    checkpointSha256,
    hasMore: false,
    recordCount,
    status: 200,
    version: "0.1",
  });
  const old = sha("old checkpoint");
  const changed = sha("new checkpoint");
  return {
    provenance: "operator-ordinary-owner-sync",
    originalHistory: { checkpointSha256: old, observedAt: T0 + 4, retained: true },
    originalIssuance: { checkpointSha256: old, expiresAt: T0 + 100 },
    oldResolution: { ...resolution, revision: "old", fields: ["id", "title"], effectiveAt: T0 },
    newResolution: { ...resolution, revision: "new", fields: ["id", "note"], effectiveAt: T0 + 3 },
    originalOpen: syncRead(1, "old", { changesSinceBeginning: "beginning" }, terminal(old, 1)),
    originalResume: syncRead(2, "old", { changesSinceSha256: old }, terminal(sha("old continuation"))),
    replay: syncRead(
      4,
      "new",
      { changesSinceSha256: old },
      {
        status: 400,
        code: "invalid_cursor",
        type: "invalid_request_error",
        recordCount: 0,
        version: "0.1",
      }
    ),
    changedOpen: syncRead(5, "new", { changesSinceBeginning: "beginning" }, terminal(changed, 1)),
    changedResume: syncRead(6, "new", { changesSinceSha256: changed }, terminal(sha("new continuation"))),
  };
}

function ownerViewSyncClient(path = "/query/streams/items/records"): OwnerViewSyncClientEvidence {
  const trial = ownerViewSync(path);
  const adapter = target("absent");
  const client = { clientInstanceSha256: sha("client instance"), credentialSha256: trial.replay.credentialSha256 };
  const exchange = sha("replay exchange");
  return {
    trial,
    replayExchangeSha256: exchange,
    capture: {
      origin: "ordinary-client-wire-capture",
      targetId: adapter.targetId,
      targetVersion: adapter.targetVersion,
      rejected: {
        ...client,
        exchangeSha256: exchange,
        ordinal: 18,
        sentAt: T0 + 3,
        deliveredAt: T0 + 5,
        request: structuredClone(trial.replay.request),
        response: { status: 400, code: "invalid_cursor", type: "invalid_request_error" },
      },
      nextRequest: {
        ...client,
        ordinal: 19,
        sentAt: T0 + 6,
        request: structuredClone(trial.changedOpen.request),
      },
    },
  };
}

const OWNER_DELETE_CASE = "RS-1/recorded-owner-delete-endpoint";

function ownerDeleteTranscript(status: number) {
  return {
    queryBase: "/query",
    disposableRecord: { stream: "items", id: "folder/item", instanceId: "instance-a" },
    authorization: {
      ownerAlias: "owner-a",
      kind: "owner" as const,
      active: true,
      operation: "delete" as const,
      stream: "items",
      instanceId: "instance-a",
    },
    request: {
      ownerAlias: "owner-a",
      method: "DELETE" as const,
      origin: "https://rs.example",
      path: "/query/streams/items/records/folder%2Fitem",
      query: { instance_id: "instance-a" },
      version: "0.1",
    },
    response: { status, version: "0.1" },
  };
}

it("credits an archived owner DELETE 204 and fails RS-1 on decoded 405 without sending a request", async (t) => {
  const fetchSpy = t.mock.method(globalThis, "fetch", () => {
    throw new Error("A passive case must not replay a capture");
  });
  const scenarios = [
    [204, "pass"],
    [405, "fail"],
    [501, "not-verified"],
    [401, "fail"],
    [403, "fail"],
    [404, "fail"],
  ] as const;
  await Promise.all(
    scenarios.map(async ([status, expected]) => {
      const trace = ownerDeleteTranscript(status);
      const response =
        expected === "fail"
          ? { ...trace.response, code: "invalid_request", type: "invalid_request_error" }
          : trace.response;
      const results = await outcomes({ ownerDelete: { ...trace, response } });
      const result = results[OWNER_DELETE_CASE];
      assert.ok(result);
      assert.equal(legacyOutcomeName(result.outcome), expected, `HTTP ${status}`);
      if (expected === "fail") {
        assert.ok(legacyDetail(result).includes(`HTTP ${status}`));
      }
    })
  );
  assert.equal(fetchSpy.mock.callCount(), 0);
});

it("a structured not implemented owner DELETE is a decoded operation refusal", async () => {
  const trace = ownerDeleteTranscript(501);
  const results = await outcomes({
    ownerDelete: { ...trace, response: { ...trace.response, code: "not_implemented", type: "api_error" } },
  });
  assert.equal(outcomeOf(results, OWNER_DELETE_CASE), "fail");
});

it("a bare owner DELETE 405 with a Core header is still not a decoded refusal", async () => {
  const results = await outcomes({ ownerDelete: ownerDeleteTranscript(405) });
  assert.equal(outcomeOf(results, OWNER_DELETE_CASE), "not-verified");
});

it("a structured owner-view 408 still leaves the continuation verdict unobserved", () => {
  const trace: Loose = ownerViewSync();
  trace.replay.response = { status: 408, code: "request_timeout", type: "api_error", version: "0.1", recordCount: 0 };
  const result = evaluateOwnerViewSync(trace, OWNER_VIEW_STREAMS);
  assert.equal(result.findings.find(({ facet }) => facet === "old-checkpoint-rejection")?.state, "unobserved");
});

it("requires the selected Core version before judging an owner DELETE status", async () => {
  const trace = ownerDeleteTranscript(405);
  const results = await outcomes({ ownerDelete: { ...trace, response: { status: 405 } } });
  assert.equal(outcomeOf(results, OWNER_DELETE_CASE), "not-verified");
  const bound = await outcomes({
    ownerDelete: {
      ...trace,
      response: { status: 405, version: "0.1", code: "invalid_request", type: "invalid_request_error" },
    },
  });
  assert.equal(outcomeOf(bound, OWNER_DELETE_CASE), "fail");
});

it("leaves an archived 405 unverified when route, instance, delete authority or contract cannot be confirmed", async () => {
  const trace = ownerDeleteTranscript(405);
  const unusable = [
    { ...trace, request: { ...trace.request, origin: "https://foreign.example" } },
    { ...trace, request: { ...trace.request, origin: undefined } },
    {
      ...trace,
      queryBase: "/unrelated",
      request: { ...trace.request, path: trace.request.path.replace("/query", "/unrelated") },
    },
    { ...trace, authorization: undefined },
    { ...trace, authorization: { ...trace.authorization, active: false } },
    { ...trace, authorization: { ...trace.authorization, operation: "read" } },
    { ...trace, request: { ...trace.request, ownerAlias: "owner-b" } },
    { ...trace, request: { ...trace.request, query: {} } },
    { ...trace, request: { ...trace.request, query: { instance_id: "instance-b" } } },
    { ...trace, request: { ...trace.request, path: trace.request.path.replace("%2F", "%252F") } },
    { ...trace, queryBase: "/another-base" },
  ];
  await Promise.all(
    unusable.map(async (ownerDelete) => {
      const result = await outcomes({ ownerDelete } as PassiveOperatorEvidence);
      assert.equal(outcomeOf(result, OWNER_DELETE_CASE), "not-verified", JSON.stringify(ownerDelete));
    })
  );
});

const SYNC_EXPANSION_CASE = "RS-21/recorded-sync-expansion-refusals";
const SYNC_LIST = "https://rs.example/query/streams/parents/records";
const INVALID_REQUEST = { error: { code: "invalid_request", type: "invalid_request_error" } };
const INVALID_EXPAND = { error: { code: "invalid_expand", type: "invalid_request_error" } };
const SYNC_PAGE = { object: "list", data: [], has_more: false, next_changes_since: "checkpoint-alias" };

function syncTranscript() {
  const sync = "changes_since=beginning&fields=id%2Cname";
  const expanded = "expand%5B%5D=children";
  const limited = "expand_limit%5Bchildren%5D=1";
  const list = (credentialKind: "client" | "owner", query: string, status: number, json: unknown) => ({
    request: {
      credentialAlias: `${credentialKind}-alias`,
      credentialKind,
      method: "GET",
      url: `${SYNC_LIST}?${query}`,
      version: "0.1",
    },
    response: { body: JSON.stringify(json), status, version: "0.1" },
  });
  const compare = (kind: "client" | "owner") => ({
    sync: list(kind, sync, 200, SYNC_PAGE),
    withExpand: list(kind, `${expanded}&fields=id,name&changes_since=beginning`, 400, INVALID_REQUEST),
    withExpandLimit: list(kind, `${sync}&${limited}`, 400, INVALID_REQUEST),
  });
  return {
    client: compare("client"),
    owner: {
      ...compare("owner"),
      ordinaryExpanded: list("owner", `fields=id%2Cname&${expanded}&${limited}`, 200, {
        object: "list",
        has_more: false,
        data: [{ id: "parent-alias", expanded: { children: [{ id: "child-alias" }] } }],
      }),
    },
  };
}

function syncOutcome(syncExpansion: NonNullable<PassiveOperatorEvidence["syncExpansion"]>) {
  const scenario = PASSIVE_OPERATOR_EVIDENCE_CASES.find(({ caseId }) => caseId === SYNC_EXPANSION_CASE);
  assert.ok(scenario);
  return runCase(scenario, makeContext(target({ syncExpansion }), []));
}

for (const kind of ["client", "owner"] as const) {
  for (const trial of ["withExpand", "withExpandLimit"] as const) {
    it(`fails when the recorded ${kind} ${trial} sync succeeds`, async () => {
      const trace = syncTranscript();
      trace[kind][trial].response.status = 200;
      trace[kind][trial].response.body = JSON.stringify(SYNC_PAGE);
      const result = await syncOutcome(trace);
      assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
      assert.ok(legacyDetail(result).includes(`${kind} ${trial === "withExpand" ? "expand[]" : "expand_limit[...]"}`));
    });
  }
}

it("checks the exact sync refusal status, error code, error type, and absence of list data", async () => {
  const wrong = [
    { status: 422, body: JSON.stringify(INVALID_REQUEST) },
    { status: 400, body: JSON.stringify(INVALID_EXPAND) },
    { status: 400, body: JSON.stringify({ error: { code: "invalid_request", type: "server_error" } }) },
    { status: 400, body: JSON.stringify({ ...INVALID_REQUEST, data: [] }) },
    { status: 400, body: "{" },
  ];
  const results = await Promise.all(
    wrong.map((response) => {
      const trace = syncTranscript();
      Object.assign(trace.owner.withExpandLimit.response, response);
      return syncOutcome(trace);
    })
  );
  assert.ok(results.every(({ outcome }) => outcome === "fail"));
});

it("leaves sync refusals unverified without comparable working controls", async () => {
  const edits: ((trace: ReturnType<typeof syncTranscript>) => void)[] = [
    (trace) => {
      trace.client.sync.response.status = 400;
      trace.client.sync.response.body = JSON.stringify(INVALID_REQUEST);
    },
    (trace) => {
      trace.client.sync.response.body = JSON.stringify({ ...SYNC_PAGE, next_changes_since: "" });
    },
    (trace) => {
      trace.client.withExpand.request.credentialAlias = "different-alias";
    },
    (trace) => {
      trace.client.sync.request.credentialAlias = trace.owner.sync.request.credentialAlias;
    },
    (trace) => {
      trace.client.withExpand.request.url += "&limit=10";
    },
    (trace) => {
      trace.client.withExpand.request.url += "&expand%5B%5D=other";
    },
    (trace) => {
      trace.client.withExpandLimit.request.url += "&expand%5B%5D=children";
    },
    (trace) => {
      trace.client.withExpand.response.version = "0.2";
    },
    (trace) => {
      trace.client.withExpand.response.body = " ".repeat(4096) + JSON.stringify(INVALID_REQUEST);
    },
  ];
  const results = await Promise.all(
    edits.map((editTrace) => {
      const trace = syncTranscript();
      editTrace(trace);
      return syncOutcome(trace);
    })
  );
  for (const result of results) {
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.ok(legacyDetail(result), "An undecided result names what is missing");
  }
});

it("requires sync validation at the resource server named by the target", async () => {
  const foreign = syncTranscript();
  for (const exchange of Object.values(foreign.owner)) {
    exchange.request.url = exchange.request.url.replace("rs.example", "other.example");
  }
  const wrongBase = syncTranscript();
  for (const exchange of Object.values(wrongBase.client)) {
    exchange.request.url = exchange.request.url.replace("/query/", "/other/");
  }
  const wrongParam = syncTranscript();
  wrongParam.owner.withExpand.response.body = JSON.stringify({
    error: { ...INVALID_REQUEST.error, param: "PDPP-Version" },
  });
  const denied = syncTranscript();
  denied.client.withExpand.response = { status: 401, version: "", body: "" };
  const unavailable = syncTranscript();
  unavailable.owner.withExpandLimit.response = { status: 503, version: "0.1", body: "" };
  for (const trace of [foreign, wrongBase, denied, unavailable]) {
    // biome-ignore lint/performance/noAwaitInLoops: replay each isolated capture.
    const result = await syncOutcome(trace);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  }
  // An unrelated parameter label is not evidence about the forbidden combination.
  const mismatchedRefusal = await syncOutcome(wrongParam);
  assert.equal(legacyOutcomeName(mismatchedRefusal.outcome), "not-verified", legacyDetail(mismatchedRefusal));
  assert.match(legacyDetail(mismatchedRefusal), WRONG_SYNC_REFUSAL_PARAM);
});

it("accepts an error that identifies either member of the forbidden sync combination", async () => {
  const trace = syncTranscript();
  trace.client.withExpand.response.body = JSON.stringify({
    error: { ...INVALID_REQUEST.error, param: "expand[0]" },
  });
  trace.owner.withExpandLimit.response.body = JSON.stringify({
    error: { ...INVALID_REQUEST.error, param: "changes_since" },
  });
  const result = await syncOutcome(trace);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("does not decide sync refusal from an alternate optional parameter label", async () => {
  const trace = syncTranscript();
  trace.client.withExpandLimit.response.body = JSON.stringify({
    error: { ...INVALID_REQUEST.error, param: "query.expansionLimit" },
  });
  const undecided = await syncOutcome(trace);
  assert.equal(legacyOutcomeName(undecided.outcome), "not-verified", legacyDetail(undecided));

  trace.owner.withExpandLimit.response.status = 422;
  const violation = await syncOutcome(trace);
  assert.equal(legacyOutcomeName(violation.outcome), "fail", legacyDetail(violation));
});

it("keeps a proved owner sync violation when the client sync control is unavailable", async () => {
  const trace = syncTranscript();
  trace.client.sync.response.status = 400;
  trace.owner.withExpand.response.body = JSON.stringify(INVALID_EXPAND);
  const result = await syncOutcome(trace);
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("checks sync when no ordinary owner expansion control was supplied", async () => {
  const { client, owner } = syncTranscript();
  const result = await syncOutcome({
    client,
    owner: { sync: owner.sync, withExpand: owner.withExpand, withExpandLimit: owner.withExpandLimit },
  });
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("still checks sync when optional ordinary owner expansion is unsupported", async () => {
  const trace = syncTranscript();
  trace.owner.ordinaryExpanded.response.status = 400;
  trace.owner.ordinaryExpanded.response.body = JSON.stringify(INVALID_EXPAND);
  const result = await syncOutcome(trace);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  assert.deepEqual(result.observation, { kind: "adapter-observed" });
});

const CLIENT_DETAIL_CASE = "8.13-7/recorded-client-detail-expansion-refusal";
const OWNER_DETAIL_CASE = "8.13-7a/recorded-owner-detail-expansion";
const DETAIL_LIST = SYNC_LIST;
const DETAIL_PATH = `${DETAIL_LIST}/parent%2F1?instance_id=instance-alias`;
const EXPAND_CHILDREN = "expand%5B%5D=children";
const PARENT = { object: "record", id: "parent/1", stream: "parents", instance_id: "instance-alias", data: {} };
const CHILD = { object: "record", id: "child-alias", stream: "children", instance_id: "instance-alias", data: {} };

function detailExpansionTranscript() {
  const exchange = (credentialKind: "client" | "owner", url: string, status: number, body: unknown) => ({
    request: { url, credentialKind, credentialAlias: `${credentialKind}-alias`, method: "GET", version: "0.1" },
    response: { status, body: JSON.stringify(body), version: "0.1" },
  });
  const parentWithChild = { ...PARENT, expanded: { children: [CHILD] } };
  return {
    client: {
      plain: exchange("client", DETAIL_PATH, 200, PARENT),
      expanded: exchange("client", `${DETAIL_PATH}&${EXPAND_CHILDREN}`, 400, INVALID_REQUEST),
    },
    owner: {
      plain: exchange("owner", DETAIL_PATH, 200, PARENT),
      expanded: exchange("owner", `${DETAIL_PATH}&${EXPAND_CHILDREN}`, 200, parentWithChild),
      expandedList: exchange("owner", `${DETAIL_LIST}?${EXPAND_CHILDREN}`, 200, {
        object: "list",
        has_more: false,
        data: [parentWithChild],
      }),
    },
  };
}

async function detailReport(detailExpansion: NonNullable<PassiveOperatorEvidence["detailExpansion"]>) {
  const adapter = target({ detailExpansion });
  const cases = await Promise.all(
    PASSIVE_OPERATOR_EVIDENCE_CASES.filter(({ caseId }) =>
      [CLIENT_DETAIL_CASE, OWNER_DETAIL_CASE].includes(caseId)
    ).map((scenario) => runCase(scenario, makeContext(adapter, [])))
  );
  const report = buildReport({
    suite: { name: "detail expansion", version: "0" },
    target: { id: "inert", version: "0", baseUrl: "https://rs.example", roles: ["resource-server"] },
    run: { startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:00Z", timestampsFixed: true },
    cases,
  });
  const requirement = clauseById("8.13-7");
  assert.ok(requirement);
  const [clause] = buildRequirementsReport(report, readSpecText(), [requirement]).must;
  assert.ok(clause);
  assert.deepEqual(
    clause.cases.map(({ caseId }) => caseId),
    [CLIENT_DETAIL_CASE]
  );
  return { client: clause, owner: report.clauseCases.find(({ caseId }) => caseId === OWNER_DETAIL_CASE), report };
}

it("keeps the mandatory detail finding partial or failed when owner expansion is unsupported", async () => {
  const trace = detailExpansionTranscript();
  trace.owner.expanded.response = { status: 400, body: JSON.stringify(INVALID_EXPAND), version: "0.1" };
  trace.owner.expandedList.response = { ...trace.owner.expanded.response };
  const refused = await detailReport(trace);
  assert.equal(legacyOutcomeName(refused.client.result), "not-verified");
  assert.equal(legacyOutcomeName(refused.owner?.outcome), "not-verified");
  assert.equal(refused.client.applicableByRole[0]?.evidenceProcedureId, "client-record-detail-expansion-refusal");

  trace.client.expanded.response.body = JSON.stringify(INVALID_EXPAND);
  const wrongError = await detailReport(trace);
  assert.equal(legacyOutcomeName(wrongError.client.result), "not-verified");

  trace.client.expanded.response = { ...trace.client.plain.response };
  const accepted = await detailReport(trace);
  assert.equal(legacyOutcomeName(accepted.client.result), "not-verified");
  assert.deepEqual(accepted.report.summary.failedMustClauses, []);
  assert.equal(legacyOutcomeName(accepted.owner?.outcome), "not-verified");
});

it("keeps owner observations separate from client detail attribution", async () => {
  const trace = detailExpansionTranscript();
  const ownerOnly = await detailReport({ owner: trace.owner });
  assert.equal(legacyOutcomeName(ownerOnly.owner?.outcome), "pass");
  assert.equal(legacyOutcomeName(ownerOnly.client.result), "not-verified");

  trace.owner.expanded.response = { ...trace.owner.plain.response };
  const ignored = await detailReport(trace);
  // Core 2228: owner expansion is a MAY, so a detail that answers without expanding is not a violation.
  assert.equal(legacyOutcomeName(ignored.owner?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(ignored.client.result), "not-verified");
  assert.deepEqual(ignored.report.summary.failedMustClauses, []);

  trace.owner.expandedList.request.credentialAlias = "other-owner";
  const unrelatedList = await detailReport(trace);
  assert.equal(legacyOutcomeName(unrelatedList.owner?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(unrelatedList.client.result), "not-verified");
});

it("states that the owner detail only needs to include the observed related record", async () => {
  const ownerCase = PASSIVE_OPERATOR_EVIDENCE_CASES.find(({ caseId }) => caseId === OWNER_DETAIL_CASE);
  assert.ok(ownerCase);
  assert.ok(ownerCase.assertion.includes("includes the observed related record"));
  const trace = detailExpansionTranscript();
  trace.owner.expanded.response.body = JSON.stringify({
    ...PARENT,
    expanded: { children: [CHILD, { ...CHILD, id: "unrelated-child" }] },
  });
  assert.equal(legacyOutcomeName((await detailReport(trace)).owner?.outcome), "pass");
});

it("only grades detail expansion at the configured resource endpoint", async () => {
  for (const location of ["https://other.example/query", "https://rs.example/v1"]) {
    const trace = detailExpansionTranscript();
    for (const exchange of [...Object.values(trace.client), ...Object.values(trace.owner)]) {
      exchange.request.url = exchange.request.url.replace("https://rs.example/query", location);
    }
    // biome-ignore lint/performance/noAwaitInLoops: each trial uses a different archived endpoint.
    const result = await outcomes({ detailExpansion: trace });
    assert.equal(outcomeOf(result, CLIENT_DETAIL_CASE), "not-verified");
    assert.equal(outcomeOf(result, OWNER_DETAIL_CASE), "not-verified");
  }
});

it("leaves detail expansion open when authentication or service availability interrupts validation", async () => {
  const checks = [401, 403, 429, 503].map(async (status) => {
    const trace = detailExpansionTranscript();
    for (const trial of [trace.client.expanded, trace.owner.expanded]) {
      trial.response = { status, version: "0.1", body: "" };
    }
    const result = await outcomes({ detailExpansion: trace });
    assert.equal(outcomeOf(result, CLIENT_DETAIL_CASE), "not-verified");
    assert.equal(outcomeOf(result, OWNER_DETAIL_CASE), "not-verified");
  });
  await Promise.all(checks);
});

it("leaves client refusal open when its ordinary control or its request comparison is unusable", async () => {
  const trace = detailExpansionTranscript();
  trace.client.plain.response.body = JSON.stringify({ ...PARENT, id: "wrong-record" });
  const wrongParent = await detailReport({ client: trace.client });
  assert.equal(legacyOutcomeName(wrongParent.client.result), "not-verified");

  trace.client.plain.response.body = JSON.stringify(PARENT);
  trace.client.expanded.request.credentialAlias = "other-client";
  const wrongCredential = await detailReport({ client: trace.client });
  assert.equal(legacyOutcomeName(wrongCredential.client.result), "not-verified");
});

it("judges the client detail expansion refusal from one ordinary client read with no expansion fixture", async (t) => {
  const adapter = target("absent");
  t.mock.method(adapter, "issueGrant", () =>
    Promise.resolve({ accessToken: "client-token", grantId: "grant-1" } as unknown as Awaited<ReturnType<TargetAdapter["issueGrant"]>>)
  );
  const ownerToken = t.mock.method(adapter, "ownerToken", () => Promise.reject(new Error("No owner credential is needed.")));
  let detail: { body: unknown; status: number } = { status: 400, body: INVALID_REQUEST };
  const seen: string[] = [];
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : input);
    seen.push(`${url.pathname}${url.search}`);
    const listing = url.pathname.endsWith("/records");
    const reply = listing ? { status: 200, body: { object: "list", data: [{ key: "k/1", id: "k/1" }] } } : detail;
    return Promise.resolve(Response.json(reply.body, { status: reply.status, headers: { "PDPP-Version": "0.1" } }));
  });
  const scenario = PASSIVE_OPERATOR_EVIDENCE_CASES.find(({ caseId }) => caseId === CLIENT_DETAIL_CASE);
  assert.ok(scenario);
  const context = makeContext(adapter, [
    { name: "parents", fields: ["id"], recordCount: 1, semantics: "mutable_state" as const, primaryKey: ["id"] },
  ]);
  const refused = await runCase(scenario, context);
  assert.equal(legacyOutcomeName(refused.outcome), "pass", legacyDetail(refused));
  assert.ok(seen.some((request) => request.includes("/records/k%2F1?expand%5B%5D=")));
  assert.equal(ownerToken.mock.callCount(), 0);

  detail = { status: 200, body: PARENT };
  assert.equal(legacyOutcomeName((await runCase(scenario, context)).outcome), "fail");
  detail = { status: 400, body: INVALID_EXPAND };
  assert.equal(legacyOutcomeName((await runCase(scenario, context)).outcome), "fail");
  detail = { status: 503, body: {} };
  assert.equal(legacyOutcomeName((await runCase(scenario, context)).outcome), "not-verified");
});

it("passes complete passive records and leaves client detail unverified without current metadata", async () => {
  const passing = await outcomes({
    ownerDelete: ownerDeleteTranscript(204),
    signedTokenStatus: signed(),
    liveUpstreamScope: upstream(),
    grantIntegrity: integrity(),
    syncExpansion: syncTranscript(),
    withheldRecord: { deleted: withheldCapture(false), reinserted: withheldCapture(true) },
    ownerViewSync: ownerViewSync(),
    ownerViewSyncClient: ownerViewSyncClient(),
    detailExpansion: detailExpansionTranscript(),
  });
  for (const [caseId, { outcome, detail }] of Object.entries(passing)) {
    assert.equal(outcome, caseId === CLIENT_DETAIL_CASE ? "not-verified" : "pass", `${caseId}: ${detail}`);
  }
  const missing = await Promise.all(([null, "absent", {}] as const).map((none) => outcomes(none)));
  for (const results of missing) {
    for (const [caseId, { outcome, detail }] of Object.entries(results)) {
      assert.equal(outcome, "not-verified", caseId);
      assert.ok(detail, `${caseId}: an undecided result names what is missing`);
    }
  }
});

it("judges the next sent owner sync request independently of the working server control", async () => {
  // The locked sentence binds the caller. The inert server transcript remains
  // successful while the caller's actual query varies.
  const checkpoint = ownerViewSyncClient().trial.originalIssuance.checkpointSha256;
  const queries = {
    reusedCheckpoint: { changesSinceSha256: checkpoint },
    missingSync: {},
    carriedPageCursor: { changesSinceBeginning: "beginning", cursorSha256: sha("page cursor") },
    mixedInputs: { changesSinceBeginning: "beginning", changesSinceSha256: checkpoint },
  };
  for (const [name, query] of Object.entries(queries)) {
    const evidence = edited<Loose>(ownerViewSyncClient(), (draft) => {
      draft.capture.nextRequest.request.query = query;
    });
    // biome-ignore lint/performance/noAwaitInLoops: Each mutation runs the same inert registered cases.
    const results = await outcomes({ ownerViewSync: evidence.trial, ownerViewSyncClient: evidence });
    assert.equal(outcomeOf(results, OWNER_VIEW_RESTART_CASE), "fail", name);
    assert.equal(outcomeOf(results, OWNER_VIEW_CASE), "pass", name);
  }
});

it("leaves the owner view restart unverified without a linked refusal, next request and working controls", async () => {
  const serverOnly = await outcomes({ ownerViewSync: ownerViewSync() });
  assert.equal(outcomeOf(serverOnly, OWNER_VIEW_RESTART_CASE), "not-verified");
  const gaps: Record<string, (draft: Loose) => void> = {
    missingDeliveryTime: (draft) => {
      draft.capture.rejected.deliveredAt = undefined;
    },
    sentBeforeDelivery: (draft) => {
      draft.capture.nextRequest.sentAt = T0 + 4;
    },
    missingNext: (draft) => {
      draft.capture.nextRequest = undefined;
    },
    requestGap: (draft) => {
      draft.capture.nextRequest.ordinal += 1;
    },
    wrongExchange: (draft) => {
      draft.capture.rejected.exchangeSha256 = sha("another exchange");
    },
    wrongRefusal: (draft) => {
      draft.capture.rejected.response.code = "cursor_expired";
    },
    wrongClient: (draft) => {
      draft.capture.nextRequest.clientInstanceSha256 = sha("other client instance");
    },
    wrongTarget: (draft) => {
      draft.capture.targetId = "another-client";
    },
    wrongView: (draft) => {
      draft.capture.nextRequest.request.context.view = "another view";
    },
    wrongScope: (draft) => {
      draft.capture.nextRequest.request.context.scopeSha256 = sha("other scope");
    },
    grantBasedRequest: (draft) => {
      draft.capture.rejected.request.tokenKind = "client";
    },
    unchangedFields: (draft) => {
      draft.trial.newResolution.fields = [...draft.trial.oldResolution.fields];
    },
    brokenControl: (draft) => {
      draft.trial.changedResume.response.status = 400;
    },
  };
  for (const [name, mutate] of Object.entries(gaps)) {
    const evidence = edited<Loose>(ownerViewSyncClient(), mutate);
    // biome-ignore lint/performance/noAwaitInLoops: Each mutation runs the same inert registered cases.
    const results = await outcomes({ ownerViewSyncClient: evidence });
    assert.equal(outcomeOf(results, OWNER_VIEW_RESTART_CASE), "not-verified", name);
  }
  const wrongEndpoint = await outcomes({
    ownerViewSyncClient: ownerViewSyncClient("/elsewhere/streams/items/records"),
  });
  assert.equal(outcomeOf(wrongEndpoint, OWNER_VIEW_RESTART_CASE), "not-verified");
});

it("fails an old checkpoint accepted under the changed view and requires the exact refusal", async () => {
  const faults = {
    acceptsOld: {
      status: 200,
      code: undefined,
      type: undefined,
      hasMore: false,
      checkpointSha256: sha("accepted"),
    },
    claimsExpiry: { status: 410, code: "cursor_expired", type: "gone_error", version: "0.1" },
    wrongType: { type: "server_error" },
    returnsRecord: { recordCount: 1, hasMore: false, checkpointSha256: sha("accepted") },
  };
  await Promise.all(
    Object.entries(faults).map(async ([name, fault]) => {
      const artifact = edited(ownerViewSync(), (draft) => Object.assign(draft.replay.response, fault));
      const results = await outcomes({ ownerViewSync: artifact });
      assert.equal(outcomeOf(results, OWNER_VIEW_CASE), "fail", name);
    })
  );
});

it("requires the Core 0.1 version on an owner-view checkpoint rejection", async () => {
  const artifact = edited(ownerViewSync(), (draft: Loose) => {
    draft.replay.response.version = undefined;
  });
  const results = await outcomes({ ownerViewSync: artifact });
  assert.equal(outcomeOf(results, OWNER_VIEW_CASE), "not-verified");
});

it("does not treat redirects, authentication failures, rate limits or server errors as owner-view violations", () => {
  for (const status of [302, 401, 404, 429, 503]) {
    const artifact = edited(ownerViewSync(), (draft: Loose) => {
      draft.replay.response = { status, recordCount: 0, version: "0.1" };
    });
    const result = evaluateOwnerViewSync(artifact, OWNER_VIEW_STREAMS);
    assert.equal(
      result.findings.find(({ facet }) => facet === "old-checkpoint-rejection")?.state,
      "unobserved",
      `HTTP ${status}`
    );
  }
});

it("keeps an old-checkpoint acceptance violation when the unrelated fresh-session control is unavailable", () => {
  const trace: Loose = ownerViewSync();
  trace.replay.response = {
    status: 200,
    recordCount: 1,
    hasMore: false,
    checkpointSha256: sha("accepted"),
    version: "0.1",
  };
  trace.changedResume.response = { status: 503, recordCount: 0, version: "0.1" };
  const result = evaluateOwnerViewSync(trace, OWNER_VIEW_STREAMS);
  assert.equal(result.findings.find(({ facet }) => facet === "old-checkpoint-rejection")?.state, "violated");
});

it("does not treat a replay 200 without a decoded terminal checkpoint as a violation", () => {
  const trace: Loose = ownerViewSync();
  trace.replay.response = { status: 200, recordCount: 0, version: "0.1" };
  const result = evaluateOwnerViewSync(trace, OWNER_VIEW_STREAMS);
  assert.equal(result.findings.find(({ facet }) => facet === "old-checkpoint-rejection")?.state, "unobserved");
});

it("fails a bound old-checkpoint replay that emits records without a terminal checkpoint", () => {
  const trace: Loose = ownerViewSync();
  trace.replay.response = { status: 200, recordCount: 1, version: "0.1" };
  const result = evaluateOwnerViewSync(trace, OWNER_VIEW_STREAMS);
  assert.equal(result.findings.find(({ facet }) => facet === "old-checkpoint-rejection")?.state, "violated");
});

it("attributes either owner-view checkpoint decision only when the recorded owner context matches", () => {
  const fixture = ownerViewSync();
  for (const [response, state] of [
    [fixture.replay.response, "verified"],
    [{ status: 200, recordCount: 1, version: "0.1" }, "violated"],
  ] as const) {
    const bound: OwnerViewSyncEvidence = { ...fixture, replay: { ...fixture.replay, response } };
    const finding = (artifact: OwnerViewSyncEvidence) => {
      const result = evaluateOwnerViewSync(artifact, OWNER_VIEW_STREAMS);
      assert.deepEqual(result.problems, []);
      return result.findings.find(({ facet }) => facet === "old-checkpoint-rejection")?.state;
    };
    assert.equal(finding(bound), state);

    const unrelated: OwnerViewSyncEvidence = {
      ...bound,
      replay: { ...bound.replay, credentialSha256: sha("different synthetic owner credential") },
    };
    assert.equal(finding(unrelated), "unobserved");
  }
});

it("leaves an owner view replay unverified when it reports history expiry before the issuance deadline", async () => {
  const trace = ownerViewSync();
  const response = { status: 410, code: "cursor_expired", type: "gone_error", recordCount: 0 };
  const expired = edited(trace, (draft: Loose) => {
    draft.originalHistory.retained = false;
    draft.replay.response = response;
  });
  const { originalHistory: _history, ...noHistory } = expired;
  for (const artifact of [expired, noHistory]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each archive must independently be inconclusive.
    const results = await outcomes({ ownerViewSync: artifact });
    assert.equal(outcomeOf(results, OWNER_VIEW_CASE), "not-verified");
  }
});

it("leaves owner view evidence unverified if its original checkpoint is beginning", async () => {
  const artifact = edited(ownerViewSync(), (draft: Loose) => {
    const beginning = sha("beginning");
    draft.originalOpen.response.checkpointSha256 = beginning;
    draft.originalIssuance.checkpointSha256 = beginning;
    draft.originalResume.request.query.changesSinceSha256 = beginning;
    draft.replay.request.query.changesSinceSha256 = beginning;
  });
  assert.equal(outcomeOf(await outcomes({ ownerViewSync: artifact }), OWNER_VIEW_CASE), "not-verified");
});

it("leaves owner view rejection unverified when a capture or its controls do not establish the comparison", async () => {
  const gaps: Record<string, (draft: Loose) => void> = {
    missingResolution: (draft) => {
      draft.oldResolution = undefined;
    },
    reorderedFields: (draft) => {
      draft.newResolution.fields = ["title", "id"];
    },
    otherConfigChanged: (draft) => {
      draft.newResolution.otherConfigSha256 = sha("other configuration");
    },
    replayBeforeChange: (draft) => {
      draft.newResolution.effectiveAt = T0 + 5;
    },
    wrongRevision: (draft) => {
      draft.replay.viewRevision = "old";
    },
    wrongSubject: (draft) => {
      draft.replay.request.context.subjectSha256 = sha("another subject");
    },
    wrongScope: (draft) => {
      draft.replay.request.context.scopeSha256 = sha("another scope");
    },
    wrongView: (draft) => {
      draft.replay.request.context.view = "another view";
    },
    wrongCredential: (draft) => {
      draft.replay.credentialSha256 = sha("another credential");
    },
    wrongContract: (draft) => {
      draft.replay.request.version = "0.2";
    },
    strayCursor: (draft) => {
      draft.replay.request.query.cursor = sha("stray cursor");
    },
    wrongIssuance: (draft) => {
      draft.originalIssuance.checkpointSha256 = sha("unrelated issuance");
    },
    missingHistory: (draft) => {
      draft.originalHistory = undefined;
      draft.replay.response = { status: 200, recordCount: 1 };
    },
    wrongHistory: (draft) => {
      draft.originalHistory.checkpointSha256 = sha("another checkpoint");
    },
    historyObservedBeforeReplay: (draft) => {
      draft.originalHistory.observedAt = draft.replay.at - 1;
    },
    expiredBeforeReplay: (draft) => {
      draft.originalIssuance.expiresAt = draft.replay.at;
    },
    wrongReplay: (draft) => {
      draft.replay.request.query.changesSinceSha256 = sha("unrelated checkpoint");
    },
    brokenOldControl: (draft) => {
      draft.originalResume.response.status = 400;
    },
    emptyNewBeginning: (draft) => {
      draft.changedOpen.response.recordCount = 0;
    },
    wrongNewContinuation: (draft) => {
      draft.changedResume.request.query.changesSinceSha256 = sha("other checkpoint");
    },
    brokenNewControl: (draft) => {
      draft.changedResume.response.status = 400;
    },
    acceptanceWithBrokenControl: (draft) => {
      draft.replay.response = { status: 200, recordCount: 1 };
      draft.changedResume.response.status = 400;
    },
  };
  await Promise.all(
    Object.entries(gaps).map(async ([name, change]) => {
      const artifact = edited(ownerViewSync(), change);
      const results = await outcomes({ ownerViewSync: artifact });
      assert.equal(outcomeOf(results, OWNER_VIEW_CASE), "not-verified", name);
    })
  );
});

it("fails or skips each registered case on the matching departure, and only that case", async () => {
  const wrongAs = await outcomes({
    signedTokenStatus: edit((d) => {
      mustAsRs(d).as.lookups[1].active = true;
    }),
    liveUpstreamScope: upstream(),
  });
  // The AS log now contradicts the RS's recorded resolution, so the RS is unverified. It is never failed for the AS's fault.
  assert.equal(outcomeOf(wrongAs, RS_CASE), "not-verified");
  const wrongRs = await outcomes({
    signedTokenStatus: edit((d) => {
      Object.assign(mustAsRs(d).rs.reads[1], { status: 200, rows: 2, decision: "served" });
    }),
    liveUpstreamScope: upstream(),
  });
  assert.equal(outcomeOf(wrongRs, RS_CASE), "fail");
  const leaking = await outcomes({
    signedTokenStatus: signed(),
    liveUpstreamScope: live((d) => Object.assign(d.wideRead, { markersReturned: ["m-excluded-secret-1"] })),
  });
  assert.equal(outcomeOf(leaking, UP_CASE), "fail");
  const unusable = await outcomes({
    signedTokenStatus: edit((d) => {
      Object.assign(mustAsRs(d).rs.reads[0], { token: "x" });
    }),
  });
  assert.equal(outcomeOf(unusable, RS_CASE), "not-verified");
});

it("scores each grant-integrity role from its own decisions", async () => {
  const asAccepts = await outcomes({
    grantIntegrity: grant((d) => Object.assign(d.as.decisions[1], { outcome: "active", scope: CORRUPTED.scope })),
  });
  assert.equal(outcomeOf(asAccepts, AS_INTEGRITY_CASE), "fail");
  assert.equal(outcomeOf(asAccepts, RS_INTEGRITY_CASE), "pass");
  const rsServes = await outcomes({
    grantIntegrity: grant((d) => Object.assign(d.rs.decisions[1], { status: 200, disclosed: CORRUPTED.scope })),
  });
  assert.equal(outcomeOf(rsServes, AS_INTEGRITY_CASE), "pass");
  assert.equal(outcomeOf(rsServes, RS_INTEGRITY_CASE), "fail");
  const noControl = await outcomes({ grantIntegrity: grant((d) => d.rs.decisions.splice(2, 1)) });
  assert.equal(outcomeOf(noControl, RS_INTEGRITY_CASE), "not-verified");
});

const DELETED_CASE = "RS-7/next-owner-session-returns-withheld-tombstone";
const REINSERTED_CASE = "RS-7/next-owner-session-returns-withheld-reinserted-record";

function withheldCapture(reinserted: boolean, stream = "items") {
  const context = {
    origin: "https://rs.example",
    path: `/query/streams/${encodeURIComponent(stream)}/records`,
    ownerScopeSha256: sha("owner subject and scope"),
    querySha256: sha("Core 0.1; order desc; limit 1"),
    source: "synthetic-source",
    stream,
  };
  const identity = { object: "record", instanceId: "synthetic-instance", stream: context.stream };
  const stable = { ...identity, id: "z-stable", dataSha256: sha('{"title":"stable"}'), emittedAt: T0 };
  const victim = { ...identity, id: "a-victim", dataSha256: sha('{"title":"same"}'), emittedAt: T0 };
  const current = { ...victim, emittedAt: T0 + 65 };
  const mutation = { stream: victim.stream, id: victim.id, instanceId: victim.instanceId, source: context.source };
  const tombstone = {
    ...identity,
    id: victim.id,
    deleted: true,
    removal: "deleted",
    deletedAt: T0 + 60,
    emittedAt: T0 + 60,
  };
  type Page = WithheldRecordCapture["unchanged"];
  const page = (sentAt: number, rows: NonNullable<Page["rows"]>, extras: Partial<Page> = {}) => ({
    sentAt: T0 + sentAt,
    receivedAt: T0 + sentAt + 1,
    context: { ...context },
    status: 200,
    checkpointSha256: sha("beginning"),
    hasMore: false,
    nextCheckpointSha256: sha(`checkpoint issued at ${sentAt}`),
    rows: rows.map((row) => ({ ...row })),
    ...extras,
  });
  const first = (at: number, cursor: string) => {
    const { nextCheckpointSha256: _checkpoint, ...request } = page(at, [stable]);
    return { ...request, hasMore: true, nextCursorSha256: sha(cursor) };
  };
  return {
    namespace: "synthetic-disposable",
    origin: "operator-ordinary-requests",
    semantics: "mutable_state",
    seed: {
      context,
      instanceId: identity.instanceId,
      stableId: stable.id,
      victimDataSha256: victim.dataSha256,
      victimId: victim.id,
    },
    baseline: [first(10, "baseline"), page(20, [victim], { cursorSha256: sha("baseline") })],
    unchanged: page(30, [], { checkpointSha256: sha("checkpoint issued at 20") }),
    original: [first(50, "original"), page(70, [], { cursorSha256: sha("original") })],
    mutations: {
      from: T0,
      through: T0 + 110,
      entries: [
        { ...mutation, operation: "delete" as const, committedAt: T0 + 60 },
        ...(reinserted
          ? [
              {
                ...mutation,
                operation: "upsert" as const,
                committedAt: T0 + 65,
                dataSha256: current.dataSha256,
                emittedAt: current.emittedAt,
              },
            ]
          : []),
      ],
    },
    next: [page(80, [reinserted ? current : tombstone], { checkpointSha256: sha("checkpoint issued at 70") })],
    current: reinserted
      ? [first(90, "fresh"), page(100, [current], { cursorSha256: sha("fresh") })]
      : [page(90, [stable])],
  } satisfies WithheldRecordCapture;
}

it("fails when the next owner sync omits the tombstone or returns a stale reinserted record", async () => {
  const deleted = withheldCapture(false);
  const reinserted = withheldCapture(true);
  const clean = await outcomes({ withheldRecord: { deleted, reinserted } });
  assert.equal(outcomeOf(clean, DELETED_CASE), "pass");
  assert.equal(outcomeOf(clean, REINSERTED_CASE), "pass");

  const wrong = await outcomes({
    withheldRecord: {
      deleted: edited(deleted, (draft) => Object.assign(draft.next[0] ?? {}, { rows: [] })),
      reinserted: edited(reinserted, (draft) => Object.assign(draft.next[0] ?? {}, { rows: draft.baseline[1]?.rows })),
    },
  });
  assert.equal(outcomeOf(wrong, DELETED_CASE), "fail");
  assert.equal(outcomeOf(wrong, REINSERTED_CASE), "fail");

  const otherInstance = edited(reinserted, (draft) =>
    Object.assign(draft.next[0]?.rows?.[0] ?? {}, { instanceId: "same-key-in-another-instance" })
  );
  assert.equal(outcomeOf(await outcomes({ withheldRecord: { reinserted: otherInstance } }), REINSERTED_CASE), "fail");
});

it("passes with the adapter's deciding reads kept as unmarked evidence, not appended", async () => {
  const server = createServer((request, response) => {
    response.statusCode = request.method === "DELETE" ? 204 : 200;
    response.end(request.method === "DELETE" ? "" : "{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const live = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const capture = { deleted: withheldCapture(false), reinserted: withheldCapture(true) };
    const adapter = Object.defineProperties(target("absent"), {
      passiveOperatorEvidence: {
        configurable: true,
        enumerable: true,
        value: async () => {
          await fetch(`${live}/records/a-victim`, { method: "DELETE" });
          await fetch(`${live}/records?changes_since=beginning`);
          return { withheldRecord: capture };
        },
      },
    });
    for (const caseId of [DELETED_CASE, REINSERTED_CASE]) {
      const scenario = PASSIVE_OPERATOR_EVIDENCE_CASES.find((item) => item.caseId === caseId);
      assert.ok(scenario, caseId);
      // biome-ignore lint/performance/noAwaitInLoops: Cases run in order on one adapter.
      const result = await runCase(scenario, makeContext(adapter, []));
      assert.equal(result.outcome, "pass", `${caseId} ${JSON.stringify(result)}`);
      const rows = "evidence" in result ? (result.evidence ?? []) : [];
      assert.deepEqual(
        rows.map((row) => row.response.status),
        [204, 200]
      );
      assert.ok(rows.every((row) => !row.appended), caseId);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

it("keeps the adapter's grant-integrity trial reads as unmarked evidence, not appended", async () => {
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const live = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const adapter = Object.defineProperties(target("absent"), {
      passiveOperatorEvidence: {
        configurable: true,
        enumerable: true,
        value: async () => {
          await fetch(`${live}/records?grant=corrupted`);
          return { grantIntegrity: integrity() };
        },
      },
    });
    for (const caseId of [
      "AS-3/corrupted-grant-record-not-accepted-wider-than-original",
      "RS-2/corrupted-grant-record-discloses-nothing-beyond-original",
    ]) {
      const scenario = PASSIVE_OPERATOR_EVIDENCE_CASES.find((item) => item.caseId === caseId);
      assert.ok(scenario, caseId);
      // biome-ignore lint/performance/noAwaitInLoops: Cases run in order on one adapter.
      const result = await runCase(scenario, makeContext(adapter, []));
      assert.equal(result.outcome, "pass", `${caseId} ${JSON.stringify(result)}`);
      const rows = "evidence" in result ? (result.evidence ?? []) : [];
      assert.equal(rows.length, 1, caseId);
      assert.ok(rows.every((row) => !row.appended), caseId);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

/** The product fails the second page of the session read across the delete with 410, then a restart is read. */
function expiredWithheldCapture(reinserted: boolean, code: string | null | false = "cursor_expired") {
  const kept = withheldCapture(reinserted);
  const [firstPage, secondPage] = kept.original;
  assert.ok(firstPage && secondPage);
  const gone = {
    ...secondPage,
    status: 410,
    rows: undefined,
    hasMore: undefined,
    nextCheckpointSha256: undefined,
    ...(code === false ? {} : { error: code === null ? {} : { code } }),
  };
  return { ...kept, original: [firstPage, gone], next: [] } as unknown as WithheldRecordCapture;
}

it("passes a 410 cursor_expired branch whose restart serves the current state", async () => {
  const results = await outcomes({
    withheldRecord: { deleted: expiredWithheldCapture(false), reinserted: expiredWithheldCapture(true) },
  });
  assert.equal(outcomeOf(results, DELETED_CASE), "pass");
  assert.equal(outcomeOf(results, REINSERTED_CASE), "pass");
});

it("fails a 410 without the cursor_expired code, and leaves an unread 410 body unverified", async () => {
  for (const code of ["invalid_cursor", null]) {
    // biome-ignore lint/performance/noAwaitInLoops: each variant is judged on its own
    const results = await outcomes({ withheldRecord: { deleted: expiredWithheldCapture(false, code) } });
    assert.equal(outcomeOf(results, DELETED_CASE), "fail");
  }
  const unread = await outcomes({ withheldRecord: { deleted: expiredWithheldCapture(false, false) } });
  assert.equal(outcomeOf(unread, DELETED_CASE), "not-verified");
});

it("fails a 410 branch whose restart serves the deleted record as live or loses the reinserted one", async () => {
  const stale = { ...expiredWithheldCapture(false), current: withheldCapture(true).current };
  assert.equal(outcomeOf(await outcomes({ withheldRecord: { deleted: stale } }), DELETED_CASE), "fail");
  const lost = { ...expiredWithheldCapture(true), current: withheldCapture(false).current };
  assert.equal(outcomeOf(await outcomes({ withheldRecord: { reinserted: lost } }), REINSERTED_CASE), "fail");
});

it("leaves the 410 branch unverified when no restart was recorded", async () => {
  const noRestart = { ...expiredWithheldCapture(false), current: [] };
  assert.equal(outcomeOf(await outcomes({ withheldRecord: { deleted: noRestart } }), DELETED_CASE), "not-verified");
  const badCodeNoRestart = { ...expiredWithheldCapture(false, "invalid_cursor"), current: [] };
  assert.equal(outcomeOf(await outcomes({ withheldRecord: { deleted: badCodeNoRestart } }), DELETED_CASE), "fail");
});

for (const [name, endpoint] of [
  ["origin", { baseUrl: "https://other-rs.example" }],
  ["query base", { queryBase: "/different/query" }],
] as const) {
  it(`leaves both owner sync archives unverified on a different target ${name}`, async () => {
    const results = await outcomes(
      { ownerViewSync: ownerViewSync(), withheldRecord: { deleted: withheldCapture(false) } },
      endpoint
    );
    assert.deepEqual(
      [outcomeOf(results, OWNER_VIEW_CASE), outcomeOf(results, DELETED_CASE)],
      ["not-verified", "not-verified"]
    );
  });
}

it("requires the archived stream name to identify one resource in the configured route", async () => {
  const result = await outcomes({ withheldRecord: { deleted: withheldCapture(false, ".") } });
  assert.equal(outcomeOf(result, DELETED_CASE), "not-verified");
});

for (const [name, token] of [
  ["beginning", sha("beginning")],
  ["a page cursor", sha("original")],
] as const) {
  it(`leaves withheld-record evidence unverified when its original checkpoint is ${name}`, async () => {
    const capture = withheldCapture(true);
    const [, terminal] = capture.original;
    const [resume] = capture.next;
    assert.ok(terminal && "nextCheckpointSha256" in terminal && resume);
    terminal.nextCheckpointSha256 = token;
    resume.checkpointSha256 = token;
    const results = await outcomes({ withheldRecord: { reinserted: capture } });
    assert.equal(outcomeOf(results, REINSERTED_CASE), "not-verified");
  });
}

it("skips withheld-record evidence when the session link, scope or lifecycle controls are absent", async () => {
  const deleted = withheldCapture(false);
  const reinserted = withheldCapture(true);
  const noTrial = await outcomes({ withheldRecord: {} });
  assert.equal(outcomeOf(noTrial, DELETED_CASE), "not-verified");
  assert.equal(outcomeOf(noTrial, REINSERTED_CASE), "not-verified");

  const wrongCheckpoint = edited(deleted, (draft) =>
    Object.assign(draft.next[0] ?? {}, { checkpointSha256: sha("checkpoint issued at 20") })
  );
  const wrongScope = edited(deleted, (draft) =>
    Object.assign(draft.next[0]?.context ?? {}, { ownerScopeSha256: sha("another owner scope") })
  );
  const wrongEndpoint = edited(deleted, (draft) =>
    Object.assign(draft.next[0]?.context ?? {}, { path: "/query/streams/another-stream/records" })
  );
  const missingEndpoint = edited(deleted, (draft: Loose) => {
    draft.seed.context.origin = undefined;
  });
  const wrongSource = edited(deleted, (draft) =>
    Object.assign(draft.mutations.entries[0] ?? {}, { source: "another source" })
  );
  const missingStable = { ...deleted, current: [] };
  for (const capture of [wrongCheckpoint, wrongScope, wrongEndpoint, missingEndpoint, wrongSource, missingStable]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each variant must independently be inconclusive.
    const result = await outcomes({ withheldRecord: { deleted: capture } });
    assert.equal(outcomeOf(result, DELETED_CASE), "not-verified");
  }
  const missingUpsert = { ...reinserted, mutations: deleted.mutations };
  assert.equal(
    outcomeOf(await outcomes({ withheldRecord: { reinserted: missingUpsert } }), REINSERTED_CASE),
    "not-verified"
  );
  const changedUpsert = edited(reinserted, (draft) =>
    Object.assign(draft.mutations.entries[1] ?? {}, { dataSha256: sha("different projection") })
  );
  assert.equal(
    outcomeOf(await outcomes({ withheldRecord: { reinserted: changedUpsert } }), REINSERTED_CASE),
    "not-verified"
  );
});

// No evaluator returns problems together with findings: every one returns an
// empty findings list when the artifact is unusable. So a violation cannot
// share an evaluation with an artifact problem today. This pins the safe
// reading for any future evaluator that did: the artifact problem wins.
it("an artifact problem is never outweighed by a violated finding in the same evaluation", () => {
  const verdict = evidenceVerdict({
    problems: ["The artifact has no AS records."],
    findings: [{ facet: "endpoint", detail: "returned 405", state: "violated" }],
  });
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified");
});

it("fails a withheld deletion that the fresh control still serves and the next session never reports", async () => {
  const deleted = withheldCapture(false);
  const stillServed = edited(deleted, (draft) => {
    Object.assign(draft.next[0] ?? {}, { rows: [] });
    const victim = {
      object: "record",
      instanceId: draft.seed.instanceId,
      stream: draft.seed.context.stream,
      id: draft.seed.victimId,
      dataSha256: draft.seed.victimDataSha256,
      emittedAt: T0,
    };
    const [stable] = draft.current[0]?.rows ?? [];
    draft.current = [
      {
        ...draft.current[0],
        hasMore: true,
        nextCursorSha256: sha("fresh"),
        nextCheckpointSha256: undefined,
        rows: [stable],
      },
      {
        ...draft.current[0],
        cursorSha256: sha("fresh"),
        sentAt: T0 + 100,
        receivedAt: T0 + 101,
        hasMore: false,
        rows: [victim],
      },
    ] as typeof draft.current;
  });
  assert.equal(outcomeOf(await outcomes({ withheldRecord: { deleted: stillServed } }), DELETED_CASE), "fail");
});

it("fails a withheld reinsertion that the fresh control never serves after it committed", async () => {
  const reinserted = withheldCapture(true);
  const lost = edited(reinserted, (draft) => {
    Object.assign(draft.next[0] ?? {}, { rows: [] });
    const [first] = draft.current;
    draft.current = [{ ...first, hasMore: false, nextCursorSha256: undefined, rows: [first?.rows?.[0]] }] as never;
    Object.assign(draft.current[0] ?? {}, { nextCheckpointSha256: sha("checkpoint issued at 90"), sentAt: T0 + 90 });
  });
  assert.equal(outcomeOf(await outcomes({ withheldRecord: { reinserted: lost } }), REINSERTED_CASE), "fail");
});
