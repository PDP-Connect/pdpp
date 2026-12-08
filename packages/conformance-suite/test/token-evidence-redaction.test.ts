// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Reports are shareable: token responses must not copy credentials into them.
// Run the real cases and report assembler against the local reference adapter,
// with inert secrets added at its token-response boundary. A helper-only test
// would miss evidence copied directly by a case. No live server is contacted.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GrantRequest, IssuedGrant } from "../src/harness/adapter.ts";
import { ALL_CASES, runSuite } from "../src/suite.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";

class CredentialResponseAdapter extends ReferenceTargetAdapter {
  private readonly mismatch: boolean;
  private readonly cacheControl: string | undefined;

  constructor(mismatch: boolean, cacheControl?: string) {
    super();
    this.mismatch = mismatch;
    this.cacheControl = cacheControl;
  }

  override async issueGrant(request: GrantRequest): Promise<IssuedGrant | null> {
    const grant = await super.issueGrant(request);
    assert.ok(grant);
    const body = grant.tokenResponseBody as Record<string, unknown>;
    const details = body.authorization_details as { type: string; grant: Record<string, unknown> }[];
    return {
      ...grant,
      tokenResponseBody: {
        ...body,
        access_token: "SENTINEL-AT",
        refresh_token: "SENTINEL-RT",
        id_token: "SENTINEL-ID",
        ...(this.mismatch
          ? {
              authorization_details: details.map((detail) => ({
                ...detail,
                grant: { ...detail.grant, access_mode: "single_use" },
              })),
            }
          : {}),
      },
      tokenResponseHeaders: {
        "cache-control": this.cacheControl ?? (this.mismatch ? "public" : "no-store"),
        pragma: this.mismatch ? "cache" : "no-cache",
        Authorization: "Bearer SENTINEL-H",
        "Set-Cookie": "session=SENTINEL-H",
      },
    };
  }
}

describe("token credentials never enter serialized conformance reports", () => {
  for (const suffix of ["forbids-caching", "carries-granted-authorization-details"]) {
    for (const mismatch of [false, true]) {
      it(`redacts ${suffix} on ${mismatch ? "failure" : "success"}`, async () => {
        const requirement = suffix === "forbids-caching" ? "AS-9" : "AS-32";
        const conformanceCase = ALL_CASES.find((c) => c.caseId === `${requirement}/token-response-${suffix}`);
        assert.ok(conformanceCase);
        const report = await runSuite(new CredentialResponseAdapter(mismatch), [conformanceCase]);
        const result = report.requirements.flatMap((r) => r.cases).find((c) => c.caseId === conformanceCase.caseId);
        assert.equal(result?.outcome, mismatch ? "fail" : "pass", result?.detail ?? "(no detail)");
        assert.ok(result?.evidence?.length, "keep evidence of what the case checked");
        // Match cli.ts's report-file serialization, including its trailing newline.
        const serialized = `${JSON.stringify(report, null, 2)}\n`;
        for (const sentinel of ["SENTINEL-AT", "SENTINEL-RT", "SENTINEL-ID", "SENTINEL-H"]) {
          assert.equal(serialized.includes(sentinel), false, `report leaked ${sentinel}`);
        }
      });
    }
  }
});

describe("cache header failures show the received values", () => {
  const caseId = "AS-9/token-response-forbids-caching";
  const detailFor = async (adapter: CredentialResponseAdapter) => {
    const conformanceCase = ALL_CASES.find((c) => c.caseId === caseId);
    assert.ok(conformanceCase);
    const report = await runSuite(adapter, [conformanceCase]);
    const result = report.requirements.flatMap((r) => r.cases).find((c) => c.caseId === caseId);
    assert.equal(result?.outcome, "fail");
    return result?.detail ?? "";
  };

  it("includes the received Cache-Control and Pragma values", async () => {
    const detail = await detailFor(new CredentialResponseAdapter(true));
    assert.ok(detail.includes(`Cache-Control: no-store (got "public")`), detail);
    assert.ok(detail.includes(`Pragma: no-cache (got "cache")`), detail);
  });

  it("truncates a long received value to 120 characters", async () => {
    const detail = await detailFor(new CredentialResponseAdapter(true, "x".repeat(500)));
    assert.ok(detail.includes(`"${"x".repeat(120)}…"`), detail);
    assert.equal(detail.includes("x".repeat(121)), false);
  });
});

it("a lookalike or a quoted value does not fulfill Cache-Control: no-store", async () => {
  const conformanceCase = ALL_CASES.find((c) => c.caseId === "AS-9/token-response-forbids-caching");
  assert.ok(conformanceCase);
  for (const value of ["x-no-store", 'other="x, no-store, y"']) {
    // biome-ignore lint/performance/noAwaitInLoops: Check each independent captured header.
    const report = await runSuite(new CredentialResponseAdapter(false, value), [conformanceCase]);
    const reported = report.requirements.flatMap(({ cases }) => cases);
    assert.equal(reported.find(({ caseId }) => caseId === conformanceCase.caseId)?.outcome, "fail", value);
  }
});
