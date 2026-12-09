// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The final approval artifact and the client claims are judged on the terms they state, not on one envelope.
// Core Section 7.2 names the facts the artifact carries and Section 6 requires claims attributed to the
// client, but neither defines member names. These cases feed a body shaped as an assessed product shapes
// it (requester, data.streams[].time_constraint, policy.retention, client_claims.attributed_to a display
// name) and check each verdict.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GrantRequest, StagedApproval } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";

const TERMS_CASE = "AS-15/final-approval-artifact-carries-resolved-terms";
const CLAIMS_CASE = "AS-15/rendered-client-claims-bound-with-attribution";
const DISPLAY_NAME = "Conformance Client Display Name";

type Vana = Record<string, unknown>;
interface SyntheticRow {
  fields: string[];
  instance_ids: string[];
  name: string;
  resources: unknown[];
  since: string | null;
  temporal_field: string | null;
  until: string | null;
}
interface SyntheticArtifact {
  client: { client_id: string };
  client_claims?: { commitments: string[] };
  grant_expiry: string;
  purpose: string;
  retention: unknown;
  review_revision: string;
  streams: SyntheticRow[];
}
type Shape = (body: Vana) => Vana;

/** Re-envelope the self-test artifact the way a product with its own shape does, with no declared format. */
class VanaShaped extends SelfTestAdapter {
  readonly shape: Shape;
  readonly withClientId: boolean;
  constructor(shape: Shape, withClientId = true) {
    super();
    this.shape = shape;
    this.withClientId = withClientId;
  }
  override async stageApproval(request: GrantRequest): Promise<StagedApproval | null> {
    const staged = await super.stageApproval(request);
    if (!staged) {
      return staged;
    }
    const raw = (await staged.approvalArtifact?.()) as SyntheticArtifact;
    const body: Vana = {
      requester: { client_id: raw.client.client_id, display_name: DISPLAY_NAME },
      data: {
        expires_at: raw.grant_expiry,
        streams: raw.streams.map((row: SyntheticRow) => ({
          name: row.name,
          fields: row.fields,
          instance_ids: row.instance_ids,
          resources: row.resources,
          required_fields: ["id", "title"],
          ...(row.temporal_field
            ? { time_constraint: { field: row.temporal_field, since: row.since, until: row.until } }
            : {}),
        })),
      },
      policy: { purpose_code: raw.purpose, retention: raw.retention },
      ...(raw.client_claims
        ? { client_claims: { attributed_to: DISPLAY_NAME, commitments: raw.client_claims.commitments } }
        : {}),
      review_digest: raw.review_revision,
    };
    const { approvalArtifactFormat: _format, requestClientId, ...rest } = staged;
    return {
      ...rest,
      ...(this.withClientId && requestClientId ? { requestClientId } : {}),
      approvalArtifact: () => Promise.resolve(this.shape(body)),
    };
  }
}

async function run(caseId: string, shape: Shape, withClientId = true) {
  const adapter = new VanaShaped(shape, withClientId);
  const { streams } = await adapter.setup();
  try {
    const found = CONSENT_ARTIFACT_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(found);
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

const same: Shape = (body) => body;
const policyOf = (body: Vana) => body.policy as Record<string, unknown>;

describe("AS-15 final approval artifact in a product's own envelope", () => {
  it("passes when the retention and time bounds are stated under the product's own members", async () => {
    const result = await run(TERMS_CASE, same);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });
  it("fails when the retention duration differs from the approved terms", async () => {
    const result = await run(TERMS_CASE, (body) => ({
      ...body,
      policy: { ...policyOf(body), retention: { max_duration: "P1D", on_expiry: "delete" } },
    }));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
  it("does not fail when no retention can be located, because an unmatched rendering is not an omission", async () => {
    const result = await run(TERMS_CASE, (body) => ({
      ...body,
      policy: { purpose_code: policyOf(body).purpose_code },
    }));
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when retention appears only in a record outside the policy", async () => {
    const result = await run(TERMS_CASE, (body) => ({
      ...body,
      policy: { purpose_code: policyOf(body).purpose_code },
      unrelated: { notes: { retention: policyOf(body).retention } },
    }));
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when the stream's time bounds appear only in a record outside data.streams", async () => {
    const result = await run(TERMS_CASE, (body) => {
      const data = body.data as { streams: Record<string, unknown>[] };
      const [row] = data.streams;
      const { time_constraint: constraint, ...bare } = row as Record<string, unknown>;
      return {
        ...body,
        data: { ...data, streams: [bare, ...data.streams.slice(1)] },
        unrelated: { history: [{ name: row?.name, time_constraint: constraint }] },
      };
    });
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when the requester record names a different client than the request", async () => {
    const result = await run(TERMS_CASE, (body) => ({
      ...body,
      requester: { ...(body.requester as object), client_id: "some-other-client" },
    }));
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
});

describe("AS-15 review record binding", () => {
  it("is not run for the lifecycle terms when the target supplies no client id", async () => {
    const result = await run(TERMS_CASE, same, false);
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when a duplicate row for the selected stream contradicts the first", async () => {
    const result = await run(TERMS_CASE, (body) => {
      const data = body.data as { streams: Record<string, unknown>[] };
      const [row] = data.streams;
      const other = {
        ...row,
        time_constraint: { field: "x", since: "2001-01-01T00:00:00Z", until: "2002-01-01T00:00:00Z" },
      };
      return { ...body, data: { ...data, streams: [row as Record<string, unknown>, other] } };
    });
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("fails when the review revision at review_digest differs from the issued one", async () => {
    const result = await run(CLAIMS_CASE, (body) => ({ ...body, review_digest: "stale-revision" }));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
  it("is not run when a differing revision sits in a record bound to another client", async () => {
    const result = await run(CLAIMS_CASE, (body) => ({
      ...body,
      requester: { ...(body.requester as object), client_id: "some-other-client" },
      review_digest: "stale-revision",
    }));
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when attribution equals the request client id but the requester record is another client's", async () => {
    const result = await run(CLAIMS_CASE, (body) => {
      const requester = body.requester as { client_id: string };
      return {
        ...body,
        requester: { ...requester, client_id: "some-other-client" },
        client_claims: { ...(body.client_claims as object), attributed_to: requester.client_id },
      };
    });
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
});

describe("AS-15 client claims attribution in a product's own envelope", () => {
  it("passes when the claims are attributed to the display name the artifact binds to the client id", async () => {
    const result = await run(CLAIMS_CASE, same);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });
  it("fails when the claims are attributed to a different name than the client's", async () => {
    const result = await run(CLAIMS_CASE, (body) => ({
      ...body,
      client_claims: { ...(body.client_claims as object), attributed_to: "Someone Else" },
    }));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
  it("fails when the commitments differ from the submitted ones", async () => {
    const result = await run(CLAIMS_CASE, (body) => ({
      ...body,
      client_claims: { attributed_to: DISPLAY_NAME, commitments: ["Paraphrase."] },
    }));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
  it("is not run when the artifact binds no name for the client", async () => {
    const result = await run(CLAIMS_CASE, (body) => ({ ...body, requester: undefined }));
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when the revision is carried in an unrelated member and not by review_digest", async () => {
    const result = await run(CLAIMS_CASE, (body) => {
      const { review_digest: digest, ...rest } = body;
      return { ...rest, unrelated: { token: digest } };
    });
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when the name sits in an unrelated nested record, not the requester record", async () => {
    const result = await run(CLAIMS_CASE, (body) => {
      const requester = body.requester as { client_id: string };
      return {
        ...body,
        requester: { client_id: requester.client_id },
        unrelated: { other: { client_id: requester.client_id, display_name: DISPLAY_NAME } },
      };
    });
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when the requester record is bound to a different client id", async () => {
    const result = await run(CLAIMS_CASE, (body) => ({
      ...body,
      requester: { ...(body.requester as object), client_id: "some-other-client" },
    }));
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when claims sit in an unrelated nested record, not at the top of the review", async () => {
    const result = await run(CLAIMS_CASE, (body) => {
      const { client_claims: claims, ...rest } = body;
      return { ...rest, unrelated: { client_claims: claims } };
    });
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
  it("is not run when the target supplies no client id", async () => {
    const result = await run(CLAIMS_CASE, same, false);
    assert.equal(result.outcome, "not-run", result.detail ?? "");
  });
});
