// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import type { CaseVerdict, ConformanceCase } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";

const REVOCATION = "https://as.example/revoke";
const LIFECYCLE = "https://as.example/lifecycle";

function caseNamed(caseId: string): ConformanceCase {
  const found = TOKEN_LIFECYCLE_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, `${caseId} is in TOKEN_LIFECYCLE_CASES`);
  return found;
}

/** Runs one deployment case against a stand-in metadata document; the stand-in answers every request with it. */
async function exercise(caseId: string, metadata: Record<string, unknown>): Promise<CaseVerdict> {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => Response.json(metadata)) as typeof fetch;
  try {
    return await caseNamed(caseId).run({
      adapter: {
        lifecycleDeployment: {
          adapterId: "test",
          operationSurfaces: ["operation"],
          storageSurfaces: [],
          failureDomains: ["domain"],
          open: async () => ({
            metadataUrl: "https://as.example/meta",
            revocationUrl: REVOCATION,
            close: async () => undefined,
          }),
        },
      },
    } as unknown as Parameters<ConformanceCase["run"]>[0]);
  } finally {
    globalThis.fetch = original;
  }
}

test("the revocation discovery pass carries the metadata exchange that decided it, and a wrong endpoint still fails", async () => {
  const id = "AS-25/advertises-supported-revocation-endpoint";
  const verdict = await exercise(id, { revocation_endpoint: REVOCATION });
  assert.equal(verdict.outcome, "pass");
  assert.equal("evidence" in verdict ? verdict.evidence?.length : 0, 1);
  assert.equal("evidence" in verdict ? verdict.evidence?.[0]?.response.status : 0, 200);

  const seeded = await exercise(id, { revocation_endpoint: "https://as.example/other" });
  assert.equal(seeded.outcome, "fail");
  assert.equal("evidence" in seeded ? seeded.evidence?.length : 0, 1);
  assert.equal("evidence" in seeded ? seeded.evidence?.[0]?.response.status : 0, 200);
  assert.equal("evidence" in seeded ? seeded.evidence?.[0]?.appended : true, undefined);
});

test("the lifecycle discovery pass carries the metadata exchange that decided it, and a missing endpoint still fails", async () => {
  const id = "AS-39/advertises-valid-lifecycle-endpoint";
  const types = { authorization_details_types_supported: ["https://pdpp.dev/data-access"] };
  const verdict = await exercise(id, { ...types, pdpp_grant_lifecycle_endpoint: LIFECYCLE });
  assert.equal(verdict.outcome, "pass");
  assert.equal("evidence" in verdict ? verdict.evidence?.length : 0, 1);
  assert.equal("evidence" in verdict ? verdict.evidence?.[0]?.response.status : 0, 200);

  const seeded = await exercise(id, types);
  assert.equal(seeded.outcome, "fail");
  assert.equal("evidence" in seeded ? seeded.evidence?.length : 0, 1);
  assert.equal("evidence" in seeded ? seeded.evidence?.[0]?.response.status : 0, 200);
  assert.equal("evidence" in seeded ? seeded.evidence?.[0]?.appended : true, undefined);
});
