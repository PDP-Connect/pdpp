// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A declaration case's positive control passes only on a structured acceptance
// decision. A control reported as accepted with a 503 or a redirect status is
// not an acceptance, so a refusal of the negative then proves nothing.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  DeclarationOutcome,
  SeededStream,
  SourceDeclarationSubmission,
  TargetAdapter,
} from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { DECLARATION_TRUST_CASES } from "../src/tests/declaration-trust.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "items", fields: ["id", "title"] } as unknown as SeededStream;
const REFUSED: DeclarationOutcome = {
  accepted: false,
  status: 400,
  errorCode: "invalid_source_declaration",
  retainedContent: [{ name: "items", fields: ["id", "title"] }],
};

function adapterWith(control: DeclarationOutcome): TargetAdapter {
  let calls = 0;
  return {
    baseUrl: "http://127.0.0.1:1",
    capabilities: {},
    providerNativeResourceId: "https://resource.example/pdpp",
    submitDeclaration: (_submission: SourceDeclarationSubmission) => {
      calls += 1;
      return Promise.resolve(calls === 1 ? control : REFUSED);
    },
  } as unknown as TargetAdapter;
}

describe("declaration-trust positive control must be a decision", () => {
  for (const conformanceCase of DECLARATION_TRUST_CASES) {
    for (const control of [
      { accepted: true, status: 503 },
      { accepted: true, status: 302 },
    ] as const) {
      it(`${conformanceCase.caseId}: control {accepted:true,status:${control.status}} is not a pass`, async () => {
        const result = await runCase(conformanceCase, makeContext(adapterWith(control), [STREAM]));
        assert.equal(legacyOutcomeName(result.outcome), "not-verified");
      });
    }
    it(`${conformanceCase.caseId}: a 200 control with a structured refusal still passes`, async () => {
      const result = await runCase(
        conformanceCase,
        makeContext(adapterWith({ accepted: true, status: 200, decisionSource: "in-process-fixture" }), [STREAM])
      );
      assert.equal(legacyOutcomeName(result.outcome), "pass");
    });
  }
});
