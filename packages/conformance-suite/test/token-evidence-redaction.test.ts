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

  constructor(mismatch: boolean) {
    super();
    this.mismatch = mismatch;
  }

  override async issueGrant(request: GrantRequest): Promise<IssuedGrant | null> {
    const grant = await super.issueGrant(request);
    assert.ok(grant);
    const body = grant.tokenResponseBody as Record<string, unknown>;
    return {
      ...grant,
      tokenResponseBody: {
        ...body,
        access_token: "SENTINEL-AT",
        refresh_token: "SENTINEL-RT",
        id_token: "SENTINEL-ID",
        ...(this.mismatch ? { authorization_details: [{ streams: [{ name: "other", fields: ["id"] }] }] } : {}),
      },
      tokenResponseHeaders: {
        "cache-control": this.mismatch ? "public" : "no-store",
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
        const conformanceCase = ALL_CASES.find((c) => c.caseId === `AS-9/token-response-${suffix}`);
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
