// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { grantTermDifferences } from "../src/harness/approved-grant-terms.ts";
import { adapterStep } from "../src/harness/case-stop.ts";
import { grantSchemaViolations } from "../src/harness/grant-schema.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";

const marker = "INJECTED-MARKER";

test("a refused setup names the member and status without carrying peer text", async () => {
  const refused = await adapterStep("authorization.review", () =>
    Promise.resolve(new Response(marker, { status: 400 }))
  ).catch((error: unknown) => error);
  assert.ok(refused instanceof ProductAnswer);
  assert.ok(refused.message.includes("authorization.review"));
  assert.ok(refused.message.includes("400"));
  assert.ok(!JSON.stringify([refused.message, refused.exchange]).includes(marker));
});

test("grant shape violations retain the field but not peer values or unknown member spellings", () => {
  const violations = grantSchemaViolations({
    version: marker,
    retention: { max_duration: "P2D", on_expiry: "delete", [marker]: true },
  });
  assert.ok(violations.some(({ path }) => path === "version"));
  assert.ok(violations.some(({ path }) => path.startsWith("retention.")));
  assert.ok(!JSON.stringify(violations).includes(marker));
});

test("frozen grant term mismatches retain known member categories but not peer input", () => {
  const differences = grantTermDifferences(
    { access_mode: marker, streams: [{ name: marker }], [marker]: true },
    { accessMode: "continuous", processingPermissions: [], purposeCode: "https://fixture.invalid/purpose", streams: [] }
  );
  assert.ok(differences.some((item) => item.includes("access_mode")));
  assert.ok(differences.some((item) => item.includes("stream")));
  assert.ok(!JSON.stringify(differences).includes(marker));
});
