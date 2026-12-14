// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/suspicious/noUnnecessaryConditions: the receipt checkers take untyped adapter data, so the tests pass partial and absent receipts.

import assert from "node:assert/strict";
import test from "node:test";

import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { SIGNED_BLOB_EXPIRY_CASES } from "../src/tests/signed-blob-expiry.ts";
import { retiredPublicLifecycleOutcomes } from "../src/tests/token-family.ts";
import { behind } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

interface Verdict {
  readonly outcome: string;
}
interface Result {
  readonly byRecord?: Readonly<Record<string, Verdict>>;
}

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
  // The fifth argument is AS-39's further query arms (the expired and superseded tokens), here observed passing. The
  // target's report rides along after them and is ignored: the function takes no report.
  return Reflect.apply(retiredPublicLifecycleOutcomes, undefined, [
    deciding,
    deciding,
    deciding,
    deciding,
    [deciding, deciding],
    observation,
  ]) as Result;
}

test("AS-39 is never decided by a target's own report of the lifecycle clauses it cannot show over HTTP", () => {
  // Every arm the run observed passes: the case judges only those arms, whatever the target says. The unobserved clauses
  // are their own records, and the report passes AS-39 only with them (summary-components-1212.test.ts).
  for (const report of [undefined, lifecycle, { ...lifecycle, coveringQueryStates: false }]) {
    const record = historicalOutcome(report).byRecord?.["AS-39"];
    assert.equal(legacyOutcomeName(record?.outcome), "pass", JSON.stringify(report));
  }
  assert.equal(historicalOutcome(lifecycle).byRecord?.["7.21-6"]?.outcome, "pass");
  // An observed contradiction still fails it.
  const failing: AssertionOutcome = {
    outcome: "fail",
    detail: "refused",
    evidence: [{ source: "GET /introspect", observation: "refused" }],
  };
  const contradiction = Reflect.apply(retiredPublicLifecycleOutcomes, undefined, [
    failing,
    deciding,
    deciding,
    deciding,
  ]) as Result;
  assert.equal(contradiction.byRecord?.["AS-39"]?.outcome, "fail");
});

const local = {
  kinds: [
    {
      independentlyCorrelated: true,
      source: "local-validation",
      returnedKind: "client",
      dispatchedAs: "client",
      status: 200,
    },
    {
      independentlyCorrelated: true,
      source: "local-validation",
      returnedKind: "owner",
      dispatchedAs: "owner",
      status: 200,
    },
  ],
  lifetime: {
    independentlyCorrelated: true,
    validationStartedAt: 1000,
    decisionAt: 61_001,
    expiresAt: null,
    withinWindowControl: true,
    use: "refused-expired-result",
    status: 403,
  },
};

async function localOutcome(observation?: unknown): Promise<Result> {
  const family = { capturedLocalTokenValidation: async () => observation } as unknown as Parameters<
    NonNullable<typeof FAMILY_CASES.resources>[number]["run"]
  >[0];
  const run = async (caseId: string) => {
    const selected = FAMILY_CASES.resources?.find((entry) => entry.caseId === caseId);
    assert.ok(selected, caseId);
    // Without a capture the case names the separated fixture it lacks; that is Not verified, never a verdict.
    return (await selected.run(family).catch(() => ({ outcome: "not-verified" }))) as Result & Verdict;
  };
  const kinds = await run("8.L1958a/separated-introspection-selects-token-kind");
  const lifetime = await run("S10-token-security-5/separated-delayed-answers-expire-before-use");
  return {
    byRecord: {
      "8.L1958a": kinds.byRecord?.["8.L1958a"] ?? { outcome: "not-verified" },
      "S10-token-security-5": lifetime.byRecord?.["S10-token-security-5"] ?? lifetime,
    },
  };
}

test("local validation decides its kind and lifetime only from correlated controls", async () => {
  const verified = await localOutcome(local);
  assert.equal(verified.byRecord?.["8.L1958a"]?.outcome ?? "not-verified", "pass");
  assert.equal(verified.byRecord?.["S10-token-security-5"]?.outcome, "pass");
  const missing = await localOutcome();
  assert.equal(legacyOutcomeName(missing.byRecord?.["8.L1958a"]?.outcome), "not-verified");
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
  const selected = SIGNED_BLOB_EXPIRY_CASES.find(
    (entry) => entry.caseId === "RS-18/loopback-signed-url-expires-by-grant-deadline"
  );
  assert.ok(selected);
  const noNetwork = (): never => {
    throw new Error("A receipt must not trigger a request");
  };
  const adapter = {
    capabilities: { blobs: true },
    families: { resources: { reviewReceipts: { signedLinkExpiry: { grant: observation } } } },
  } as unknown as TargetAdapter;
  return (await selected.run({
    adapter,
    streams: [],
    streamWith: () => undefined,
    path: noNetwork,
    wellKnownPath: noNetwork,
  } as Parameters<typeof selected.run>[0])) as Verdict & Result;
}

test("a redacted independent deadline receipt is judged without using the link", async () => {
  const passed = await opaqueOutcome(receipt);
  assert.equal(passed.outcome, "pass");
  assert.equal(passed.byRecord?.["RS-18d"]?.outcome, "pass");
  assert.equal((await opaqueOutcome()).outcome, "not-run");
  assert.equal(
    (
      await opaqueOutcome({
        ...receipt,
        atDeadline: { ...receipt.atDeadline, status: 200, matchesKnownBytes: true },
      })
    ).byRecord?.["RS-18d"]?.outcome,
    "fail"
  );
  assert.equal(
    (
      await opaqueOutcome({
        ...receipt,
        atDeadline: { ...receipt.atDeadline, status: 410 },
      })
    ).outcome,
    "not-run"
  );
});

test("the freshness receipt distinguishes an early publication and an outside-scope change", async () => {
  // This pure checker supplements the integrated existing-entrypoint tests above.
  const modulePath = "../src/harness/resource-review-receipts.ts";
  const { judgeScopedFreshness } = (await import(modulePath)) as {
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
  assert.equal(judgeScopedFreshness()["8.L2195d"]?.outcome, "not-run");
  assert.equal(
    judgeScopedFreshness({ ...observed, whileOpen: { ...observed.whileOpen, reported: 3600 } })["8.L2195d"]?.outcome,
    "fail"
  );
  assert.equal(
    judgeScopedFreshness({
      ...observed,
      outside: { ...observed.outside, after: { ...observed.outside.after, reported: 3600 } },
    })["8.L2187a"]?.outcome,
    "fail"
  );
});

test("a frozen-projection receipt is judged only when independently correlated (Core 2110)", async () => {
  const modulePath = "../src/harness/resource-review-receipts.ts";
  const { judgeMetadataRevision } = (await import(modulePath)) as {
    judgeMetadataRevision: (receipt?: unknown) => Verdict;
  };
  const fingerprint = (digit: string) => ({ status: 200, fingerprint: digit.repeat(64) });
  const revision = {
    provenance: "independent-authorized-capture",
    before: fingerprint("a"),
    sameGrantAfter: fingerprint("a"),
    newGrantControl: fingerprint("b"),
  };
  assert.equal(judgeMetadataRevision(revision).outcome, "pass");
  assert.equal(judgeMetadataRevision({ ...revision, sameGrantAfter: fingerprint("b") }).outcome, "fail");
  assert.equal(judgeMetadataRevision({ ...revision, newGrantControl: fingerprint("a") }).outcome, "not-run");
});

const DIRECT_DELIVERY = /answered 200 with the blob bytes and no Location header/u;

async function withoutExpiryFixture(family: ResourcesFamily, caseId: string) {
  const selected = SIGNED_BLOB_EXPIRY_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(selected);
  const adapter = { capabilities: { blobs: true }, families: { resources: family } } as unknown as TargetAdapter;
  return (await selected.run({
    adapter,
    streams: [],
    streamWith: () => undefined,
    path: (value: string) => value,
    wellKnownPath: () => "",
  } as Parameters<typeof selected.run>[0])) as Verdict & Result;
}

test("a target that delivers blobs directly is Not applicable on the signed-URL expiry records, and one that redirects is not", async () => {
  await behind({}, async (family) => {
    for (const kind of ["cache", "introspection", "token", "grant"]) {
      // biome-ignore lint/performance/noAwaitInLoops: each case gets its own read.
      const result = await withoutExpiryFixture(family, `RS-18/loopback-signed-url-expires-by-${kind}-deadline`);
      assert.equal(result.outcome, "not-applicable", `${kind}: ${JSON.stringify(result)}`);
      assert.match(JSON.stringify(result), DIRECT_DELIVERY, kind);
    }
  });
  await behind(
    {
      answer: ({ url }) =>
        url.pathname.includes("/blobs/")
          ? { status: 302, headers: { location: "http://127.0.0.1:9/storage?sig=x" }, body: "" }
          : undefined,
    },
    async (family) => {
      const result = await withoutExpiryFixture(family, "RS-18/loopback-signed-url-expires-by-cache-deadline");
      assert.equal(result.outcome, "not-run", JSON.stringify(result));
    }
  );
});
