// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core item 20 "requires fresh authorization": the verdict rests on an observed new authorization, not on the refusal label.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import { freshAuthorizationOutcome, TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const DATA_ACCESS = "https://pdpp.dev/data-access";
type Args = Parameters<typeof freshAuthorizationOutcome>;

const granted = (grantId: string) => ({
  status: 200,
  headers: new Headers(),
  json: {
    access_token: `access-${grantId}`,
    refresh_token: `refresh-${grantId}`,
    authorization_details: [{ type: DATA_ACCESS, grant: { grant_id: grantId, access_mode: "continuous" } }],
  },
});
const refused = { status: 400, headers: new Headers(), json: { error: "invalid_grant" } };
const reissued = { status: 200, headers: new Headers(), json: { access_token: "again", refresh_token: "again" } };

const run = (exchange: unknown, refresh: unknown) =>
  freshAuthorizationOutcome(
    { ordinaryDetail: { type: DATA_ACCESS } } as unknown as Args[0],
    { exchange: async () => exchange, refresh: async () => refresh } as unknown as Args[1],
    "revoked-grant",
    "revoked-refresh"
  );

test("a new grant with the revoked family still refused is the observed fresh authorization", async () => {
  assert.equal((await run(granted("new-grant"), refused)).outcome, "pass");
});

test("a revoked family that works again after a new authorization fails AS-20", async () => {
  assert.equal((await run(granted("new-grant"), reissued)).outcome, "fail");
});

test("a refused new authorization, or the same grant again, observes no fresh authorization", async () => {
  assert.equal((await run(refused, refused)).outcome, "inconclusive");
  assert.equal((await run(granted("revoked-grant"), refused)).outcome, "inconclusive");
});

test("the clean stand-in's AS-20 pass cites the single-use, continuous and fresh-authorization decisions", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === "AS-20/token-family-no-single-use-refresh-token");
  assert.ok(testCase);
  const peer = await startClientFixture();
  try {
    const result = (await runLegacyFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } })).find(
      ({ caseId }) => caseId.endsWith("@AS-20")
    );
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
    const sources = (result?.evidence ?? []).map(({ source }) => source);
    for (const source of [
      "Single-use token response",
      "Single-use response plus continuous refresh rotation and replay handling",
      "Fresh authorization after the family was revoked",
    ]) {
      assert.ok(sources.includes(source), `${source} in ${sources.join(" | ")}`);
    }
  } finally {
    await peer.close();
  }
});
