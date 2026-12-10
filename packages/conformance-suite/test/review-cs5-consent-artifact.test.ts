// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The final approval artifact case must not pass on present-but-empty facts, or
// when the requested `until` bound is missing from the artifact.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GrantRequest, IssuedGrant, StagedApproval } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";

const UNTIL = /until/u;
const CASE_ID = "AS-15/final-approval-artifact-carries-resolved-terms";

type Mutate = (artifact: Record<string, unknown>) => Record<string, unknown>;

class Reshaped extends SelfTestAdapter {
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
    const raw = (await staged.approvalArtifact?.()) as Record<string, unknown>;
    // Known floor of the seeded notes stream. Supply the observed row independently from the grant.
    const streams = (raw.streams as Record<string, unknown>[]).map((row) => ({
      ...row,
      required_fields: ["id", "title"],
    }));
    const artifact = { ...raw, streams };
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

describe("AS-3 client claims stay outside the resolved grant", () => {
  const CLAIMS_CASE = "AS-3/client-claims-stay-outside-the-resolved-grant";
  class Leaky extends SelfTestAdapter {
    readonly leak: Record<string, unknown>;
    constructor(leak: Record<string, unknown>) {
      super();
      this.leak = leak;
    }
    override async issueGrant(request: GrantRequest): Promise<IssuedGrant | null> {
      const issued = await super.issueGrant(request);
      return (
        issued && {
          ...issued,
          rawGrant: { ...((issued.rawGrant as object | undefined) ?? { grant_id: "g" }), ...this.leak },
        }
      );
    }
  }
  async function runClaims(leak: Record<string, unknown>) {
    const adapter = new Leaky(leak);
    const { streams } = await adapter.setup();
    try {
      const found = CONSENT_ARTIFACT_CASES.find((candidate) => candidate.caseId === CLAIMS_CASE);
      assert.ok(found);
      return await runCase(found, makeContext(adapter, streams));
    } finally {
      await adapter.teardown();
    }
  }

  it("fails a client_claims member whose commitments are truncated, so the exact sentences are absent", async () => {
    const result = await runClaims({ client_claims: { commitments: ["Data used only for this study"] } });
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
  it("fails a nested client_claims member carrying a paraphrase", async () => {
    const result = await runClaims({ metadata: { client_claims: ["only for this study"] } });
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
  it("passes a grant with no client_claims member and none of the sentences", async () => {
    const result = await runClaims({});
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });

  class Unreadable extends SelfTestAdapter {
    readonly body: (grantId: string) => unknown;
    constructor(body: (grantId: string) => unknown) {
      super();
      this.body = body;
    }
    override async issueGrant(request: GrantRequest): Promise<IssuedGrant | null> {
      const issued = await super.issueGrant(request);
      return issued && { ...issued, rawGrant: this.body(issued.grantId) };
    }
  }
  const UNREADABLE: readonly (readonly [string, (grantId: string) => unknown])[] = [
    ["null", () => null],
    ["an empty object", () => ({})],
    ["an error body", () => ({ error: "server_error" })],
    ["a grant of another id", () => ({ grant_id: "other", streams: [] })],
    ["a grant without streams", (grantId) => ({ grant_id: grantId })],
  ];
  for (const [label, body] of UNREADABLE) {
    it(`is not-run, never a pass, when the approval surface hands back ${label} as the grant`, async () => {
      const adapter = new Unreadable(body);
      const { streams } = await adapter.setup();
      try {
        const found = CONSENT_ARTIFACT_CASES.find((candidate) => candidate.caseId === CLAIMS_CASE);
        assert.ok(found);
        const result = await runCase(found, makeContext(adapter, streams));
        assert.equal(result.outcome, "not-run", result.detail ?? "");
      } finally {
        await adapter.teardown();
      }
    });
  }
});

it("fails an artifact missing required_fields even when all the approved fields appear", async () => {
  const { result } = await run((artifact) => {
    const streams = (artifact.streams as Record<string, unknown>[]).map(({ required_fields: _floor, ...row }) => row);
    return { ...artifact, streams };
  }, false);
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

it("AS-15 accepts an approval artifact that binds the floor under its own field name", async () => {
  const { result } = await run(
    (artifact) => ({
      ...artifact,
      streams: (artifact.streams as Record<string, unknown>[]).map(({ required_fields, ...row }) => ({
        ...row,
        requiredFields: required_fields,
      })),
    }),
    false
  );
  assert.equal(result.outcome, "pass", result.detail ?? "");
});
