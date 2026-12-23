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
import { artifactStreams, CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";

const UNTIL = /until/u;
const CASE_ID = "AS-15/final-approval-artifact-carries-resolved-terms";

type Mutate = (artifact: Record<string, unknown>) => Record<string, unknown>;

it("reads resolved rows only from the root or the same approval purpose and mode", () => {
  const valid = [{ name: "notes", required_fields: ["id"] }];
  const unrelated = [{ name: "audit" }];
  assert.deepEqual(artifactStreams({ resolved_streams: valid, diagnostics: { resolved_streams: unrelated } }), valid);
  assert.deepEqual(artifactStreams({ approval: { purpose: "fixture", access_mode: "continuous", resolved_streams: valid },
    diagnostics: { resolved_streams: unrelated } }), valid);
  assert.equal(artifactStreams({ purpose: "fixture", access_mode: "continuous",
    diagnostics: { resolved_streams: unrelated } }), undefined);
  assert.deepEqual(artifactStreams({ approval: { purpose: "fixture", access_mode: "continuous", resolved_streams: unrelated } }), unrelated);
});

class Reshaped extends SelfTestAdapter {
  requests: GrantRequest[] = [];
  readonly hideGrant: boolean;
  readonly mutate: Mutate;
  readonly grantExtra: Record<string, unknown>;
  constructor(mutate: Mutate, hideGrant: boolean, grantExtra: Record<string, unknown> = {}) {
    super();
    this.mutate = mutate;
    this.hideGrant = hideGrant;
    this.grantExtra = grantExtra;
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
    const { storedGrant: _storedGrant, ...withoutStoredGrant } = staged;
    return {
      ...(this.hideGrant ? withoutStoredGrant : staged),
      approvalArtifact: () => Promise.resolve(this.mutate(artifact)),
      approve: async (...args) => {
        const issued = await staged.approve(...args);
        if (!issued) {
          return issued;
        }
        const { rawGrant: _hidden, ...visible } = issued;
        if (this.hideGrant) {
          const { tokenResponseBody: _tokenResponseBody, ...withoutTokenResponse } = visible;
          return withoutTokenResponse;
        }
        // The grant this authorization issues, in Core's grant shape: the values the artifact must carry.
        return {
          ...visible,
          rawGrant: {
            grant_id: "g",
            purpose_code: raw.purpose,
            client: { client_id: (raw.client as { client_id: string }).client_id },
            streams: (raw.streams as Record<string, unknown>[]).map(({ name, instance_ids, resources }) => ({
              name,
              instance_ids,
              resources,
            })),
            ...this.grantExtra,
          },
        };
      },
    };
  }
}

async function run(mutate: Mutate, hideGrant: boolean, grantExtra: Record<string, unknown> = {}) {
  const adapter = new Reshaped(mutate, hideGrant, grantExtra);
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
  it("is Not run, not judged by member names, when approval exposes no grant body", async () => {
    const { result } = await run((artifact) => {
      const streams = (artifact.streams as Record<string, unknown>[]).map((stream) => ({
        ...stream,
        instance_ids: [],
      }));
      return { ...artifact, streams, purpose: "", client: {} };
    }, true);
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });

  it("fails an artifact whose instance ids, purpose and client are empty when the grant body is exposed", async () => {
    const { result } = await run((artifact) => {
      const streams = (artifact.streams as Record<string, unknown>[]).map((stream) => ({
        ...stream,
        instance_ids: [],
      }));
      return { ...artifact, streams, purpose: "", client: {} };
    }, false);
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("fails an artifact that states the purpose_code but not the grant's purpose_description (Core 1411)", async () => {
    const extra = { purpose_description: "Study of loan patterns for the library board" };
    assert.equal((await run(identity, false, extra)).result.outcome, "fail");
    const stated = await run((artifact) => ({ ...artifact, purpose_description: extra.purpose_description }), false, extra);
    assert.equal(stated.result.outcome, "pass", stated.result.detail ?? "");
  });

  it("passes the unaltered artifact when the grant body is exposed", async () => {
    const { result } = await run(identity, false);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });

  it("judges the approval's resolved rows, not unrelated streams carrying the opposite time result", async () => {
    const judge = (broken: boolean) => run(({ streams, ...approval }) => {
      const rows = streams as Record<string, unknown>[];
      const changed = rows.map((stream) => ({ ...stream, until: null }));
      return {
        ...approval,
        diagnostics: { streams: broken ? rows : changed },
        resolved_streams: broken ? changed : rows,
      };
    }, false);
    const good = (await judge(false)).result;
    assert.equal(good.outcome, "pass", good.detail ?? "");
    const bad = (await judge(true)).result;
    assert.equal(bad.outcome, "fail", bad.detail ?? "");
    assert.match(bad.detail ?? "", UNTIL);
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

it("does not judge an artifact whose stream row names no required_fields floor: Core 7.2 does not list it among the terms", async () => {
  const { result } = await run((artifact) => {
    const streams = (artifact.streams as Record<string, unknown>[]).map(({ required_fields: _floor, ...row }) => row);
    return { ...artifact, streams };
  }, false);
  assert.equal(result.outcome, "not-run", result.detail ?? "");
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
