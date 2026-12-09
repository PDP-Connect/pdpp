// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { CaseVerdict } from "../src/harness/runner.ts";
import { interimLegacyCaseVerdict, interimLegacyOutcome } from "../src/report/interim-legacy.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { CLIENT_DISCONNECT_CASES } from "../src/tests/client-disconnect.ts";
import { CONTINUOUS_TOKEN_RECOMMENDATION_CASES } from "../src/tests/continuous-token-recommendations.ts";
import { PROVIDER_NATIVE_SOURCE_CASES } from "../src/tests/source-provider-native.ts";
import { RESERVED_SOURCE_NAME_CASES } from "../src/tests/source-reserved-names.ts";

test("A5: source evidence names the missing publisher input and preserves a decided result", async () => {
  const [native] = PROVIDER_NATIVE_SOURCE_CASES;
  const [reserved] = RESERVED_SOURCE_NAME_CASES;
  assert.ok(native && reserved);
  const identifier = "https://fixture.invalid/records";
  const declaration = { source: { kind: "provider_native", id: identifier } };
  const runNative = (acceptedResourceIdentifier?: string): Promise<AssertionOutcome> =>
    Reflect.apply(native.run, undefined, [{ kind: "sourceArtifacts", declaration, acceptedResourceIdentifier }]);

  const missing = await runNative();
  assert.equal(missing.outcome, "not-run");
  assert.equal(missing.reason.code, "input:acceptedResourceIdentifier");
  assert.equal(interimLegacyOutcome({ caseId: native.caseId, ...missing }).outcome, "not-verified");
  assert.equal((await runNative(identifier)).outcome, "pass");
  assert.equal((await runNative("https://fixture.invalid/other")).outcome, "fail");

  const platformFields: AssertionOutcome = await Reflect.apply(reserved.run, undefined, [
    { kind: "sourceArtifacts", declaration },
  ]);
  assert.equal(platformFields.outcome, "not-run");
  assert.equal(platformFields.reason.code, "input:platformFieldNames");
});

test("A5: disconnect diagnostics request the real observation control, not suite changes", async () => {
  const [disconnect] = CLIENT_DISCONNECT_CASES;
  assert.ok(disconnect);
  const result: CaseVerdict = await Reflect.apply(disconnect.run, undefined, [{}]);
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason.code, "control:captureDisconnectFlow");
  assert.equal(interimLegacyCaseVerdict(result).outcome, "not-verified");
});

test("A5: missing, undecided and refused renewal evidence have distinct reasons", async () => {
  const [, renewal] = CONTINUOUS_TOKEN_RECOMMENDATION_CASES;
  assert.ok(renewal);
  const run = (status?: number): Promise<CaseVerdict> =>
    Reflect.apply(renewal.run, undefined, [
      {
        adapter: {
          lifecycleDeployment: {
            adapterId: "inert",
            operationSurfaces: ["fixture"],
            storageSurfaces: ["memory"],
            failureDomains: ["test"],
            open: async () => ({
              issue: async () => ({
                accessToken: "access-fixture",
                refreshToken: "refresh-fixture",
                tokenResponseBody: { access_token: "access-fixture" },
              }),
              ...(status === undefined
                ? {}
                : {
                    exchangeRefresh: async () => ({ status, tokenResponseBody: {} }),
                  }),
              close: async () => undefined,
            }),
          },
        },
      },
    ]);
  const missing = await run();
  assert.equal(missing.outcome, "not-run");
  assert.equal(missing.reason.code, "control:exchangeRefresh");

  for (const undecided of await Promise.all([429, 500, 503].map((status) => run(status)))) {
    assert.equal(undecided.outcome, "inconclusive");
    assert.equal(undecided.reason.code, "rerun");
    assert.equal(interimLegacyCaseVerdict(undecided).outcome, "not-verified");
  }

  const refused = await run(403);
  assert.equal(refused.outcome, "not-run");
  assert.equal(refused.reason.code, "product-answered:exchangeRefresh");
  assert.equal(interimLegacyCaseVerdict(refused).outcome, "not-verified");
});
