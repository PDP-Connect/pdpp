// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

interface RetainedAuthorityEvidence {
  checkedAt: string;
  method: string;
  reference: string;
  validUntil?: string;
}

export function checkAuthorityEvidence(
  retained: RetainedAuthorityEvidence | undefined,
  expected: RetainedAuthorityEvidence,
  professionalAttestationOnly: { issued: boolean }
): void {
  assert.deepEqual(retained, expected, "the AS must retain what established the representative's authority");
  assert.equal(professionalAttestationOnly.issued, false, "a professional attestation alone confers no authority");
}

export function checkContinuingAuthority(before: { active?: boolean }, after: { active?: boolean }): void {
  assert.equal(before.active, true, "the same token must be active while continuing authority holds");
  assert.equal(after.active, false, "introspection must report inactive after the AS processes the end of authority");
}

type Decision = Record<string, unknown>;

export function checkApprovalEvidence(
  captured: { displayed: Decision; signature: Uint8Array; clientGrant: unknown },
  expected: { decision: Decision; clientGrant: unknown },
  verifyApproval: (displayed: Decision, signature: Uint8Array) => boolean
): void {
  assert.deepEqual(captured.displayed, expected.decision, "the confirmation surface must show the complete decision");
  assert.ok(
    verifyApproval(captured.displayed, captured.signature),
    "the approver's signature must authenticate the displayed decision"
  );
  assert.deepEqual(
    captured.clientGrant,
    expected.clientGrant,
    "private approval evidence must stay out of the client grant"
  );
}
