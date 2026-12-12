// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-19a (Core 2535): a code is consumed atomically on its first successful redemption. Beyond "never two successes",
// the concurrent probe now needs the other simultaneous attempts refused with invalid_grant and no token, a later
// redemption of the same code refused the same way, and one success in every round.

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const CASE_ID = "AS-19a/token-family-concurrent-code-redemption";

type Edit = "none" | "loser-other-error" | "code-reusable" | "no-success";

/** Forwards every request to the stand-in; edits only authorization-code redemptions, counted per code. */
async function runEdited(t: TestContext, edit: Edit): Promise<readonly AssertionResult[]> {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === CASE_ID);
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, {
    clock: () => Date.parse("2026-12-01T00:00:00Z"),
  });
  const forward = globalThis.fetch;
  const seen = new Map<string, number>();
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const body = typeof init?.body === "string" ? new URLSearchParams(init.body) : undefined;
    const reply = await forward(input, init);
    const code = body?.get("grant_type") === "authorization_code" ? body.get("code") : null;
    if (code === null || edit === "none") {
      return reply;
    }
    const attempt = (seen.get(code) ?? 0) + 1;
    seen.set(code, attempt);
    const json = (await reply.clone().json()) as Record<string, unknown>;
    if (edit === "loser-other-error" && reply.status === 400) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (edit === "code-reusable" && attempt === 5) {
      return Response.json({ access_token: "reissued", token_type: "Bearer", expires_in: 3600 }, { status: 200 });
    }
    if (edit === "no-success" && attempt <= 4 && json.access_token !== undefined) {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    return reply;
  });
  try {
    return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    await peer.close();
  }
}

const outcomeFor = (results: readonly AssertionResult[]) =>
  results.find(({ caseId }) => caseId === `${CASE_ID}@AS-19a`)?.outcome;

for (const [edit, expected] of [
  ["none", "pass"],
  ["loser-other-error", "fail"],
  ["code-reusable", "fail"],
  ["no-success", "inconclusive"],
] as const) {
  test(`AS-19a concurrent probe with ${edit} is ${expected}`, async (t) => {
    const results = await runEdited(t, edit);
    assert.equal(outcomeFor(results), expected, JSON.stringify(results));
  });
}
