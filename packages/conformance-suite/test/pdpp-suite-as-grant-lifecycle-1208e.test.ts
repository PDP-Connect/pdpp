// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const RECORD = "7-1714-0";
const CASE = "7-1714-0/lifecycle-write-needs-current-authentication";
const GRANT_REPLY = /HTTP 200.*grants=present/u;
const AUTH_REFUSAL = /HTTP 401/u;

test("a registered case decides current lifecycle-write authentication", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  assert.ok(TOKEN_LIFECYCLE_CASES.some(({ caseId }) => caseId === CASE));
  assert.equal(plan.entries.find(({ record }) => record.id === RECORD)?.kind, "cases");
});

for (const mode of ["public", "confidential"] as const) {
  for (const fault of [false, true]) {
    test(`current write authentication is judged for ${mode}; seeded fault: ${fault}`, async () => {
      const current = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === CASE);
      const sibling = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("S10-revocation-13/"));
      assert.ok(current && sibling);
      const registration =
        mode === "confidential" ? { clientId: "fixture-client", clientSecret: "synthetic fixture secret" } : undefined;
      const peer = await startClientFixture(undefined, registration);
      const realFetch = globalThis.fetch;
      let injected = 0;
      globalThis.fetch = async (input, init) => {
        const observed = new Request(input, init);
        const response = await realFetch(input, init);
        if (!fault || new URL(observed.url).pathname !== "/grant-lifecycle") {
          return response;
        }
        const form = new URLSearchParams(await observed.text());
        if (form.get("pdpp_disposition") !== "delete" || injected !== 0) {
          return response;
        }
        const grantId = form.get("grant_id");
        assert.ok(grantId);
        injected += 1;
        // The otherwise identical unauthenticated write is falsely accepted on the wire.
        return Response.json({ grants: [{ grant_id: grantId, read_state: "revoked", held_data: "erase" }] });
      };
      try {
        const adapter = { families: { tokens: peer.tokenLifecycle } };
        const [outcome] = await runFamilyAssertions(current, adapter);
        assert.equal(outcome?.outcome, fault ? "fail" : "pass", JSON.stringify(outcome));
        if (outcome?.outcome === "pass") {
          const replies = outcome.evidence.filter(({ source }) => source === "POST lifecycle endpoint");
          assert.equal(replies.length, 4, "before query, refused write, after query, accepted write");
          assert.match(replies[1]?.observation ?? "", mode === "public" ? GRANT_REPLY : AUTH_REFUSAL);
          assert.match(replies[3]?.observation ?? "", GRANT_REPLY);
        }
        assert.equal(injected, fault ? 1 : 0);
        const [other] = await runFamilyAssertions(sibling, adapter);
        assert.equal(other?.outcome, "pass", JSON.stringify(other));
      } finally {
        globalThis.fetch = realFetch;
        await peer.close();
      }
    });
  }
}

test("a public write needs an observed ending before it can test revoked authentication", async () => {
  const current = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === CASE);
  assert.ok(current);
  const peer = await startClientFixture();
  try {
    const family = peer.tokenLifecycle;
    assert.ok(family.controls);
    const tokens = {
      ...family,
      controls: { ...family.controls, endGrant: () => Promise.resolve() },
    };
    const [outcome] = await runFamilyAssertions(current, { families: { tokens } });
    assert.equal(legacyOutcomeName(outcome?.outcome), "not-verified", JSON.stringify(outcome));
  } finally {
    await peer.close();
  }
});
