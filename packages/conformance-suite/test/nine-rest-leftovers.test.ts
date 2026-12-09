// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { INTROSPECTION_CASES } from "../src/tests/resource-family-introspection.ts";
import { SIGNED_BLOB_EXPIRY_CASES } from "../src/tests/signed-blob-expiry.ts";
import { retiredPublicLifecycleOutcomes } from "../src/tests/token-family.ts";

type Verdict = { readonly outcome: string };
type Result = { readonly byRecord?: Readonly<Record<string, Verdict>> };

const deciding: AssertionOutcome = {
  outcome: "pass",
  evidence: [{ source: "independent inert test fixture", observation: "decided" }],
};

const lifecycle = {
  storage: { inspected: 2, representation: "digests-only" },
  disablement: { coveredIssuedCredential: true, previouslyPresented: false, decision: "refused-because-disabled" },
  retry: { independentClientGrantPairs: 2, coveredFullRetryIntervals: true, admission: "each-admitted" },
  advertisedAndProvided: true,
  indistinguishableInvalidGrant: true,
  firstReceiptReportedOnly: true,
  coveringQueryStates: true,
  currentWriteAuthentication: true,
};

function historicalOutcome(observation?: unknown): Result {
  return Reflect.apply(retiredPublicLifecycleOutcomes, undefined, [deciding, deciding, deciding, deciding, observation]) as Result;
}

test("AS-39 only credits an independently observed complete lifecycle, and fails a storage violation", () => {
  assert.equal(historicalOutcome(lifecycle).byRecord?.["AS-39"]?.outcome, "pass");
  assert.equal(historicalOutcome().byRecord?.["AS-39"]?.outcome, "not-verified");
  assert.equal(historicalOutcome({ ...lifecycle, coveringQueryStates: undefined }).byRecord?.["AS-39"]?.outcome, "not-verified");
  assert.equal(historicalOutcome({ ...lifecycle, coveringQueryStates: false }).byRecord?.["AS-39"]?.outcome, "fail");
  const contradiction = historicalOutcome({
    ...lifecycle,
    storage: { ...lifecycle.storage, representation: "raw-token-retained" },
  });
  assert.equal(contradiction.byRecord?.["AS-39"]?.outcome, "fail");
  assert.equal(contradiction.byRecord?.["7.21-6"]?.outcome, "pass");
});

const local = {
  kinds: [
    { independentlyCorrelated: true, source: "local-validation", returnedKind: "client", dispatchedAs: "client", status: 200 },
    { independentlyCorrelated: true, source: "local-validation", returnedKind: "owner", dispatchedAs: "owner", status: 200 },
  ],
  lifetime: {
    independentlyCorrelated: true, validationStartedAt: 1000, decisionAt: 61001, expiresAt: null,
    withinWindowControl: true, use: "refused-expired-result", status: 403,
  },
};

async function localOutcome(observation?: unknown): Promise<Result> {
  const selected = INTROSPECTION_CASES.find((entry) => entry.caseId === "8.L1958a/local-validation-decides-kind-and-lifetime");
  if (!selected) return {};
  const family = { capturedLocalTokenValidation: async () => observation } as unknown as Parameters<typeof selected.run>[0];
  return await selected.run(family) as Result;
}

test("local validation decides its kind and lifetime only from correlated controls", async () => {
  const verified = await localOutcome(local);
  assert.equal(verified.byRecord?.["8.L1958a"]?.outcome ?? "not-verified", "pass");
  assert.equal(verified.byRecord?.["S10-token-security-5"]?.outcome, "pass");
  const missing = await localOutcome();
  assert.equal(missing.byRecord?.["8.L1958a"]?.outcome, "not-verified");
  const contradicted = await localOutcome({
    ...local,
    kinds: [local.kinds[0], { ...local.kinds[1], dispatchedAs: "client" }],
    lifetime: { ...local.lifetime, status: 200, use: "used-original-result" },
  });
  assert.equal(contradicted.byRecord?.["8.L1958a"]?.outcome, "fail");
  assert.equal(contradicted.byRecord?.["S10-token-security-5"]?.outcome, "fail");
});

const receipt = {
  provenance: "independent-authorized-capture",
  deadlines: { cache: null, introspection: 550, token: 500, grant: 400 },
  before: { at: 399, status: 200, matchesKnownBytes: true },
  atDeadline: { at: 400, status: 404, matchesKnownBytes: false },
  fresh: { at: 400, status: 200, matchesKnownBytes: true },
};

async function opaqueOutcome(observation?: typeof receipt) {
  const selected = SIGNED_BLOB_EXPIRY_CASES.find((entry) => entry.caseId === "RS-18/loopback-signed-url-expires-by-grant-deadline");
  assert.ok(selected);
  const noNetwork = (): never => { throw new Error("A receipt must not trigger a request"); };
  const adapter = {
    capabilities: { blobs: true },
    families: { resources: { reviewReceipts: { signedLinkExpiry: { grant: observation } } } },
  } as unknown as TargetAdapter;
  return await selected.run({
    adapter,
    streams: [],
    streamWith: () => undefined,
    path: noNetwork,
    wellKnownPath: noNetwork,
  } as Parameters<typeof selected.run>[0]) as Verdict & Result;
}

test("a redacted independent deadline receipt is judged without using the link", async () => {
  const passed = await opaqueOutcome(receipt);
  assert.equal(passed.outcome, "pass");
  assert.equal(passed.byRecord?.["RS-18d"]?.outcome, "pass");
  assert.equal((await opaqueOutcome()).outcome, "not-verified");
  assert.equal((await opaqueOutcome({
    ...receipt, atDeadline: { ...receipt.atDeadline, status: 200, matchesKnownBytes: true },
  })).byRecord?.["RS-18d"]?.outcome, "fail");
  assert.equal((await opaqueOutcome({
    ...receipt, atDeadline: { ...receipt.atDeadline, status: 410 },
  })).outcome, "not-verified");
});

test("the freshness receipt distinguishes an early publication and an outside-scope change", async () => {
  // This pure checker supplements the integrated existing-entrypoint tests above.
  const modulePath = "../src/harness/resource-review-receipts.ts";
  const { judgeScopedFreshness } = await import(modulePath) as {
    judgeScopedFreshness: (receipt?: unknown) => Readonly<Record<string, Verdict>>;
  };
  const observed = {
    provenance: "independent-authorized-capture",
    granularitySeconds: 3600,
    olderSuccessAt: 100,
    laterSuccessAt: 3700,
    whileOpen: { at: 3800, status: 200, reported: 0 },
    afterClose: { at: 7200, status: 200, reported: 3600 },
    outside: { successAt: 3900, after: { at: 4000, status: 200, reported: 0 } },
  };
  const verified = judgeScopedFreshness(observed);
  assert.equal(verified["8.L2195d"]?.outcome, "pass");
  assert.equal(verified["8.L2187a"]?.outcome, "pass");
  assert.equal(judgeScopedFreshness()["8.L2195d"]?.outcome, "not-verified");
  assert.equal(judgeScopedFreshness({ ...observed, whileOpen: { ...observed.whileOpen, reported: 3600 } })["8.L2195d"]?.outcome, "fail");
  assert.equal(judgeScopedFreshness({ ...observed, outside: { ...observed.outside, after: { ...observed.outside.after, reported: 3600 } } })["8.L2187a"]?.outcome, "fail");
});
