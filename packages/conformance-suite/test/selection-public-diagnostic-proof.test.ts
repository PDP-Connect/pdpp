import assert from "node:assert/strict";
import { test } from "node:test";
import { endOfDecision } from "../src/tests/selection-request-shape.ts";

test("selection diagnostics retain the status and the OAuth error, and omit the product's own wording", () => {
  const body = { error: "access_denied", error_description: "synthetic private wording" };
  const result = endOfDecision({ outcome: { status: 400, body } }, { kind: "terminal-error", code: body.error });
  assert.match(result, /HTTP 400; read as a terminal access_denied/);
  assert.doesNotMatch(result, /synthetic private wording/);
});
