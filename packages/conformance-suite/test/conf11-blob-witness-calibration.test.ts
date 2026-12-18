// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { BlobRangeReceipt, SeparatedSignedBlobDeadlineReceipt } from "../src/harness/captured-blob-delivery.ts";
import type { TopologyDeclaration } from "../src/requirements/applicability.ts";
import type { RangeFixture, SeparatedFixture } from "./fixtures/conf10-range-topology.ts";
import { calibrateDirectRange, calibrateSeparatedExpiry, fixtureScope, fixtureTopologyFingerprint } from "./fixtures/conf11-blob-witness-calibration.ts";

const hash = (label: string) => createHash("sha256").update(label).digest("hex");
const directContext = { release: "fixture-release", surface: "ordinary-artifact", transaction: "seeded-representation" };
const pairedContext = { release: "fixture-release", surface: "signed-redirect-observation", transaction: "deadline-window" };
const scopeSha256 = fixtureScope(directContext);
const separatedScopeSha256 = fixtureScope(pairedContext);
const clockSha256 = hash("fixture observer clock");
const captured = { provenance: "independent-authorized-capture", namespace: "synthetic-disposable" } as const;
const known = { scopeSha256, bodyHex: "1032547698", observerSha256: hash("independent fixture seed observer") };
const fullWithoutHeader = {
  ...known, observerSha256: hash("full observation"), requestSha256: hash("full observation label"),
  status: 200,
} satisfies BlobRangeReceipt["full"];
const full = { ...fullWithoutHeader, acceptRanges: "bytes" } satisfies BlobRangeReceipt["full"];
const rangeRequest = {
  ...known, observerSha256: hash("range observation"), requestSha256: hash("range observation label"), first: 1, last: 2,
};
const range = {
  ...rangeRequest, status: 206, contentRange: "bytes 1-2/5", bodyHex: "3254",
} satisfies BlobRangeReceipt["range"];
const ordinary = { ...captured, known, full, range } satisfies BlobRangeReceipt;
const planRange = {
  declared: { origin: "fixture-catalog", context: directContext, ranges: "supported" },
  observed: { origin: "fixture-client", context: directContext, complete: true, status: 206,
    advertisesBytes: true, returnedLength: 2, range: { first: 1, last: 2, total: 5 } },
} as const satisfies RangeFixture;
const planNoAdvertisement = { ...planRange, observed: { ...planRange.observed, advertisesBytes: false } };
const planFallback = {
  declared: { ...planRange.declared, ranges: "unsupported" },
  observed: { origin: "fixture-client", context: directContext, complete: true, status: 200,
    advertisesBytes: false, returnedLength: 5, observedFullFallback: true },
} as const satisfies RangeFixture;
const planTopology = { ...pairedContext, topology: "separated", deployment: "fixture-pair" } as const;
const planSeparated = {
  topology: planTopology,
  send: { origin: "fixture-rs-observer", side: "send", event: "fixture-a", sequence: 1,
    topology: planTopology, link: "opaque-join", redirect: "opaque-artifact" },
  receive: { origin: "fixture-as-observer", side: "receive", event: "fixture-b", sequence: 2,
    topology: planTopology, link: "opaque-join", redirect: "opaque-artifact" },
} as const satisfies SeparatedFixture;
const planColocated = { topology: { ...planTopology, topology: "co-located" } } as const satisfies SeparatedFixture;
const topologySha256 = fixtureTopologyFingerprint(planTopology);
const supported = { scopeSha256, observerSha256: hash("independent fixture support observer"), supported: true } as const;
function topology(state: "separated" | "co-located"): TopologyDeclaration {
  return { state, evidence: [{ kind: "role-manifest", source: "inert role inventory", observedState: state,
    sha256: state === "separated" ? topologySha256 : fixtureTopologyFingerprint(planColocated.topology) }] };
}
const roles = {
  authorizationServerSha256: hash("AS fixture role"),
  resourceServerSha256: hash("RS fixture role"),
  storageVerifierSha256: hash("expiry fixture role"),
};
function tx(label: string, at: number, duration: number) {
  const common = { scopeSha256: separatedScopeSha256, clockSha256, lookupSha256: hash(label) };
  return {
    sent: { ...common, at, roleSha256: roles.resourceServerSha256, observerSha256: hash(label + "-send") },
    received: { ...common, at: at + duration, roleSha256: roles.resourceServerSha256,
      observerSha256: hash(label + "-receive"), issuerSha256: roles.authorizationServerSha256,
      authenticatedActive: true, cache: "miss", accessExpiresAt: "none", grantExpiresAt: "none" },
    expiry: { ...common, at: at + duration + 20, expiresAt: at + 60_000,
      roleSha256: roles.storageVerifierSha256, observerSha256: hash(label + "-expiry"),
      status: 302, independentlyVerified: true, matchedKnownBytes: true },
  } as const;
}
const timing = { ...captured, topologySha256, roles,
  delayed: tx("delayed fixture", 150_000, 20_000), timely: tx("timely fixture", 230_000, 500),
} satisfies SeparatedSignedBlobDeadlineReceipt;
const window = { scopeSha256: separatedScopeSha256, clockSha256, startInclusive: 100_000, endExclusive: 250_000 } as const;

test("ordinary direct full and range observation must describe the same separate seeded read", () => {
  const verified = calibrateDirectRange("ordinary-direct", planRange, ordinary);
  assert.equal(verified.kind, "fixture-qualified");
  assert.equal(verified.reader?.outcome, "pass");
  assert.equal(calibrateDirectRange("signed-redirect", planRange, ordinary).kind, "fixture-missing");
  assert.equal(calibrateDirectRange("ordinary-direct", planRange).reader?.outcome, "not-run");
  for (const wrong of [{ scopeSha256: hash("other seed") }, { requestSha256: full.requestSha256 }]) {
    const incomplete = calibrateDirectRange("ordinary-direct", planRange, { ...ordinary, range: { ...range, ...wrong } });
    assert.equal(incomplete.kind, "fixture-missing");
    assert.equal(incomplete.reader?.outcome, "not-run");
  }
});

test("separately established supported-but-incoherent and genuine non-support retain reader outcomes", () => {
  const corrupt = { ...ordinary, range: { ...range, bodyHex: "ffff" } };
  const explicit = calibrateDirectRange("ordinary-direct", planRange, corrupt, supported);
  assert.equal(explicit.kind, "fixture-supported-incoherent");
  assert.equal(explicit.reader?.outcome, "not-run");
  for (const falseSupport of [
    { ...supported, scopeSha256: hash("other scope") }, { ...supported, observerSha256: full.observerSha256 },
  ]) assert.equal(calibrateDirectRange("ordinary-direct", planRange, corrupt, falseSupport).kind, "fixture-missing");
  const notAdvertised = { ...ordinary, full: fullWithoutHeader } satisfies BlobRangeReceipt;
  assert.equal(calibrateDirectRange("ordinary-direct", planNoAdvertisement, notAdvertised).reader?.outcome, "fail");
  const unqualified = {
    ...notAdvertised,
    range: { ...rangeRequest, status: 200, bodyHex: known.bodyHex },
  } satisfies BlobRangeReceipt;
  assert.equal(calibrateDirectRange("ordinary-direct", planFallback, unqualified).kind, "fixture-missing");
  const document = JSON.stringify({ scopeSha256, byteRanges: false });
  const nonSupport = {
    ...unqualified, unsupported: { observerSha256: hash("independent non-support observer"), document, documentSha256: hash(document) },
  };
  const off = calibrateDirectRange("ordinary-direct", planFallback, nonSupport);
  assert.equal(off.kind, "fixture-not-applicable");
  assert.equal(off.reader?.outcome, "not-applicable");
  assert.deepEqual(off.reader?.outcome === "not-applicable" ? off.reader.condition : undefined,
    { coreLine: 2370, condition: "if range requests are supported" });
});

test("co-location and incomplete timing receipts do not stand in for separated send, receive and expiry", () => {
  const co = calibrateSeparatedExpiry(planColocated, timing, topology("co-located"), window);
  assert.equal(co.kind, "fixture-not-separated");
  assert.equal(co.reader?.outcome === "not-run" ? co.reader.reason.code : null, "fixture:signed-blob-co-located");
  assert.equal(calibrateSeparatedExpiry(planSeparated, undefined, topology("separated"), window).kind, "fixture-missing");
  const delayedOnly = { ...captured, topologySha256, roles, delayed: timing.delayed };
  assert.equal(calibrateSeparatedExpiry(planSeparated, delayedOnly, topology("separated"), window).kind, "fixture-missing");
  for (const replacement of [
    { independentlyVerified: false }, { matchedKnownBytes: false },
    { observerSha256: timing.delayed.sent.observerSha256 }, { roleSha256: roles.authorizationServerSha256 },
  ]) {
    const row = { ...timing, delayed: { ...timing.delayed, expiry: { ...timing.delayed.expiry, ...replacement } } };
    const missing = calibrateSeparatedExpiry(planSeparated, row, topology("separated"), window);
    assert.equal(missing.kind, "fixture-missing");
    assert.equal(missing.reader?.outcome, "not-run");
  }
});

test("qualified separated captures must use distinct timed lookups in one independent observation window", () => {
  const valid = calibrateSeparatedExpiry(planSeparated, timing, topology("separated"), window);
  assert.equal(valid.kind, "fixture-qualified");
  assert.equal(valid.reader?.outcome, "pass");
  assert.equal(calibrateSeparatedExpiry(planSeparated, timing, topology("separated")).boundary, "missing-window");
  assert.equal(calibrateSeparatedExpiry(planSeparated, timing, topology("separated"), {
    ...window, endExclusive: timing.timely.expiry.at,
  }).boundary, "outside-window");
  assert.equal(calibrateSeparatedExpiry(planSeparated, timing, topology("separated"), {
    ...window, clockSha256: hash("other clock"),
  }).boundary, "outside-window");
  const restarted = { ...timing, delayed: { ...timing.delayed, expiry: {
    ...timing.delayed.expiry, expiresAt: timing.delayed.received.at + 60_000,
  } } };
  const inconsistent = calibrateSeparatedExpiry(planSeparated, restarted, topology("separated"), window);
  assert.equal(inconsistent.kind, "fixture-incoherent");
  assert.equal(inconsistent.reader?.outcome, "fail");
});

test("a direct range observation and a separated deadline are independent fixture facts", () => {
  assert.equal(calibrateDirectRange("ordinary-direct", planRange, ordinary).kind, "fixture-qualified");
  assert.equal(calibrateSeparatedExpiry(planSeparated, undefined, topology("separated"), window).kind, "fixture-missing");
  assert.equal(calibrateSeparatedExpiry(planSeparated, timing, topology("separated"), window).kind, "fixture-qualified");
  assert.equal(calibrateDirectRange("ordinary-direct", planRange, undefined, supported).kind, "fixture-missing");
});

test("only the same recorded fixture context and topology can feed their respective pinned reader", () => {
  const wrong = { ...directContext, transaction: "different-seed" };
  const unrelatedRange = {
    declared: { ...planRange.declared, context: wrong }, observed: { ...planRange.observed, context: wrong },
  };
  const unobservedRange = { declared: planRange.declared };
  assert.equal(calibrateDirectRange("ordinary-direct", unrelatedRange, ordinary).kind, "fixture-missing");
  assert.equal(calibrateDirectRange("ordinary-direct", unobservedRange, ordinary).kind, "fixture-missing");
  assert.equal(calibrateDirectRange("ordinary-direct", {
    ...planRange, observed: { ...planRange.observed, returnedLength: 3 },
  }, ordinary).kind, "fixture-missing");
  assert.equal(calibrateSeparatedExpiry({ topology: planTopology }, timing, topology("separated"), window).kind, "fixture-missing");
  const wrongPair = { ...planTopology, transaction: "different-window" };
  const unboundPair = {
    topology: wrongPair, send: { ...planSeparated.send, topology: wrongPair },
    receive: { ...planSeparated.receive, topology: wrongPair },
  };
  assert.equal(calibrateSeparatedExpiry(unboundPair, timing, topology("separated"), window).kind, "fixture-missing");
  const wrongDeployment = { ...planTopology, deployment: "different-deployment" };
  const unboundDeployment = {
    topology: wrongDeployment, send: { ...planSeparated.send, topology: wrongDeployment },
    receive: { ...planSeparated.receive, topology: wrongDeployment },
  };
  assert.equal(calibrateSeparatedExpiry(unboundDeployment, timing, topology("separated"), window).kind, "fixture-missing");
});
