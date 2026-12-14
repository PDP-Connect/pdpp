// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-32 wildcard token delivery. An observed field omission in the OAuth result is judged against the
// reviewed field set whatever a separate artifact or a second element shows, and a captured result
// that cannot be compared stays Not verified.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ALL_CASES } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "notes", fields: ["id", "title", "note"] };
const complete = { grant_id: "fixture-grant", streams: [STREAM] };
const incomplete = { ...complete, streams: [{ ...STREAM, fields: ["id", "title"] }] };
const element = (grant: unknown) => ({ type: "https://pdpp.dev/data-access", grant });
const TOKEN_CASE = "AS-32/wildcard-token-grant-preserves-approved-fields";

function delivery(rawGrant: unknown, tokenResponseBody: unknown) {
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.reviewedStreams = () => Promise.resolve([STREAM]);
  adapter.stageApproval = () =>
    Promise.resolve({
      handle: "fixture-review",
      approve: () =>
        Promise.resolve({
          accessToken: "fixture-token",
          grantId: "fixture-grant",
          streams: [STREAM],
          rawGrant,
          tokenResponseBody,
        }),
    });
  const context = makeContext(adapter, [
    {
      ...STREAM,
      primaryKey: ["id"],
      recordCount: 0,
      semantics: "mutable_state",
      expectedUnnarrowedWildcardFields: STREAM.fields,
    },
  ]);
  const found = ALL_CASES.find((candidate) => candidate.caseId === TOKEN_CASE);
  assert.ok(found);
  return runCase(found, context);
}

it("the OAuth grant for the issued id is judged when the result carries a second element", async () => {
  const result = await delivery(complete, {
    authorization_details: [element(incomplete), element({ grant_id: "other-grant", streams: [STREAM] })],
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an OAuth grant missing a reviewed field fails although the approval artifact disagrees", async () => {
  const result = await delivery(incomplete, { authorization_details: [element(incomplete)] });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a complete OAuth grant stays Not verified while the approval artifact disagrees", async () => {
  const result = await delivery(incomplete, { authorization_details: [element(complete)] });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a second element for a different grant leaves the issued grant uncompared", async () => {
  const result = await delivery(complete, {
    authorization_details: [
      element({ grant_id: "other-grant", streams: [STREAM] }),
      element({ grant_id: "another", streams: [STREAM] }),
    ],
  });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a wildcard grant that repeats a field fails even with exactly the approved membership", async () => {
  const repeated = { ...complete, streams: [{ ...STREAM, fields: [...STREAM.fields, "id"] }] };
  const result = await delivery(complete, { authorization_details: [element(repeated)] });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
