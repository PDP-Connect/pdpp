// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Oracle-discrimination proof for RS-2/client-claims-do-not-change-enforcement.
//
// Protected risk: the case passes against a resource server that lets a request's client
// claims change what a grant serves. The bundled server never reads claims, so the fault is
// injected at the adapter: a grant whose request carried claims is issued for every field. That is what an RS enforcing from the claims would serve. The clean run passes.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { GrantRequest, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CLAIMS_ENFORCEMENT_CASES } from "../src/tests/client-claims-enforcement.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const [conformanceCase] = CLIENT_CLAIMS_ENFORCEMENT_CASES;

type Change = "none" | "widen";

async function outcome(change: Change) {
  assert.ok(conformanceCase);
  const fixture = new SelfTestAdapter();
  const { streams } = await fixture.setup();
  const stream = streams.find((candidate) => candidate.fields.length >= 2);
  assert.ok(stream);
  const adapter: TargetAdapter = Object.create(fixture, {
    issueGrant: {
      configurable: true,
      value: (request: GrantRequest) => {
        if (!request.clientClaims || change === "none") {
          return fixture.issueGrant(request);
        }
        return fixture.issueGrant({ ...request, streams: [{ name: stream.name, fields: [...stream.fields] }] });
      },
    },
  });
  try {
    return await runCase(conformanceCase, makeContext(adapter, streams));
  } finally {
    await fixture.teardown();
  }
}

it("RS-2 client-claims case passes when claims change nothing the RS serves", async () => {
  const result = await outcome("none");
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("RS-2 withholds the verdict when the AS issues different grants to the two trials", async () => {
  const result = await outcome("widen");
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
