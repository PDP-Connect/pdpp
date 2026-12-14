// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import {
  type BlobRangeReceipt,
  judgeBlobRange,
  judgeSeparatedSignedBlobDeadline,
  type SeparatedSignedBlobDeadlineReceipt,
} from "../../src/harness/captured-blob-delivery.ts";
import type { AssertionOutcome } from "../../src/report/result.ts";
import type { TopologyDeclaration } from "../../src/requirements/applicability.ts";
import {
  classifySyntheticRange,
  matchSyntheticSeparatedExchange,
  type RangeFixture,
  type SeparatedFixture,
} from "./conf10-range-topology.ts";

type Kind = "fixture-qualified" | "fixture-supported-incoherent" | "fixture-incoherent" |
  "fixture-not-applicable" | "fixture-not-separated" | "fixture-missing";

interface Calibration {
  readonly kind: Kind;
  // Preserve the pinned reader's outcome exactly. Null means the fixture
  // withheld incomparable inputs; it is not a reader or product verdict.
  readonly reader: AssertionOutcome | null;
  readonly boundary?: "missing-window" | "outside-window";
}

interface SupportedFixture {
  readonly scopeSha256: string;
  readonly observerSha256: string;
  readonly supported: true;
}

interface FixtureWindow {
  readonly scopeSha256: string;
  readonly clockSha256: string;
  readonly startInclusive: number;
  readonly endExclusive: number;
}

const digest = (value: string) => /^[0-9a-f]{64}$/u.test(value);
const fingerprint = (labels: readonly string[]) => createHash("sha256").update(JSON.stringify(labels)).digest("hex");

type FixtureContext = NonNullable<RangeFixture["declared"]>["context"];
export function fixtureScope({ release, surface, transaction }: FixtureContext): string {
  return fingerprint(["fixture-blob-scope", release, surface, transaction]);
}
export function fixtureTopologyFingerprint(topology: SeparatedFixture["topology"]): string {
  return fingerprint(["fixture-topology", fixtureScope(topology), topology.deployment, topology.topology]);
}

function matchesRangeEvidence(prior: RangeFixture, receipt: BlobRangeReceipt): boolean {
  const { declared, observed } = prior;
  if (!declared || !observed || fixtureScope(declared.context) !== receipt.known.scopeSha256) return false;
  const { full, range } = receipt;
  const headers = full.acceptRanges?.split(",") ?? [];
  if (observed.status !== range.status || observed.returnedLength !== range.bodyHex.length / 2 ||
      observed.advertisesBytes !== headers.some((value) => value.trim().toLowerCase() === "bytes")) {
    return false;
  }
  const bounds = observed.range;
  return bounds
    ? bounds.first === range.first && bounds.last === range.last && bounds.total === receipt.known.bodyHex.length / 2 &&
      range.contentRange === `bytes ${bounds.first}-${bounds.last}/${bounds.total}`
    : range.contentRange === undefined;
}

function hasIndependentSupport(receipt: BlobRangeReceipt, support: SupportedFixture | undefined): boolean {
  const { known, full, range } = receipt;
  return support?.supported === true && digest(support.observerSha256)
    && support.scopeSha256 === known.scopeSha256
    && full.scopeSha256 === known.scopeSha256 && range.scopeSha256 === known.scopeSha256
    && ![known.observerSha256, full.observerSha256, range.observerSha256].includes(support.observerSha256)
    && known.observerSha256 !== full.observerSha256 && known.observerSha256 !== range.observerSha256
    && /^(?:[0-9a-f]{2}){1,256}$/u.test(known.bodyHex)
    && full.status === 200 && full.bodyHex === known.bodyHex && full.requestSha256 !== range.requestSha256
    && range.status === 206;
}

/** An ordinary direct blob model only. This code does not capture bytes or contact storage. */
export function calibrateDirectRange(
  surface: "ordinary-direct" | "signed-redirect",
  prior: RangeFixture,
  receipt?: BlobRangeReceipt,
  support?: SupportedFixture
): Calibration {
  if (surface !== "ordinary-direct") {
    return { kind: "fixture-missing", reader: null };
  }
  if (!receipt) return { kind: "fixture-missing", reader: judgeBlobRange(receipt) };
  const predecessor = classifySyntheticRange(prior);
  if (predecessor === "missing" || !matchesRangeEvidence(prior, receipt)) {
    return { kind: "fixture-missing", reader: null };
  }
  const reader = judgeBlobRange(receipt);
  if (predecessor === "observed" && reader.outcome === "pass") return { kind: "fixture-qualified", reader };
  if (predecessor === "unsupported-fixture" && reader.outcome === "not-applicable") {
    return { kind: "fixture-not-applicable", reader };
  }
  if (prior.declared?.ranges === "supported" && (
    reader.outcome === "fail" || hasIndependentSupport(receipt, support)
  )) {
    return { kind: "fixture-supported-incoherent", reader };
  }
  return { kind: "fixture-missing", reader };
}

function validWindow(window: FixtureWindow | undefined): window is FixtureWindow {
  return window !== undefined && digest(window.scopeSha256) && digest(window.clockSha256)
    && Number.isSafeInteger(window.startInclusive) && Number.isSafeInteger(window.endExclusive)
    && window.startInclusive >= 0 && window.endExclusive > window.startInclusive;
}

/**
 * Separate test-only file calibration. Only supplied observation coordinates
 * are compared; no URL is made or read and no signer is consulted. An expiries
 * field is the witnessed deadline, not the timestamp of its observation.
 */
export function calibrateSeparatedExpiry(
  prior: SeparatedFixture,
  receipt: SeparatedSignedBlobDeadlineReceipt | undefined,
  topology?: TopologyDeclaration,
  window?: FixtureWindow
): Calibration {
  // Plan10's two observations are a topology prerequisite, not deadline evidence.
  const predecessor = matchSyntheticSeparatedExchange(prior);
  if (!receipt || topology?.state !== "separated") {
    const reader = judgeSeparatedSignedBlobDeadline(receipt, topology);
    const colocated = predecessor === "co-located-fixture" && reader.outcome === "not-run" &&
      reader.reason.code === "fixture:signed-blob-co-located" &&
      topology?.state === "co-located" &&
      topology.evidence.some((leg) => leg.sha256 === fixtureTopologyFingerprint(prior.topology));
    return { kind: colocated ? "fixture-not-separated" : "fixture-missing", reader };
  }
  if (predecessor !== "observed" || fixtureTopologyFingerprint(prior.topology) !== receipt.topologySha256) {
    return { kind: "fixture-missing", reader: null };
  }
  if (!validWindow(window)) {
    return { kind: "fixture-missing", reader: null, boundary: "missing-window" };
  }
  if (window.scopeSha256 !== fixtureScope(prior.topology)) {
    return { kind: "fixture-missing", reader: null, boundary: "outside-window" };
  }
  const observations = [
    receipt.delayed?.sent, receipt.delayed?.received, receipt.delayed?.expiry,
    receipt.timely?.sent, receipt.timely?.received, receipt.timely?.expiry,
  ];
  if (observations.some((leg) => leg !== undefined && (
    leg.scopeSha256 !== window.scopeSha256 || leg.clockSha256 !== window.clockSha256 ||
    !Number.isSafeInteger(leg.at) || leg.at < window.startInclusive || leg.at >= window.endExclusive
  ))) {
    return { kind: "fixture-missing", reader: null, boundary: "outside-window" };
  }
  const reader = judgeSeparatedSignedBlobDeadline(receipt, topology);
  if (reader.outcome === "pass") return { kind: "fixture-qualified", reader };
  if (reader.outcome === "fail") return { kind: "fixture-incoherent", reader };
  return { kind: "fixture-missing", reader };
}
