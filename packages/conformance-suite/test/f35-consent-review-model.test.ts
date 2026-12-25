// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 6.3-2 claim binding for the digest-bearing data/policy envelope (approvalArtifactFormat "digest-data-policy-v1"):
// the rendered claims must be bound exactly and attributed to the requester the review names.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GrantRequest, StagedApproval } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";

const CASE_ID = "AS-15/rendered-client-claims-bound-with-attribution";
const COMMITMENTS = [
  "Data used only for this study and deleted at its conclusion.",
  "No third-party sharing of any record retrieved under this grant.",
];
const REQUESTER = { client_id: "client-x", display_name: "Client X" };

class ReviewModelAdapter extends SelfTestAdapter {
  private readonly review: Record<string, unknown>;
  private readonly issuedRevision: string | undefined;

  constructor(review: Record<string, unknown>, issuedRevision: string | undefined = "rev-1") {
    super();
    this.review = review;
    this.issuedRevision = issuedRevision;
  }
  override async stageApproval(request: GrantRequest): Promise<StagedApproval | null> {
    const staged = await super.stageApproval(request);
    if (!staged) {
      return staged;
    }
    return {
      ...staged,
      requestClientId: "client-x",
      approvalArtifactFormat: "digest-data-policy-v1",
      ...(this.issuedRevision === undefined ? {} : { reviewRevision: this.issuedRevision }),
      approvalArtifact: async () => this.review,
    };
  }
}

async function run(review: Record<string, unknown>, issuedRevision?: string) {
  const adapter = new ReviewModelAdapter(review, issuedRevision);
  const { streams } = await adapter.setup();
  try {
    const found = CONSENT_ARTIFACT_CASES.find((candidate) => candidate.caseId === CASE_ID);
    assert.ok(found);
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

const bound = {
  review_digest: "rev-1",
  requester: REQUESTER,
  client_claims: { attributed_to: "Client X", commitments: [...COMMITMENTS] },
};

describe("f35 consent review model claim binding", () => {
  it("passes claims that are exact and attributed to the requester the review names", async () => {
    const result = await run(bound);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });

  it("fails when the commitments are not exactly the submitted ones", async () => {
    const result = await run({
      ...bound,
      client_claims: { attributed_to: "Client X", commitments: [COMMITMENTS[0]] },
    });
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("fails when the claims are attributed to a name other than the requester's display name", async () => {
    const result = await run({
      ...bound,
      client_claims: { attributed_to: "Someone Else", commitments: [...COMMITMENTS] },
    });
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("is inconclusive when the review renders no client claims", async () => {
    const { client_claims: _omitted, ...withoutClaims } = bound;
    const result = await run(withoutClaims);
    assert.equal(result.outcome, "inconclusive", result.detail ?? "");
  });

  it("is inconclusive when the review digest does not match the issued revision", async () => {
    const result = await run({ ...bound, review_digest: "rev-other" });
    assert.equal(result.outcome, "inconclusive", result.detail ?? "");
  });
});
