// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { missingRecoveryOwnershipEvidence } from "../src/tests/lifecycle-recovery.ts";

test("owner verification is not run when either independent ownership control is missing", () => {
  assert.equal(missingRecoveryOwnershipEvidence(false, false)?.outcome, "not-run");
  assert.equal(missingRecoveryOwnershipEvidence(true, false)?.outcome, "not-run");
  assert.equal(missingRecoveryOwnershipEvidence(false, true)?.outcome, "not-run");
  assert.equal(missingRecoveryOwnershipEvidence(true, true), null);
});
