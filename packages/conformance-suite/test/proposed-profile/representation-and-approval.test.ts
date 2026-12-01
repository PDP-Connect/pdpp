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
  const decision = {
    subject: "subject-1",
    grantor: "representative-1",
    capacity: "https://example.test/capacities/guardian",
    client: "example-client",
    purpose: "personalization",
    accessMode: "continuous",
    fields: ["id", "title"],
    instanceIds: ["instance-1"],
    resources: ["playlist-1"],
    temporalBounds: { since: "2026-01-01", until: "2027-01-01" },
    retention: "30 days",
    renderedClaim: "Example Client will send a monthly report.",
  };
  const clientGrant = {
    subject: { id: decision.subject },
    client: { client_id: decision.client },
    grantors: [{ id: decision.grantor, capacity: decision.capacity }],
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

  const { renderedClaim: _, ...incomplete } = decision;
  assert.throws(
    () => checkApprovalEvidence({ ...capture, displayed: incomplete }, expected, verifyApproval),
    INCOMPLETE_DISPLAY
  );
  const changed = { ...decision, retention: "90 days" };
  const wrongSignatures = [
    sign(null, encode(changed), approver.privateKey),
    sign(null, encode(decision), authorizationServer.privateKey),
  ];
  for (const signature of wrongSignatures) {
    assert.throws(() => checkApprovalEvidence({ ...capture, signature }, expected, verifyApproval), {
      message: "the approver's signature must authenticate the displayed decision",
    });
  }
  const leaked = { ...clientGrant, extensions: { approvalEvidence: capture.signature } };
  assert.throws(
    () => checkApprovalEvidence({ ...capture, clientGrant: leaked }, expected, verifyApproval),
    PRIVATE_EVIDENCE_LEAK
  );
});
