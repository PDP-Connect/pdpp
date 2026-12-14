// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/performance/noAwaitInLoops: each inert variant runs through the shared assessment entry point in isolation.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { ResourceReviewReceipts } from "../src/harness/resource-review-receipts.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import type { TopologyDeclaration } from "../src/requirements/applicability.ts";
import { assessFamiliesObserved } from "../src/suite.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

const SHA = (text: string) => createHash("sha256").update(text).digest("hex");
const rangeCase = "8.L2370a/captured-blob-range-advertisement";
const timingCase = "RS-18e/captured-separated-signed-blob-deadline";
const pin = SHA("disposable deployment and blob scope");
const topologySha256 = SHA("independently checked role manifest");
const topology: TopologyDeclaration = {
  state: "separated",
  evidence: [
    { kind: "role-manifest", source: "fixture role manifest", observedState: "separated", sha256: topologySha256 },
  ],
};
const separate = topology;
const role = {
  resourceServerSha256: SHA("RS"),
  authorizationServerSha256: SHA("AS"),
  storageVerifierSha256: SHA("storage verifier"),
};
const knownBytes = "1032547698";
const first = {
  scopeSha256: pin,
  observerSha256: SHA("wire recording"),
  requestSha256: SHA("full synthetic blob read"),
  status: 200,
  bodyHex: knownBytes,
  acceptRanges: "bytes",
};
const second = {
  scopeSha256: pin,
  observerSha256: first.observerSha256,
  requestSha256: SHA("ranged synthetic blob read"),
  status: 206,
  bodyHex: "3254",
  contentRange: "bytes 1-2/5",
  first: 1,
  last: 2,
};
const rangeReceipt = {
  provenance: "independent-authorized-capture",
  namespace: "synthetic-disposable",
  known: { scopeSha256: pin, bodyHex: knownBytes, observerSha256: SHA("fixture setup inventory") },
  full: first,
  range: second,
} as const;

const config = JSON.stringify({ scopeSha256: pin, byteRanges: false });
const unsupported = {
  observerSha256: SHA("independent serving configuration"),
  document: config,
  documentSha256: SHA(config),
};
const fullWithoutHeader = { ...first, acceptRanges: undefined };
const ignoredRange = { ...second, status: 200, bodyHex: knownBytes, contentRange: undefined };

function transaction(name: string, start: number, latency: number) {
  const base = { scopeSha256: pin, lookupSha256: SHA(name), clockSha256: SHA("independent fixture clock") };
  return {
    sent: { ...base, observerSha256: SHA("send observer"), roleSha256: role.resourceServerSha256, at: start },
    received: {
      ...base,
      observerSha256: SHA("receipt observer"),
      roleSha256: role.resourceServerSha256,
      issuerSha256: role.authorizationServerSha256,
      at: start + latency,
      authenticatedActive: true,
      cache: "miss",
      accessExpiresAt: start + 200_000,
      grantExpiresAt: start + 300_000,
    },
    expiry: {
      ...base,
      observerSha256: SHA("expiry observer"),
      roleSha256: role.storageVerifierSha256,
      at: start + latency + 30,
      expiresAt: start + 60_000,
      status: 302,
      independentlyVerified: true,
      matchedKnownBytes: true,
    },
  } as const;
}
const delayed = transaction("delayed lookup", 150_000, 20_000);
const timely = transaction("timely lookup", 250_000, 500);
const timingReceipt = {
  provenance: "independent-authorized-capture",
  namespace: "synthetic-disposable",
  topologySha256,
  roles: role,
  delayed,
  timely,
} as const;

async function observe(caseId: string, reviewReceipts: object, applicability?: TopologyDeclaration) {
  const unexpected = () => assert.fail("the receipt-only assessment prepared a target or opened a live fixture");
  const resources = {
    reviewReceipts,
    beforeCase: unexpected,
    openRecordReads: unexpected,
    openSeparatedResources: unexpected,
    grant: unexpected,
  } as unknown as ResourcesFamily;
  const { family, assessment } = await assessFamiliesObserved(
    {
      targetId: "inert",
      targetVersion: "test",
      families: { resources },
      beginFamilyCase: unexpected,
      disposableTarget: { matches: unexpected, open: unexpected },
      ...(applicability && { applicability: { topology: applicability } }),
    },
    ["resource-server"],
    { group: { family: new Set([caseId]), legacy: new Set() } }
  );
  const result = family[0]?.results[0];
  assert.ok(result, "the receipt-only case must be the canonical assessment case");
  assert.equal(result.caseId, caseId);
  assert.equal(assessment.records.filter(({ record }) => record.id === caseId.split("/")[0]).length, 1);
  return result;
}

function assertNeed(result: Awaited<ReturnType<typeof observe>>, code: string) {
  assert.equal(result.outcome, "not-run", JSON.stringify(result));
  assert.equal(result.reason.code, code);
}

test("range advertisement and restart deadline have only one canonical evidence case each", async () => {
  const cases = FAMILY_CASES.resources ?? [];
  assert.deepEqual(
    cases.filter(({ requirements }) => requirements.some(({ id }) => id === "8.L2370a")).map(({ caseId }) => caseId),
    [rangeCase]
  );
  assert.deepEqual(
    cases.filter(({ requirements }) => requirements.some(({ id }) => id === "RS-18e")).map(({ caseId }) => caseId),
    [timingCase]
  );
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  assert.deepEqual(
    plan.cases
      .filter(({ requirement }) => ["8.L2370a", "RS-18e"].includes(requirement.id))
      .map(({ caseId }) => caseId)
      .sort(),
    [rangeCase, timingCase].sort()
  );
  const verified = await observe(rangeCase, { blobRange: rangeReceipt } satisfies ResourceReviewReceipts);
  assert.equal(verified.outcome, "pass");
  const fail = await observe(rangeCase, { blobRange: { ...rangeReceipt, full: fullWithoutHeader } });
  assert.equal(fail.outcome, "fail");
});

test("range evidence must show the correct partial body, range and shared scope", async () => {
  for (const range of [
    { ...second, bodyHex: "3255" },
    { ...second, contentRange: "bytes 1-2/6" },
    { ...second, scopeSha256: SHA("another blob") },
    { ...second, requestSha256: first.requestSha256 },
  ]) {
    assertNeed(await observe(rangeCase, { blobRange: { ...rangeReceipt, range } }), "input:captured-blob-range");
  }
});

test("unsupported range is not applicable only with corroborating independent configuration", async () => {
  const noRange = { ...rangeReceipt, full: fullWithoutHeader, range: ignoredRange };
  assertNeed(await observe(rangeCase, {}), "control:reviewReceipts.blobRange");
  assertNeed(await observe(rangeCase, { blobRange: noRange }), "input:captured-range-availability");
  const off = await observe(rangeCase, { blobRange: { ...noRange, unsupported } });
  assert.equal(off.outcome, "not-applicable");
  assert.deepEqual(off.condition, { coreLine: 2370, condition: "if range requests are supported" });
  for (const other of [
    { ...unsupported, observerSha256: first.observerSha256 },
    { ...unsupported, documentSha256: SHA("unrelated config") },
    {
      ...unsupported,
      document: JSON.stringify({ scopeSha256: SHA("wrong build"), byteRanges: false }),
      documentSha256: SHA(JSON.stringify({ scopeSha256: SHA("wrong build"), byteRanges: false })),
    },
  ]) {
    assertNeed(
      await observe(rangeCase, { blobRange: { ...noRange, unsupported: other } }),
      "input:captured-range-availability"
    );
  }
});

test("signed deadline accepts original send time and rejects a receipt-time restart", async () => {
  assert.equal((await observe(timingCase, { separatedSignedBlobDeadline: timingReceipt }, separate)).outcome, "pass");
  const restarted = { ...delayed, expiry: { ...delayed.expiry, expiresAt: delayed.received.at + 60_000 } };
  const result = await observe(
    timingCase,
    { separatedSignedBlobDeadline: { ...timingReceipt, delayed: restarted } },
    separate
  );
  assert.equal(result.outcome, "fail");
  assert.ok(result.detail.includes("original introspection send"));
  assert.equal(
    (
      await observe(
        timingCase,
        { separatedSignedBlobDeadline: { ...timingReceipt, delayed: restarted, timely: undefined } },
        separate
      )
    ).outcome,
    "fail"
  );
});

test("missing receipts, verified co-location, unknown topology, and wrong roles do not collapse to one result", async () => {
  assertNeed(await observe(timingCase, {}, separate), "control:reviewReceipts.separatedSignedBlobDeadline");
  const fallback = { separatedSignedBlobDeadline: timingReceipt };
  assertNeed(await observe(timingCase, fallback), "input:signed-blob-separated-topology");
  assertNeed(
    await observe(timingCase, fallback, {
      state: "co-located",
      evidence: [
        { kind: "role-manifest", source: "co-located fixture", observedState: "co-located", sha256: topologySha256 },
      ],
    }),
    "fixture:signed-blob-co-located"
  );
  assertNeed(
    await observe(
      timingCase,
      { separatedSignedBlobDeadline: { ...timingReceipt, topologySha256: SHA("nonmatching manifest") } },
      separate
    ),
    "input:signed-blob-separated-topology"
  );
  const wrongRole = { ...delayed, received: { ...delayed.received, issuerSha256: role.resourceServerSha256 } };
  assertNeed(
    await observe(timingCase, { separatedSignedBlobDeadline: { ...timingReceipt, delayed: wrongRole } }, separate),
    "input:signed-blob-separated-roles"
  );
});

test("transactions with mismatched observations or nondiscriminating clocks cannot prove the deadline", async () => {
  for (const expiry of [
    { ...delayed.expiry, lookupSha256: timely.expiry.lookupSha256 },
    { ...delayed.expiry, clockSha256: SHA("unrelated clock") },
    { ...delayed.expiry, observerSha256: delayed.sent.observerSha256 },
    { ...delayed.expiry, scopeSha256: SHA("unrelated scope") },
  ]) {
    assertNeed(
      await observe(
        timingCase,
        { separatedSignedBlobDeadline: { ...timingReceipt, delayed: { ...delayed, expiry } } },
        separate
      ),
      "input:signed-blob-correlated-timing"
    );
  }
  for (const received of [
    { ...delayed.received, at: delayed.sent.at + 3000 },
    { ...delayed.received, accessExpiresAt: delayed.sent.at + 30_000 },
    { ...delayed.received, cache: "hit" },
  ]) {
    assertNeed(
      await observe(
        timingCase,
        { separatedSignedBlobDeadline: { ...timingReceipt, delayed: { ...delayed, received } } },
        separate
      ),
      "input:signed-blob-correlated-timing"
    );
  }
  assertNeed(
    await observe(timingCase, { separatedSignedBlobDeadline: { ...timingReceipt, timely: undefined } }, separate),
    "input:signed-blob-timely-control"
  );
});
