// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import type { TopologyDeclaration } from "../requirements/applicability.ts";
import { validTopologyEvidence } from "../requirements/applicability.ts";
import type { ObjectContract } from "./artifact-contract.ts";
import { contractProblems } from "./artifact-contract.ts";

interface Scope {
  readonly observerSha256: string;
  /** A digest that binds the product build, authorized subject/instance, and seeded blob representation. */
  readonly scopeSha256: string;
}

interface BlobReply extends Scope {
  readonly acceptRanges?: string;
  readonly bodyHex: string;
  readonly contentRange?: string;
  readonly requestSha256: string;
  readonly status: number;
}

interface Capture {
  readonly namespace: "synthetic-disposable";
  readonly provenance: "independent-authorized-capture";
}

export interface BlobRangeReceipt extends Capture {
  readonly full: BlobReply;
  readonly known: Scope & { readonly bodyHex: string };
  readonly range: BlobReply & { readonly first: number; readonly last: number };
  /** A separately observed serving configuration, using canonical JSON {scopeSha256, byteRanges:false}. */
  readonly unsupported?: {
    readonly observerSha256: string;
    readonly document: string;
    readonly documentSha256: string;
  };
}

const CAPTURE = {
  provenance: { literal: "independent-authorized-capture" },
  namespace: { literal: "synthetic-disposable" },
} as const;
const SCOPE = { scopeSha256: "sha256", observerSha256: "sha256" } as const;
const REPLY = {
  ...SCOPE,
  requestSha256: "sha256",
  status: "integer",
  bodyHex: "label",
  acceptRanges: { optional: "label" },
  contentRange: { optional: "label" },
} as const;
const RANGE_CONTRACT: ObjectContract = {
  ...CAPTURE,
  known: { fields: { ...SCOPE, bodyHex: "label" } },
  full: { fields: REPLY },
  range: { fields: { ...REPLY, first: "integer", last: "integer" } },
  unsupported: { optional: { fields: { observerSha256: "sha256", document: "label", documentSha256: "sha256" } } },
};
const BYTES = /^(?:[0-9a-f]{2}){1,256}$/u;
const ADVERTISEMENT = "if range requests are supported";
const source = "Independent, authorized synthetic blob receipt";

function measured(passes: boolean, detail: string): AssertionOutcome {
  const evidence = [{ source, observation: detail }] as const;
  return passes ? { outcome: "pass", evidence } : { outcome: "fail", detail, evidence };
}

function establishedUnsupported({ known, full, range, unsupported }: BlobRangeReceipt): boolean {
  if (
    !unsupported ||
    [known.observerSha256, full.observerSha256, range.observerSha256].includes(unsupported.observerSha256) ||
    unsupported.document.length > 256 ||
    unsupported.documentSha256 !== createHash("sha256").update(unsupported.document).digest("hex")
  ) {
    return false;
  }
  return unsupported.document === JSON.stringify({ scopeSha256: known.scopeSha256, byteRanges: false });
}

const advertisesBytes = (value: string | undefined) =>
  value?.split(",").some((part) => part.trim().toLowerCase() === "bytes") === true;

export function judgeBlobRange(receipt: BlobRangeReceipt | undefined): AssertionOutcome {
  if (receipt === undefined) {
    return {
      outcome: "not-run",
      reason: reason.control(
        "reviewReceipts.blobRange",
        "Independently seeded bytes and scoped full/range response captures for an ordinary direct blob read."
      ),
    };
  }
  const invalid: AssertionOutcome = {
    outcome: "not-run",
    reason: reason.input(
      "captured-blob-range",
      "A direct 200 with the exact seeded bytes and a separate, correlated proper byte range with consistent status, Content-Range and bytes."
    ),
  };
  if (contractProblems(receipt, RANGE_CONTRACT).length > 0) {
    return invalid;
  }
  const { known, full, range } = receipt;
  const length = known.bodyHex.length / 2;
  const { first, last } = range;
  if (
    !BYTES.test(known.bodyHex) ||
    known.observerSha256 === full.observerSha256 ||
    known.observerSha256 === range.observerSha256 ||
    known.scopeSha256 !== full.scopeSha256 ||
    known.scopeSha256 !== range.scopeSha256 ||
    full.requestSha256 === range.requestSha256 ||
    full.status !== 200 ||
    full.contentRange !== undefined ||
    full.bodyHex !== known.bodyHex ||
    first < 0 ||
    last < first ||
    last >= length ||
    last - first + 1 >= length
  ) {
    return invalid;
  }
  if (range.status === 200 && range.contentRange === undefined && range.bodyHex === known.bodyHex) {
    if (
      !(advertisesBytes(full.acceptRanges) || advertisesBytes(range.acceptRanges)) &&
      establishedUnsupported(receipt)
    ) {
      return {
        outcome: "not-applicable",
        condition: { coreLine: 2370, condition: ADVERTISEMENT },
        evidence: [
          {
            source,
            observation:
              "An independent scoped configuration disables byte ranges, and the ranged request returned the complete seeded blob as HTTP 200.",
          },
        ],
      };
    }
    return {
      outcome: "not-run",
      reason: reason.input(
        "captured-range-availability",
        "The ranged request returned the full blob; supply separate verified configuration proving lack of range support on this handler or a coherent partial response."
      ),
    };
  }
  if (
    range.status !== 206 ||
    range.contentRange !== `bytes ${first}-${last}/${length}` ||
    range.bodyHex !== known.bodyHex.slice(first * 2, (last + 1) * 2)
  ) {
    return invalid;
  }
  return advertisesBytes(full.acceptRanges)
    ? measured(
        true,
        "A separately captured 206 matched the independently seeded slice and the direct 200 advertised byte ranges."
      )
    : measured(
        false,
        "A separately captured 206 matched the independently seeded slice, but the direct 200 did not advertise Accept-Ranges: bytes."
      );
}

interface TimingObservation extends Scope {
  /** Integer Unix milliseconds on the shared independently identified clock. */
  readonly at: number;
  readonly clockSha256: string;
  /** Digests carry identities only, never a raw credential, link, or address. */
  readonly lookupSha256: string;
  readonly roleSha256: string;
}

interface TimingTransaction {
  readonly expiry: TimingObservation & {
    readonly expiresAt: number;
    readonly status: number;
    readonly independentlyVerified: boolean;
    readonly matchedKnownBytes: boolean;
  };
  readonly received: TimingObservation & {
    readonly issuerSha256: string;
    readonly authenticatedActive: boolean;
    readonly cache: "hit" | "miss" | "unknown";
    /** Omission means unobserved; "none" means independently observed absence. */
    readonly accessExpiresAt?: number | "none";
    readonly grantExpiresAt?: number | "none";
  };
  readonly sent: TimingObservation;
}

interface SeparatedRoles {
  readonly authorizationServerSha256: string;
  readonly resourceServerSha256: string;
  readonly storageVerifierSha256: string;
}

export interface SeparatedSignedBlobDeadlineReceipt extends Capture {
  readonly delayed: TimingTransaction;
  readonly roles: SeparatedRoles;
  readonly timely?: TimingTransaction;
  readonly topologySha256: string;
}

const TIMING = {
  ...SCOPE,
  at: "epoch-ms",
  lookupSha256: "sha256",
  clockSha256: "sha256",
  roleSha256: "sha256",
} as const;
const ROLES = {
  resourceServerSha256: "sha256",
  authorizationServerSha256: "sha256",
  storageVerifierSha256: "sha256",
} as const;
const DEADLINE_ROOT = { ...CAPTURE, topologySha256: "sha256", roles: { fields: ROLES } } as const;
const SENT = TIMING;
const RECEIVED = {
  ...TIMING,
  issuerSha256: "sha256",
  authenticatedActive: "boolean",
  cache: { oneOf: ["miss", "hit", "unknown"] },
} as const;
const EXPIRY = {
  ...TIMING,
  expiresAt: "epoch-ms",
  status: "integer",
  independentlyVerified: "boolean",
  matchedKnownBytes: "boolean",
} as const;

const LIMIT_MS = 60_000;

function looseObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function laterBound(bound: number | "none" | undefined, deadline: number): boolean {
  return bound === "none" || (typeof bound === "number" && Number.isSafeInteger(bound) && bound > deadline);
}

function inspectTransaction(tx: TimingTransaction | undefined, roles: SeparatedRoles): "roles" | "missing" | "matched" {
  if (!looseObject(tx) || Object.keys(tx).length !== 3 || !looseObject(tx.received)) {
    return "missing";
  }
  const { sent, received, expiry } = tx;
  const { accessExpiresAt, grantExpiresAt, ...reply } = received;
  if (
    contractProblems(sent, SENT).length ||
    contractProblems(reply, RECEIVED).length ||
    contractProblems(expiry, EXPIRY).length
  ) {
    return "missing";
  }
  if (
    sent.roleSha256 !== roles.resourceServerSha256 ||
    received.roleSha256 !== roles.resourceServerSha256 ||
    received.issuerSha256 !== roles.authorizationServerSha256 ||
    expiry.roleSha256 !== roles.storageVerifierSha256
  ) {
    return "roles";
  }
  const deadline = sent.at + LIMIT_MS;
  if (
    !Number.isSafeInteger(deadline) ||
    [received, expiry].some(
      (leg) =>
        leg.scopeSha256 !== sent.scopeSha256 ||
        leg.lookupSha256 !== sent.lookupSha256 ||
        leg.clockSha256 !== sent.clockSha256
    ) ||
    new Set([sent.observerSha256, received.observerSha256, expiry.observerSha256]).size !== 3 ||
    sent.at > received.at ||
    received.at > expiry.at ||
    expiry.at >= expiry.expiresAt ||
    received.authenticatedActive !== true ||
    received.cache !== "miss" ||
    !laterBound(accessExpiresAt, deadline) ||
    !laterBound(grantExpiresAt, deadline) ||
    expiry.status !== 302 ||
    expiry.independentlyVerified !== true ||
    expiry.matchedKnownBytes !== true
  ) {
    return "missing";
  }
  return "matched";
}

const topologyNeed: AssertionOutcome = {
  outcome: "not-run",
  reason: reason.input(
    "signed-blob-separated-topology",
    "Verified separated AS/RS role-manifest or metadata evidence whose digest matches the receipt."
  ),
};
const roleNeed: AssertionOutcome = {
  outcome: "not-run",
  reason: reason.input(
    "signed-blob-separated-roles",
    "The same lookup sent and received by the assessed RS, authenticated by the distinct AS, with expiry from a separate verifier."
  ),
};
const timingNeed: AssertionOutcome = {
  outcome: "not-run",
  reason: reason.input(
    "signed-blob-correlated-timing",
    "Correlated independent send, receive and verified expiry observations on one clock and scope, with an uncached delayed lookup and no earlier bound."
  ),
};
const timelyNeed: AssertionOutcome = {
  outcome: "not-run",
  reason: reason.input(
    "signed-blob-timely-control",
    "A distinct timely authenticated lookup and verified expiry in the same build, scope and independent clock."
  ),
};

export function judgeSeparatedSignedBlobDeadline(
  receipt: SeparatedSignedBlobDeadlineReceipt | undefined,
  topology: TopologyDeclaration | undefined
): AssertionOutcome {
  if (receipt === undefined) {
    return {
      outcome: "not-run",
      reason: reason.control(
        "reviewReceipts.separatedSignedBlobDeadline",
        "Independently recorded separated-role send, receive and verified expiry tuples for delayed and timely uncached lookups."
      ),
    };
  }
  if (
    topology?.state === "co-located" &&
    Array.isArray(topology.evidence) &&
    validTopologyEvidence(topology.evidence, "co-located")
  ) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "signed-blob-co-located",
        "A co-located fixture cannot supply this separated-role observation."
      ),
    };
  }
  if (!looseObject(receipt)) {
    return timingNeed;
  }
  const { delayed, timely, ...head } = receipt;
  if (contractProblems(head, DEADLINE_ROOT).length > 0) {
    return timingNeed;
  }
  if (
    topology?.state !== "separated" ||
    !Array.isArray(topology.evidence) ||
    !validTopologyEvidence(
      topology.evidence?.filter((entry) => entry?.sha256 === receipt.topologySha256),
      "separated"
    )
  ) {
    return topologyNeed;
  }
  const { roles } = receipt;
  if (new Set(Object.values(roles)).size !== 3) {
    return roleNeed;
  }
  const delayedState = inspectTransaction(delayed, roles);
  if (delayedState === "roles") {
    return roleNeed;
  }
  const duration = delayedState === "matched" ? delayed.received.at - delayed.sent.at : -1;
  if (duration < 15_000 || duration >= 55_000) {
    return timingNeed;
  }
  if (delayed.expiry.expiresAt > delayed.sent.at + LIMIT_MS) {
    return measured(
      false,
      "The verified delayed redirect expired after the deadline measured from the original introspection send."
    );
  }
  const timelyState = inspectTransaction(timely, roles);
  if (timelyState === "roles") {
    return roleNeed;
  }
  if (
    timelyState !== "matched" ||
    !timely ||
    timely.sent.lookupSha256 === delayed.sent.lookupSha256 ||
    timely.sent.scopeSha256 !== delayed.sent.scopeSha256 ||
    timely.sent.clockSha256 !== delayed.sent.clockSha256 ||
    timely.received.at - timely.sent.at >= 5000
  ) {
    return timelyNeed;
  }
  return timely.expiry.expiresAt <= timely.sent.at + LIMIT_MS
    ? measured(
        true,
        "The delayed signed redirect and the distinct timely control both expired by 60 seconds after their original introspection sends."
      )
    : measured(
        false,
        "The independent timely control expired after the deadline measured from its original introspection send."
      );
}
