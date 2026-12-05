// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The final approval artifact case must not pass on present-but-empty facts, or
// when the requested `until` bound is missing from the artifact.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GrantRequest, StagedApproval } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";

const UNTIL = /until/u;
const CASE_ID = "AS-15/final-approval-artifact-carries-resolved-terms";

type Mutate = (artifact: Record<string, unknown>) => Record<string, unknown>;

class Reshaped extends ReferenceTargetAdapter {
  requests: GrantRequest[] = [];
  readonly hideGrant: boolean;
  readonly mutate: Mutate;
  constructor(mutate: Mutate, hideGrant: boolean) {
    super();
    this.mutate = mutate;
    this.hideGrant = hideGrant;
  }
  override async stageApproval(request: GrantRequest): Promise<StagedApproval | null> {
    this.requests.push(request);
    const staged = await super.stageApproval(request);
    if (!staged) {
      return staged;
    }
    const artifact = (await staged.approvalArtifact?.()) as Record<string, unknown>;
    return {
      ...staged,
      approvalArtifact: () => Promise.resolve(this.mutate(artifact)),
      approve: async (...args) => {
        const issued = await staged.approve(...args);
        if (!(issued && this.hideGrant)) {
          return issued;
        }
        const { rawGrant: _hidden, ...visible } = issued;
        return visible;
      },
    };
  }
}

async function run(mutate: Mutate, hideGrant: boolean) {
  const adapter = new Reshaped(mutate, hideGrant);
  const { streams } = await adapter.setup();
  try {
    const found = CONSENT_ARTIFACT_CASES.find((candidate) => candidate.caseId === CASE_ID);
    assert.ok(found);
    const result = await runCase(found, makeContext(adapter, streams));
    return { result, adapter };
  } finally {
    await adapter.teardown();
  }
}

const identity: Mutate = (artifact) => artifact;

describe("AS-15 final approval artifact: empty facts and a dropped until bound are not a pass", () => {
  it("fails an artifact whose instance ids, purpose and client are present but empty when no grant body is exposed", async () => {
    const { result } = await run((artifact) => {
      const streams = (artifact.streams as Record<string, unknown>[]).map((stream) => ({
        ...stream,
        instance_ids: [],
      }));
      return { ...artifact, streams, purpose: "", client: {} };
    }, true);
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("passes the unaltered artifact when the grant body is exposed", async () => {
    const { result } = await run(identity, false);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });

  it("requests an until bound and fails an artifact that drops it", async () => {
    const { result, adapter } = await run((artifact) => {
      const streams = (artifact.streams as Record<string, unknown>[]).map((stream) => ({ ...stream, until: null }));
      return { ...artifact, streams };
    }, false);
    assert.ok(adapter.requests[0]?.timeConstraint?.to, "the request must carry an until bound");
    assert.equal(result.outcome, "fail", result.detail ?? "");
    assert.match(result.detail ?? "", UNTIL);
  });
});
