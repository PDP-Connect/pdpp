// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { missingRecoveryOwnershipEvidence } from "../src/tests/lifecycle-recovery.ts";

test("owner verification is not run when either independent ownership control is missing", () => {
  const noGrant = "issue returned no grant";
  const noControl = "control stop fixture";
  assert.equal(missingRecoveryOwnershipEvidence(noGrant, noControl)?.outcome, "not-run");
  assert.equal(missingRecoveryOwnershipEvidence(null, noControl)?.outcome, "not-run");
  assert.equal(missingRecoveryOwnershipEvidence(noGrant, null)?.outcome, "not-run");
  assert.equal(missingRecoveryOwnershipEvidence(null, null), null);
});
