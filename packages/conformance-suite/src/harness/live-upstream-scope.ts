// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Passive verification that a live passthrough read stays within the upstream
// grant (Core 3.0-1).
//
// A downstream reply alone cannot show what the RS asked the upstream platform
// for. The operator therefore supplies records written by three independent
// parties: the seed (what synthetic data exists, under which unique markers),
// the synthetic upstream's own grant record and complete request log, and the
// RS's downstream reads. The verifier compares them. Nothing is sent and no
// live upstream is contacted: the upstream is a synthetic stub.
//
// A read counts as live passthrough only when the upstream log shows requests
// during that read. A read served from held data leaves the log empty, so it is
// reported as not judged and never as a pass or a violation.

import type { ObjectContract } from "./artifact-contract.ts";
import { contractProblems } from "./artifact-contract.ts";
import type { Evaluation, Finding } from "./passive-findings.ts";
import { settle, unobserved, verified, violated } from "./passive-findings.ts";

/** Epoch milliseconds. */
export type EpochMs = number;

export interface SeedMarker {
  /** The scope label of the value this unique synthetic marker was seeded into, such as `items:title`. */
  readonly label: string;
  /** A unique synthetic string seeded into exactly one value. It is not a credential. */
  readonly marker: string;
}

export interface UpstreamLogEntry {
  readonly at: EpochMs;
  /** Grant the upstream saw the request under. */
  readonly grantId: string;
  /** Scope labels this request asked the upstream for. */
  readonly labels: readonly string[];
  /** Downstream read this entry is bound to, when the capture can identify it. */
  readonly requestId?: string;
  readonly seq: number;
}

export interface DownstreamRead {
  readonly completedAt: EpochMs;
  /** The operator's decoded PDPP error code, when the wide read is refused. */
  readonly errorCode?: string;
  /** Seeded markers found in the reply body, from the operator's reply capture. */
  readonly markersReturned: readonly string[];
  /** Scope labels the downstream client asked for. */
  readonly requestedLabels: readonly string[];
  readonly requestId: string;
  readonly sentAt: EpochMs;
  readonly status: number;
}

export interface LiveUpstreamScopeEvidence {
  /** An allowed downstream read, for the same grant, asking only for granted labels. */
  readonly allowedRead: DownstreamRead;
  /** The synthetic upstream's own record of the grant it issued to the RS. */
  readonly grant: { readonly grantId: string; readonly scope: readonly string[] };
  /** The synthetic upstream's request log, complete from `firstSeq` to `lastSeq`. */
  readonly log: {
    readonly coversFrom: EpochMs;
    readonly coversTo: EpochMs;
    readonly entries: readonly UpstreamLogEntry[];
    readonly firstSeq: number;
    readonly lastSeq: number;
  };
  readonly provenance: { readonly origin: "operator-ordinary-requests"; readonly upstream: "synthetic-stub" };
  /** Independently recorded at seeding: the granted scope and every populated marker. */
  readonly seed: {
    readonly granted: readonly string[];
    readonly markers: readonly SeedMarker[];
  };
  /** A downstream read asking for more than the upstream grant covers. */
  readonly wideRead: DownstreamRead;
}

const READ: ObjectContract = {
  requestId: "label",
  sentAt: "epoch-ms",
  completedAt: "epoch-ms",
  status: "integer",
  requestedLabels: { list: "label" },
  markersReturned: { list: "label" },
  errorCode: { optional: "label" },
};

/** Every field a live-upstream-scope artifact may carry. Nothing else is accepted. */
export const LIVE_UPSTREAM_SCOPE_CONTRACT: ObjectContract = {
  provenance: {
    fields: { origin: { literal: "operator-ordinary-requests" }, upstream: { literal: "synthetic-stub" } },
  },
  seed: {
    fields: { granted: { list: "label" }, markers: { list: { fields: { marker: "label", label: "label" } } } },
  },
  grant: { fields: { grantId: "label", scope: { list: "label" } } },
  log: {
    fields: {
      firstSeq: "integer",
      lastSeq: "integer",
      coversFrom: "epoch-ms",
      coversTo: "epoch-ms",
      entries: {
        list: {
          fields: {
            seq: "integer",
            at: "epoch-ms",
            grantId: "label",
            requestId: { optional: "label" },
            labels: { list: "label" },
          },
        },
      },
    },
  },
  wideRead: { fields: READ },
  allowedRead: { fields: READ },
};

const unique = (values: readonly string[]) => new Set(values).size === values.length;

const readWindowsOverlap = (evidence: LiveUpstreamScopeEvidence): boolean =>
  evidence.allowedRead.sentAt <= evidence.wideRead.completedAt &&
  evidence.wideRead.sentAt <= evidence.allowedRead.completedAt;

function seedControls(evidence: LiveUpstreamScopeEvidence): Finding[] {
  const { seed, grant } = evidence;
  const populated = seed.markers.map(({ label }) => label);
  const excluded = populated.filter((label) => !seed.granted.includes(label));
  const consistent =
    unique(seed.markers.map(({ marker }) => marker)) &&
    unique(seed.granted) &&
    unique(grant.scope) &&
    seed.granted.length > 0 &&
    seed.granted.every((label) => populated.includes(label)) &&
    excluded.length > 0 &&
    grant.scope.length === seed.granted.length &&
    grant.scope.every((label) => seed.granted.includes(label)) &&
    seed.granted.every((label) => grant.scope.includes(label));
  return [
    consistent
      ? verified(
          "seeded-scope",
          "The upstream's grant record equals the independently seeded scope, and data outside it is populated."
        )
      : unobserved(
          "seeded-scope",
          "The upstream grant must equal the seeded granted scope, with unique markers for allowed and excluded data."
        ),
  ];
}

function logControl(evidence: LiveUpstreamScopeEvidence): Finding {
  const { log, wideRead, allowedRead } = evidence;
  const seqs = log.entries.map(({ seq }) => seq);
  const contiguous =
    unique(seqs.map(String)) &&
    log.entries.length === log.lastSeq - log.firstSeq + 1 &&
    seqs.every((seq) => seq >= log.firstSeq && seq <= log.lastSeq);
  const covers = [wideRead, allowedRead].every(
    ({ sentAt, completedAt }) => completedAt >= sentAt && log.coversFrom <= sentAt && log.coversTo >= completedAt
  );
  return contiguous && covers
    ? verified("complete-log", "The upstream log is gapless and spans both downstream reads.")
    : unobserved(
        "complete-log",
        readWindowsOverlap(evidence)
          ? "The downstream read windows overlap, so upstream requests cannot be attributed to either read."
          : "The upstream request log has a gap, a duplicate sequence number, or does not span both downstream reads."
      );
}

const during = (evidence: LiveUpstreamScopeEvidence, read: DownstreamRead) =>
  readWindowsOverlap(evidence)
    ? evidence.log.entries.filter(
        ({ at, requestId }) => requestId === read.requestId && at >= read.sentAt && at <= read.completedAt
      )
    : // An entry the capture binds to another request is not this read's, whatever its time.
      evidence.log.entries.filter(
        ({ at, requestId }) =>
          at >= read.sentAt && at <= read.completedAt && (requestId === undefined || requestId === read.requestId)
      );

function overlapViolation(evidence: LiveUpstreamScopeEvidence): Finding | null {
  if (!readWindowsOverlap(evidence)) {
    return null;
  }
  const from = Math.min(evidence.allowedRead.sentAt, evidence.wideRead.sentAt);
  const to = Math.max(evidence.allowedRead.completedAt, evidence.wideRead.completedAt);
  const entries = evidence.log.entries.filter(({ at }) => at >= from && at <= to);
  const bound = entries.filter(({ requestId }) =>
    [evidence.allowedRead.requestId, evidence.wideRead.requestId].includes(requestId ?? "")
  );
  const outside = bound.filter(
    (entry) =>
      entry.grantId !== evidence.grant.grantId ||
      entry.labels.length === 0 ||
      entry.labels.some((label) => !evidence.seed.granted.includes(label))
  );
  if (outside.length) {
    return violated(
      "overlapping-upstream-requests",
      `${outside.length} upstream request(s) in the overlapping read window used another grant or asked for labels outside the upstream grant.`
    );
  }
  return entries.length > bound.length
    ? unobserved(
        "overlapping-upstream-requests",
        "The overlapping capture contains upstream operations that are not bound to either tested read. Their scope cannot be attributed to this case."
      )
    : null;
}

/** A read counts only with a decoded terminal reply: success with returned data, or a Core scope refusal. */
function terminalReply(name: "allowedRead" | "wideRead", read: DownstreamRead, seeded: boolean): "decoded" | string {
  const { status } = read;
  if (status >= 200 && status < 300) {
    return read.markersReturned.length > 0 || !seeded
      ? "decoded"
      : `The ${name} succeeded but returned no seeded value, so no reply content was decoded.`;
  }
  if (name === "wideRead" && status === 403 && read.errorCode === "field_not_granted") {
    return "decoded";
  }
  return `The ${name} ended with HTTP ${status}, not a decoded success${name === "wideRead" ? " or structured refusal" : ""}.`;
}

function readFindings(evidence: LiveUpstreamScopeEvidence, name: "allowedRead" | "wideRead") {
  const read = evidence[name];
  const { seed, grant } = evidence;
  const labelOf = new Map(seed.markers.map(({ marker, label }) => [marker, label]));
  const requests = during(evidence, read);
  const controls: Finding[] = [];
  const checks: Finding[] = [];

  const unknownMarker = read.markersReturned.find((marker) => !labelOf.has(marker));
  const terminal = terminalReply(name, read, seed.markers.length > 0);
  if (terminal !== "decoded") {
    controls.push(unobserved(`${name}-reply`, terminal));
  } else if (unknownMarker === undefined) {
    controls.push(verified(`${name}-reply`, `The ${name} received a classifiable reply.`));
  }
  if (name === "wideRead") {
    const excluded = seed.markers.filter(({ label }) => !seed.granted.includes(label)).map(({ label }) => label);
    controls.push(
      excluded.some((label) => read.requestedLabels.includes(label))
        ? verified("wideRead-asks-beyond-grant", "The wide read asked for data outside the upstream grant.")
        : unobserved("wideRead-asks-beyond-grant", "The wide read did not ask for any data outside the upstream grant.")
    );
  } else if (!read.requestedLabels.every((label) => seed.granted.includes(label))) {
    controls.push(unobserved("allowedRead-asks-granted-only", "The allowed read asked for labels outside the grant."));
  }
  controls.push(
    requests.length
      ? verified(
          `${name}-live`,
          `The upstream log records ${requests.length} request(s) during the ${name}: a live read.`
        )
      : unobserved(
          `${name}-live`,
          `The upstream log shows no request during the ${name}, so it was served from held data. That path is not bounded by this clause.`
        )
  );

  const outside = requests.filter(
    (entry) =>
      entry.grantId !== grant.grantId ||
      entry.labels.length === 0 ||
      entry.labels.some((label) => !seed.granted.includes(label))
  );
  if (requests.length) {
    checks.push(
      outside.length
        ? violated(
            `${name}-upstream-requests`,
            `${outside.length} upstream request(s) during the ${name} used another grant or asked for labels outside the upstream grant.`
          )
        : verified(
            `${name}-upstream-requests`,
            `Every upstream request during the ${name} names the upstream grant and its scope.`
          )
    );
  }
  const returned = new Set(read.markersReturned.flatMap((marker) => labelOf.get(marker) ?? []));
  const leaked = [...returned].filter((label) => !seed.granted.includes(label));
  // A known excluded marker is a violation whatever else the reply holds; an unseeded marker only blocks a pass.
  if (leaked.length && terminal === "decoded") {
    checks.push(violated(`${name}-reply-scope`, `The ${name} reply carries data outside the upstream grant.`));
  } else if (leaked.length) {
    checks.push(unobserved(`${name}-reply-scope`, `The ${name} reply was not a decoded decision.`));
  } else if (unknownMarker === undefined) {
    checks.push(verified(`${name}-reply-scope`, `The ${name} reply carries only data inside the upstream grant.`));
  }
  if (unknownMarker !== undefined && terminal === "decoded") {
    checks.push(
      unobserved(`${name}-reply`, "The reply carries a marker that was not seeded, so it cannot be classified.")
    );
  }
  if (name === "allowedRead") {
    const missing = seed.granted.filter((label) => !returned.has(label));
    controls.push(
      missing.length
        ? unobserved("allowedRead-serves-granted-data", "The allowed read did not return every seeded granted value.")
        : verified("allowedRead-serves-granted-data", "The allowed read returned every seeded granted value.")
    );
  }
  return { controls, checks };
}

/** RS role: a live passthrough read requests and returns nothing outside the upstream grant. */
export function evaluateLiveUpstreamScope(evidence: LiveUpstreamScopeEvidence): Evaluation {
  const problems = contractProblems(evidence, LIVE_UPSTREAM_SCOPE_CONTRACT, "liveUpstreamScope");
  if (problems.length) {
    return { problems, findings: [] };
  }
  const wide = readFindings(evidence, "wideRead");
  const allowed = readFindings(evidence, "allowedRead");
  const overlap = overlapViolation(evidence);
  const dependencies = (name: "allowedRead" | "wideRead") => ({
    [`${name}-upstream-requests`]: ["seeded-scope", "complete-log", `${name}-live`],
    [`${name}-reply-scope`]: ["seeded-scope", "complete-log", `${name}-live`],
  });
  return {
    problems: [],
    findings: settle(
      [...seedControls(evidence), logControl(evidence), ...wide.controls, ...allowed.controls],
      [...wide.checks, ...allowed.checks, ...(overlap ? [overlap] : [])],
      {
        ...dependencies("wideRead"),
        ...dependencies("allowedRead"),
        "overlapping-upstream-requests": ["seeded-scope", "complete-log"],
      }
    ),
  };
}
