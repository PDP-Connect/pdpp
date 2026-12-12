// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-14 malformed permissions: issuance is a decoded credential or grant, not a status class. An observed
// wrong structured rejection fails even without a working ordinary control.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { PROCESSING_REFUSAL } from "../src/tests/processing-refusal.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

interface Answer {
  readonly body: unknown;
  readonly status: number;
}
const refusal: Answer = { status: 400, body: { error: "invalid_authorization_details" } };

/** The fixture with `ordinary` answering the ordinary request and `malformed` each malformed-permission one. */
function run(ordinary: (clean: Answer) => Answer, malformed: (clean: Answer, index: number) => Answer) {
  const deployment = createLifecycleDeployment();
  let attempt = 0;
  const adapter = {
    lifecycleDeployment: {
      ...deployment,
      async open(now: number): Promise<LifecycleFixture | null> {
        const fixture = await deployment.open(now);
        const { authorizeDetails, ordinaryDetail } = fixture ?? {};
        if (!(fixture && authorizeDetails && ordinaryDetail)) {
          return fixture;
        }
        return {
          ...fixture,
          authorizeDetails: async (details) => {
            const clean = await authorizeDetails(details);
            if (details.length === 1 && details[0] === ordinaryDetail) {
              return ordinary(clean);
            }
            attempt += 1;
            return malformed(clean, attempt);
          },
        };
      },
    },
  } as TargetAdapter;
  return runCase(PROCESSING_REFUSAL, makeContext(adapter, []));
}

describe("AS-14 malformed permissions: observed answers decide before a missing control", () => {
  it("passes the clean fixture", async () => {
    const result = await run(
      (clean) => clean,
      (clean) => clean
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
  it("does not call a redirect that carries no credential an issuance", async () => {
    const result = await run(
      (clean) => clean,
      (clean, index) => (index === 1 ? { status: 302, body: {} } : clean)
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("still fails a credential beside any status", async () => {
    for (const status of [200, 302, 400]) {
      // biome-ignore lint/performance/noAwaitInLoops: each status owns its own fixture.
      const result = await run(
        (clean) => clean,
        (clean, index) => (index === 1 ? { status, body: { access_token: "issued" } } : clean)
      );
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${status}: ${legacyDetail(result)}`);
    }
  });
  it("fails a wrong structured rejection although the ordinary control returned no token", async () => {
    const result = await run(
      () => ({ status: 500, body: {} }),
      (clean, index) => (index === 2 ? { status: 400, body: { error: "invalid_request" } } : clean)
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("leaves all-clean refusals unverified when the ordinary control returned no token", async () => {
    const result = await run(
      () => ({ status: 500, body: {} }),
      () => refusal
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("leaves an undecodable 5xx answer unverified, not failed", async () => {
    const result = await run(
      (clean) => clean,
      (clean, index) => (index === 1 ? { status: 500, body: "Internal Server Error" } : clean)
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});
