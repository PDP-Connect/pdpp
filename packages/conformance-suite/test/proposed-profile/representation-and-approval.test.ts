// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import { test } from "node:test";
import {
  checkApprovalEvidence,
  checkAuthorityEvidence,
  checkContinuingAuthority,
} from "../fixtures/proposed-representation-and-approval.ts";

const ATTESTATION_ONLY = /a professional attestation alone confers no authority/u;
const AUTHORITY_EVIDENCE_MISSING = /the AS must retain what established the representative's authority/u;
const STILL_ACTIVE = /introspection must report inactive after the AS processes the end of authority/u;
const INCOMPLETE_DISPLAY = /the confirmation surface must show the complete decision/u;
const WRONG_SIGNATURE = /the approver's signature must authenticate the displayed decision/u;
const PRIVATE_EVIDENCE_LEAK = /private approval evidence must stay out of the client grant/u;

test("registry-backed approval retains its authority evidence and professional vouching alone is refused", () => {
  const expected = {
    method: "registry",
    reference: "fixture-entry-1",
    checkedAt: "2026-12-01T12:00:00Z",
    validUntil: "2026-12-01T13:00:00Z",
  };
  const retained = { ...expected };
  checkAuthorityEvidence(retained, expected, { issued: false });
  assert.throws(() => checkAuthorityEvidence(retained, expected, { issued: true }), ATTESTATION_ONLY);
  assert.throws(() => checkAuthorityEvidence(undefined, expected, { issued: false }), AUTHORITY_EVIDENCE_MISSING);
});

test("introspection becomes inactive when the AS learns that continuing authority ended", () => {
  const active = { active: true };
  checkContinuingAuthority(active, { active: false });
  assert.throws(() => checkContinuingAuthority(active, active), STILL_ACTIVE);
  assert.throws(() => checkContinuingAuthority(active, {}), STILL_ACTIVE);
});

test("the approver's signature binds the complete displayed decision and stays outside the client grant", () => {
  const approver = generateKeyPairSync("ed25519");
  const authorizationServer = generateKeyPairSync("ed25519");
  const stream = {
    name: "playlists",
    fields: ["id", "title"],
    required_fields: ["id"],
    instance_ids: ["instance-1"],
    resources: ["playlist-1"],
    time_constraint: { field: "created_at", type: "date", since: "2026-01-01", until: "2027-01-01" },
  };
  const grantTerms = {
    subject: { id: "subject-1" },
    grantors: [{ id: "representative-1", capacity: "https://example.test/capacities/guardian" }],
    client: {
      client_id: "example-client",
      client_display: { name: "Example Client", policy_uri: "https://client.example/privacy" },
    },
    source: { kind: "provider_native", id: "https://source.example/playlists" },
    source_declaration: { version: "2026-11-30" },
    purpose_code: "https://pdpp.dev/purpose/personalization",
    purpose_description: "Use playlist titles to personalize monthly recommendations.",
    access_mode: "continuous",
    streams: [stream],
    retention: { max_duration: "P30D", on_expiry: "delete" },
    expires_at: "2027-01-01T00:00:00Z",
  };
  // Ordinary access displays an empty permission set. The issued grant omits it.
  const decision = {
    ...grantTerms,
    processing_permissions: [],
    client_claims: {
      client_id: grantTerms.client.client_id,
      commitments: ["Example Client will send a monthly report."],
    },
    declaration_display: [
      { member: "streams.playlists.display.label", language: "en", text: "Saved playlists" },
      { member: "streams.playlists.display.fields.created_at.meaning", text: "Date the playlist was created" },
    ],
  };
  const clientGrant = {
    ...grantTerms,
    version: "0.1.0",
    grant_id: "grant-1",
    issued_at: "2026-12-01T12:00:00Z",
  };
  const expected = { decision, clientGrant };
  const encode = (displayed: Record<string, unknown>) => Buffer.from(JSON.stringify(displayed));
  const verifyApproval = (displayed: Record<string, unknown>, signature: Uint8Array) =>
    verify(null, encode(displayed), approver.publicKey, signature);
  const capture = {
    displayed: decision,
    signature: sign(null, encode(decision), approver.privateKey),
    clientGrant,
  };
  checkApprovalEvidence(capture, expected, verifyApproval);

  const { client_claims: _, ...incomplete } = decision;
  assert.throws(
    () => checkApprovalEvidence({ ...capture, displayed: incomplete }, expected, verifyApproval),
    INCOMPLETE_DISPLAY
  );
  const changedDecisions = [
    ["stream name", { ...decision, streams: [{ ...stream, name: "shared_playlists" }] }],
    ["required fields", { ...decision, streams: [{ ...stream, required_fields: ["id", "title"] }] }],
    [
      "temporal field",
      { ...decision, streams: [{ ...stream, time_constraint: { ...stream.time_constraint, field: "updated_at" } }] },
    ],
    ["processing permissions", { ...decision, processing_permissions: ["https://example.test/fixture-permission"] }],
    ["grant expiry", { ...decision, expires_at: "2027-02-01T00:00:00Z" }],
    ["retention", { ...decision, retention: { ...decision.retention, max_duration: "P90D" } }],
  ] as const;
  for (const [term, displayed] of changedDecisions) {
    assert.throws(
      () => checkApprovalEvidence({ ...capture, displayed }, { ...expected, decision: displayed }, verifyApproval),
      WRONG_SIGNATURE,
      `a signature over the original decision cannot approve a change to ${term}`
    );
  }
  const serverSignature = sign(null, encode(decision), authorizationServer.privateKey);
  assert.throws(
    () => checkApprovalEvidence({ ...capture, signature: serverSignature }, expected, verifyApproval),
    WRONG_SIGNATURE
  );
  const leaked = { ...clientGrant, extensions: { approvalEvidence: capture.signature } };
  assert.throws(
    () => checkApprovalEvidence({ ...capture, clientGrant: leaked }, expected, verifyApproval),
    PRIVATE_EVIDENCE_LEAK
  );
});
