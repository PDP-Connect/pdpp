// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Passive verification that a self-contained signed access token is not the
// sole revocation mechanism (Core 2.2-3, 8.3-21, 10.2-2).
//
// A revoked-token read cannot show this alone: the read may have failed because
// the token expired, because its signature was damaged or because the control
// path was broken. The operator therefore supplies records of one real token
// that was issued earlier, before its expiry:
//
//  - the AS's issuance records for the revoked token and for an unrevoked
//    control token with the same scope and expiry;
//  - the AS's own acknowledgment of the revocation;
//  - AS-side status answers, written by the AS regardless of what the RS did;
//  - RS-side ordinary reads of one path before the revocation and after it,
//    with a control read on the same path, and the status resolution the RS
//    recorded for each read.
//
// The suite sends nothing, signs nothing and replays nothing. The AS section
// and the RS section are attributed separately: the AS verdict uses only AS
// records and the RS verdict uses RS records with AS records as time anchors.

import type { ObjectContract } from "./artifact-contract.ts";
import { contractProblems } from "./artifact-contract.ts";
import type { Evaluation, Finding } from "./passive-findings.ts";
import { unobserved, verified, violated } from "./passive-findings.ts";

/** Epoch milliseconds. */
export type EpochMs = number;

/**
 * Core 8.3 and 10.2: a positive result is never reused more than 60 seconds
 * after the RS sent its introspection request. A post-revocation read is only
 * judged once that deadline has passed.
 */
export const POSITIVE_RESULT_MAX_MS = 60_000;
/** How far apart the revoked read and its same-path control read may be. */
export const CONTROL_WINDOW_MS = 60_000;
/** Allowed clock difference between an RS-recorded check and the AS-recorded answer for it. */
export const CROSS_LOG_TOLERANCE_MS = 5000;

export interface IssuedToken {
  /** The AS's own issuance record. The token itself is never supplied. */
  readonly expiresAt: EpochMs;
  readonly format: "self-contained-signed" | "opaque";
  readonly grantId: string;
  readonly issuedAt: EpochMs;
  /** Non-secret labels such as `stream:field`. Compared as a set. */
  readonly scope: readonly string[];
  /** Signing algorithm the AS recorded for a self-contained token. */
  readonly signingAlg?: string;
  /** Lowercase hex SHA-256 of the access token. */
  readonly tokenSha256: string;
}

export interface AsStatusAnswer {
  readonly active: boolean;
  readonly at: EpochMs;
  readonly caller: "resource-server" | "operator-ordinary";
  readonly tokenSha256: string;
}

export interface AsStatusRecords {
  readonly issued: { readonly control: IssuedToken; readonly revoked: IssuedToken };
  /** Status answers from the AS's own introspection log. */
  readonly lookups: readonly AsStatusAnswer[];
  readonly origin: "authorization-server-log";
  /** The AS's recorded receipt and acknowledgment of the revocation request for the revoked token. */
  readonly revocation: {
    readonly acknowledgedAt: EpochMs;
    readonly receivedAt: EpochMs;
    /** Scope named by the AS's revocation event, when the log records it. */
    readonly scope?: "access-token" | "grant" | "refresh-family";
    readonly status: number;
    readonly tokenSha256: string;
  };
}

export interface RsRead {
  readonly at: EpochMs;
  /** A decoded served/refused decision from the ordinary read response, when present. */
  readonly decision?: "refused" | "served";
  /** Absolute path of the ordinary list read, without a query string. */
  readonly path: string;
  readonly requestId: string;
  /** Number of records the RS returned. */
  readonly rows: number;
  readonly status: number;
  readonly tokenSha256: string;
}

export interface RsStatusCheck {
  readonly active: boolean;
  readonly forRequestId: string;
  readonly mechanism: "introspection" | "local-equivalent";
  readonly startedAt: EpochMs;
}

export interface RsStatusRecords {
  readonly checks: readonly RsStatusCheck[];
  readonly origin: "resource-server-log";
  readonly reads: readonly RsRead[];
  readonly topology: "separated" | "co-located";
}

export interface SignedTokenStatusEvidence {
  readonly as?: AsStatusRecords;
  /** Records of a token issued and revoked before the run, in the operator's own ordinary issuance flow. */
  readonly provenance: { readonly origin: "operator-ordinary-issuance" };
  readonly rs?: RsStatusRecords;
}

const ISSUED: ObjectContract = {
  tokenSha256: "sha256",
  format: { oneOf: ["self-contained-signed", "opaque"] },
  signingAlg: { optional: "label" },
  grantId: "label",
  issuedAt: "epoch-ms",
  expiresAt: "epoch-ms",
  scope: { list: "label" },
};

/** Every field a signed-token status artifact may carry. Nothing else is accepted. */
export const SIGNED_TOKEN_STATUS_CONTRACT: ObjectContract = {
  provenance: { fields: { origin: { literal: "operator-ordinary-issuance" } } },
  as: {
    optional: {
      fields: {
        origin: { literal: "authorization-server-log" },
        issued: { fields: { revoked: { fields: ISSUED }, control: { fields: ISSUED } } },
        revocation: {
          fields: {
            tokenSha256: "sha256",
            receivedAt: "epoch-ms",
            acknowledgedAt: "epoch-ms",
            scope: { optional: { oneOf: ["access-token", "grant", "refresh-family"] } },
            status: "integer",
          },
        },
        lookups: {
          list: {
            fields: {
              tokenSha256: "sha256",
              at: "epoch-ms",
              active: "boolean",
              caller: { oneOf: ["resource-server", "operator-ordinary"] },
            },
          },
        },
      },
    },
  },
  rs: {
    optional: {
      fields: {
        origin: { literal: "resource-server-log" },
        topology: { oneOf: ["separated", "co-located"] },
        reads: {
          list: {
            fields: {
              requestId: "label",
              tokenSha256: "sha256",
              at: "epoch-ms",
              path: "path",
              status: "integer",
              rows: "integer",
              decision: { optional: { oneOf: ["refused", "served"] } },
            },
          },
        },
        checks: {
          list: {
            fields: {
              forRequestId: "label",
              mechanism: { oneOf: ["introspection", "local-equivalent"] },
              startedAt: "epoch-ms",
              active: "boolean",
            },
          },
        },
      },
    },
  },
};

const sameSet = (left: readonly string[], right: readonly string[]) =>
  new Set(left).size === left.length &&
  new Set(right).size === right.length &&
  left.length === right.length &&
  left.every((label) => right.includes(label));

/** The self-contained token and its same-scope control that every judgment rests on. */
function tokenControls(as: AsStatusRecords): Finding[] {
  const { revoked, control } = as.issued;
  const findings: Finding[] = [];
  const signed = (token: IssuedToken) =>
    token.format === "self-contained-signed" && !!token.signingAlg && token.signingAlg.toLowerCase() !== "none";
  findings.push(
    signed(revoked)
      ? verified("revoked-token", "The AS recorded the revoked token as self-contained and signed.")
      : unobserved("revoked-token", "The AS did not record the revoked token as self-contained and signed.")
  );
  findings.push(
    signed(revoked) && signed(control)
      ? verified("self-contained-token", "Both tokens are self-contained signed tokens recorded by the AS at issuance.")
      : unobserved(
          "self-contained-token",
          "The issuance records do not show both tokens as signed self-contained tokens."
        )
  );
  const comparable =
    revoked.tokenSha256 !== control.tokenSha256 &&
    revoked.grantId !== control.grantId &&
    control.issuedAt < control.expiresAt &&
    revoked.expiresAt === control.expiresAt &&
    revoked.expiresAt > revoked.issuedAt &&
    sameSet(revoked.scope, control.scope);
  findings.push(
    signed(control) && comparable
      ? verified("control-token", "The unrevoked control is a different token with the same scope and expiry.")
      : unobserved(
          "control-token",
          "The control token must differ from the revoked one and share its scope and expiry. It does not."
        )
  );
  findings.push(
    as.revocation.scope === "grant" || as.revocation.scope === "refresh-family"
      ? verified("grant-ending-event", "The AS log records a grant-ending or refresh-family revocation event.")
      : unobserved("grant-ending-event", "The AS log does not establish a grant-ending or refresh-family event.")
  );
  const { revocation } = as;
  const acknowledged =
    revocation.tokenSha256 === revoked.tokenSha256 &&
    revocation.status === 200 &&
    revocation.receivedAt >= revoked.issuedAt &&
    revocation.acknowledgedAt >= revocation.receivedAt &&
    revocation.acknowledgedAt < revoked.expiresAt;
  findings.push(
    acknowledged
      ? verified("revocation-acknowledged", "The AS acknowledged revoking this token before it expired.")
      : unobserved(
          "revocation-acknowledged",
          "The AS record does not show a successful revocation of this token before its expiry."
        )
  );
  return findings;
}

const inactiveAnswers = (as: AsStatusRecords) =>
  as.lookups.filter(
    ({ tokenSha256, at }) =>
      tokenSha256 === as.issued.revoked.tokenSha256 &&
      at >= as.issued.revoked.issuedAt &&
      at >= as.revocation.acknowledgedAt &&
      at < as.issued.revoked.expiresAt
  );

function asObservations(as: AsStatusRecords): { readonly checks: Finding[]; readonly controls: Finding[] } {
  const { revoked, control } = as.issued;
  const before = as.lookups.some(
    ({ tokenSha256, at, active }) =>
      tokenSha256 === revoked.tokenSha256 &&
      at >= revoked.issuedAt &&
      at < revoked.expiresAt &&
      at < as.revocation.receivedAt &&
      active
  );
  const after = inactiveAnswers(as);
  const controlAnswers = as.lookups.filter(
    ({ tokenSha256, at }) =>
      tokenSha256 === control.tokenSha256 &&
      at >= control.issuedAt &&
      at >= as.revocation.acknowledgedAt &&
      at < control.expiresAt
  );
  const pairedControl = after.some((answer) =>
    controlAnswers.some(({ at, active }) => active && Math.abs(at - answer.at) <= CONTROL_WINDOW_MS)
  );
  const controls: Finding[] = [
    before
      ? verified("accepted-before-revocation", "The AS reported the token active before it was revoked.")
      : unobserved(
          "accepted-before-revocation",
          "No AS status answer shows the token active before revocation, so the token was not shown valid."
        ),
    pairedControl
      ? verified(
          "control-active",
          "The AS reported the unrevoked control active at the same time as the revoked token."
        )
      : unobserved(
          "control-active",
          "No AS status answer shows the unrevoked control active close to a post-revocation answer for the revoked token."
        ),
  ];
  let check: Finding;
  if (after.length === 0) {
    check = unobserved(
      "inactive-after-revocation",
      "The AS recorded no status answer for the revoked token after its acknowledgment and before its expiry."
    );
  } else if (after.some(({ active }) => active)) {
    check = violated(
      "inactive-after-revocation",
      "The AS reported the revoked token active after acknowledging revocation while the token was unexpired."
    );
  } else {
    check = verified(
      "inactive-after-revocation",
      "Every AS status answer for the unexpired revoked token is inactive."
    );
  }
  return { controls, checks: [check] };
}

function settleStatus(controls: readonly Finding[], checks: readonly Finding[], failureAnchors: readonly string[]) {
  const byFacet = new Map(controls.map((finding) => [finding.facet, finding]));
  const allControls = controls.map(({ facet }) => facet);
  return [
    ...controls,
    ...checks.map((finding) => {
      const required = finding.state === "violated" ? failureAnchors : allControls;
      const missing = required.find((facet) => byFacet.get(facet)?.state !== "verified");
      return missing && finding.state !== "unobserved"
        ? unobserved(
            finding.facet,
            `Control ${missing} did not hold, so this result is not credited. ${finding.detail}`
          )
        : finding;
    }),
  ];
}

function usable(evidence: SignedTokenStatusEvidence, sections: readonly ("as" | "rs")[]): Evaluation | undefined {
  const problems = contractProblems(evidence, SIGNED_TOKEN_STATUS_CONTRACT, "signedTokenStatus");
  if (problems.length) {
    // Unknown field names and their paths can themselves contain credentials.
    return { problems: ["The signed-token status artifact does not match its evidence contract."], findings: [] };
  }
  const absent = sections.filter((section) => !evidence[section]);
  return absent.length
    ? {
        problems: [`The artifact has no ${absent.map((section) => section.toUpperCase()).join(" or ")} records.`],
        findings: [],
      }
    : undefined;
}

/** AS role: the AS's own records show a signed token inactive after revocation while it is unexpired. */
export function evaluateAsSignedTokenStatus(evidence: SignedTokenStatusEvidence): Evaluation {
  const early = usable(evidence, ["as"]);
  if (early) {
    return early;
  }
  const as = evidence.as as AsStatusRecords;
  const { controls, checks } = asObservations(as);
  return {
    problems: [],
    findings: settleStatus([...tokenControls(as), ...controls], checks, [
      "revoked-token",
      "grant-ending-event",
      "revocation-acknowledged",
    ]),
  };
}

interface Records {
  readonly as: AsStatusRecords;
  readonly rs: RsStatusRecords;
}

/**
 * Reads of the revoked token that no cached positive result can cover and that
 * precede token expiry, on a path the same token read successfully before
 * revocation, each with its same-path control read if there is one.
 */
function judgedReads({ as, rs }: Records) {
  const { revoked, control } = as.issued;
  const deadline = as.revocation.acknowledgedAt + POSITIVE_RESULT_MAX_MS;
  const accepted = (path: string) =>
    rs.reads.some(
      (read) =>
        read.tokenSha256 === revoked.tokenSha256 &&
        read.at >= revoked.issuedAt &&
        read.at < revoked.expiresAt &&
        read.path === path &&
        read.at < as.revocation.receivedAt &&
        read.status === 200 &&
        read.rows > 0 &&
        read.decision === "served"
    );
  const after = rs.reads.filter(
    (read) =>
      read.tokenSha256 === revoked.tokenSha256 &&
      read.at >= revoked.issuedAt &&
      read.at > deadline &&
      read.at < revoked.expiresAt
  );
  const posts = after.filter((post) => accepted(post.path));
  return {
    after,
    posts: posts.map((post) => ({
      post,
      ctl: rs.reads.find(
        (read) =>
          read.tokenSha256 === control.tokenSha256 &&
          read.path === post.path &&
          read.status === 200 &&
          read.rows > 0 &&
          read.decision === "served" &&
          read.at >= control.issuedAt &&
          read.at < control.expiresAt &&
          Math.abs(read.at - post.at) <= CONTROL_WINDOW_MS
      ),
    })),
  };
}

function resolutionFor(read: RsRead, expectActive: boolean, { as, rs }: Records): string | undefined {
  const checks = rs.checks.filter(({ forRequestId }) => forRequestId === read.requestId);
  if (checks.length === 0) {
    return "no status resolution is recorded for the read";
  }
  if (rs.topology === "separated" && checks.length > 1) {
    return "the AS recorded more than one lookup for this separated request";
  }
  if (!expectActive) {
    const activeChecks = checks.filter(({ active }) => active);
    const corroboratedActive = activeChecks.some((activeCheck) =>
      as.lookups.some(
        (answer) =>
          answer.tokenSha256 === read.tokenSha256 &&
          answer.active &&
          Math.abs(answer.at - activeCheck.startedAt) <= CROSS_LOG_TOLERANCE_MS
      )
    );
    if (corroboratedActive) {
      return "the RS and AS recorded an active status for the revoked token after its positive-result deadline";
    }
    if (activeChecks.length > 0) {
      return "the RS recorded an active status that conflicts with the AS's inactive answer";
    }
  }
  if (
    checks.some(
      (candidate) =>
        candidate.active !== expectActive ||
        candidate.startedAt <
          (read.tokenSha256 === as.issued.revoked.tokenSha256
            ? as.issued.revoked.issuedAt
            : as.issued.control.issuedAt) ||
        candidate.startedAt >=
          (read.tokenSha256 === as.issued.revoked.tokenSha256
            ? as.issued.revoked.expiresAt
            : as.issued.control.expiresAt) ||
        Math.abs(candidate.startedAt - read.at) > CROSS_LOG_TOLERANCE_MS
    )
  ) {
    return "the recorded resolution disagrees with the read or predates it";
  }
  const [firstCheck] = checks;
  if (!firstCheck) {
    return "no status resolution is recorded for the read";
  }
  if (rs.topology === "separated") {
    const requestChecks = rs.reads.flatMap((candidateRead) => {
      const check = rs.checks.find(({ forRequestId }) => forRequestId === candidateRead.requestId);
      return candidateRead.tokenSha256 === read.tokenSha256 && check ? [{ candidateRead, check }] : [];
    });
    const correlatedLookups = as.lookups.filter((answer) => {
      if (answer.caller !== "resource-server" || answer.tokenSha256 !== read.tokenSha256) {
        return false;
      }
      const issued = answer.tokenSha256 === as.issued.revoked.tokenSha256 ? as.issued.revoked : as.issued.control;
      if (answer.at < issued.issuedAt || answer.at >= issued.expiresAt) {
        return false;
      }
      const closest = requestChecks.reduce<(typeof requestChecks)[number] | undefined>((current, candidate) => {
        if (!current) {
          return candidate;
        }
        return Math.abs(answer.at - candidate.check.startedAt) < Math.abs(answer.at - current.check.startedAt)
          ? candidate
          : current;
      }, undefined);
      return (
        closest?.candidateRead.requestId === read.requestId &&
        Math.abs(answer.at - firstCheck.startedAt) <= CROSS_LOG_TOLERANCE_MS
      );
    });
    const corroborated = correlatedLookups.some(
      (answer) => answer.active === expectActive && Math.abs(answer.at - firstCheck.startedAt) <= CROSS_LOG_TOLERANCE_MS
    );
    // Core 2018 allows introspection or a local equivalent, and caps no lookup count. Only a claimed introspection
    // that the AS's own log never saw is a contradiction.
    if (firstCheck.mechanism === "introspection" && !corroborated) {
      return "the RS recorded an introspection call that the AS's own log does not record";
    }
  }
  return undefined;
}

/** RS role: the same-path read is refused after revocation, before expiry, because of a status resolution. */
export function evaluateRsSignedTokenStatus(evidence: SignedTokenStatusEvidence): Evaluation {
  const early = usable(evidence, ["as", "rs"]);
  if (early) {
    return early;
  }
  const records: Records = { as: evidence.as as AsStatusRecords, rs: evidence.rs as RsStatusRecords };
  const { after, posts } = judgedReads(records);
  const working = posts.filter(({ ctl }) => ctl);
  const controls: Finding[] = [...tokenControls(records.as)];
  if (after.length === 0) {
    controls.push(
      unobserved(
        "read-after-revocation",
        "No read of the revoked token falls after the 60-second positive-result deadline and before token expiry."
      )
    );
  } else if (posts.length === 0) {
    controls.push(
      unobserved(
        "accepted-before-revocation",
        "No successful read of the same path with the revoked token precedes the revocation, so the token was not shown accepted."
      )
    );
  } else if (working.length === 0) {
    // A control read only backs a refusal. A served revoked read is a violation without one.
    if (!after.some((read) => read.rows > 0)) {
      controls.push(
        unobserved("control-read", "No unrevoked control read of the same path succeeded close to the revoked read.")
      );
    }
  } else {
    controls.push(
      verified(
        "reads-bracket-revocation",
        "The revoked token read the path before revocation. A same-scope control read it after."
      )
    );
  }

  const checks: Finding[] = [];
  // Observed returned rows prove disclosure; a control read only backs a refusal.
  const served = after.filter((read) => read.rows > 0);
  // Empty success is not evidence of disclosed rows, but it cannot prove a refusal.
  const successful = after.some((read) => read.status >= 200 && read.status < 300);
  const inconclusive = working.filter(({ post }) => post.decision !== "served" && post.decision !== "refused");
  if (served.length) {
    checks.push(
      violated("refused-after-revocation", "The RS served the revoked, unexpired token after its status deadline.")
    );
  } else if (
    successful ||
    inconclusive.length ||
    (working.length === 0 && posts.length > 0) ||
    working.some(({ post }) => post.status !== 401 || post.decision !== "refused")
  ) {
    checks.push(
      unobserved(
        "refused-after-revocation",
        "At least one observed read succeeded without returned rows, or the working controls do not establish a refusal."
      )
    );
  } else if (working.length && working.every(({ post }) => post.status === 401 && post.decision === "refused")) {
    checks.push(
      verified(
        "refused-after-revocation",
        "The RS refused every judged read of the revoked, unexpired token with HTTP 401."
      )
    );
    const reasons = working.flatMap(({ post, ctl }) => [
      resolutionFor(post, false, records),
      ctl && resolutionFor(ctl, true, records),
    ]);
    const reason =
      reasons.find((candidate) => candidate?.startsWith("the AS recorded more than one lookup")) ??
      reasons.find(Boolean);
    if (
      reason?.startsWith("the RS and AS recorded an active status") ||
      reason?.startsWith("the AS recorded more than one lookup")
    ) {
      checks.push(violated("status-resolution", `${reason}.`));
    } else if (reason) {
      checks.push(unobserved("status-resolution", `A refusal is not tied to an active-status check: ${reason}.`));
    } else {
      checks.push(
        verified(
          "status-resolution",
          "The RS resolved status for each revoked read and its control through a recorded mechanism."
        )
      );
    }
  }
  return {
    problems: [],
    findings: settleStatus(controls, checks, ["revoked-token", "revocation-acknowledged"]),
  };
}
