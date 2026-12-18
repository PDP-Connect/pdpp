// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import * as ownerScope from "../src/tests/resource-family-authenticated-scope.ts";
import * as cursor from "../src/tests/resource-family-cursor-privacy.ts";
import { FAMILY_AUDIT_PROOFS } from "./fixtures/proof-registry.ts";

test("RS-21c accepts a deterministic opaque sample and still recognizes readable witnesses", () => {
  const samples = (token: (count: number, id: string) => string) =>
    [1, 2].map((count) => {
      const lastRecordId = `record-${count}`;
      return Array.from({ length: 16 }, () => ({ count, lastRecordId, value: token(count, lastRecordId) }));
    });
  const opaque = samples((count) => createHmac("sha256", "synthetic-fixture-key").update(String(count)).digest("hex"));
  const readable = samples((_count, id) => `after-${id}-00000000-0000-0000-0000-000000000000`);
  const offset = samples((count) => Buffer.from(JSON.stringify({ offset: count })).toString("base64url"));
  assert.equal(FAMILY_AUDIT_PROOFS.cursorPosition.record, "RS-21c");
  assert.notEqual(opaque[0]?.[0]?.value, opaque[1]?.[0]?.value);
  assert.equal(cursor.exposesComparedPositions(opaque[0] ?? [], opaque[1] ?? []), false);
  assert.equal(cursor.exposesComparedPositions(readable[0] ?? [], readable[1] ?? []), true);
  assert.equal(cursor.exposesComparedPositions(offset[0] ?? [], offset[1] ?? []), true);
});

test("8.L1960a accepts a structured operation refusal without the expansion error code", () => {
  const error = {
    type: "permission_error",
    code: "owner_operation_denied",
    message: "This owner credential is limited to detail.",
    request_id: "synthetic",
  };
  const refusal = { status: 403, json: { error } };
  assert.equal(FAMILY_AUDIT_PROOFS.ownerOperation.record, "8.L1960a");
  assert.equal(ownerScope.ownerOperationRefused(refusal), true);
  assert.equal(ownerScope.ownerOperationRefused({ status: 200, json: { data: [] } }), false);
  assert.equal(ownerScope.ownerOperationRefused({ ...refusal, json: { error, data: [] } }), false);
});
