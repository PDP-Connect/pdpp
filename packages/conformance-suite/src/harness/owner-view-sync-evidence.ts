// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ObjectContract } from "./artifact-contract.ts";
import { contractProblems } from "./artifact-contract.ts";
import { isNonDecision } from "./http.ts";
import type { Evaluation, Finding } from "./passive-findings.ts";
import { settle, unobserved, verified, violated } from "./passive-findings.ts";

interface OwnerViewContext {
  readonly origin: string;
  readonly path: string;
  readonly scopeSha256: string;
  readonly subjectSha256: string;
  readonly view: string;
}

interface ViewResolution {
  /** From the serving owner-view resolver, independently of any sync reply. */
  readonly context: OwnerViewContext;
  readonly effectiveAt: number;
  readonly fields: readonly string[];
  /** Digest of the serving configuration with just this view's field set omitted. */
  readonly otherConfigSha256: string;
  readonly revision: string;
}

interface SyncRead {
  readonly at: number;
  readonly credentialSha256: string;
  readonly request: {
    readonly context: OwnerViewContext;
    readonly method: "GET";
    /** Entire query apart from the view captured in context. This trial uses no other parameters. */
    readonly query: {
      readonly changesSinceBeginning?: "beginning";
      readonly changesSinceSha256?: string;
    };
    readonly tokenKind: "owner";
    readonly version: "0.1";
  };
  readonly response: {
    readonly checkpointSha256?: string;
    readonly code?: string;
    readonly hasMore?: boolean;
    readonly recordCount: number;
    readonly status: number;
    readonly type?: string;
    readonly version?: string;
  };
  /** Active revision from the RS request log. */
  readonly viewRevision: string;
}

interface ClientSyncRequest {
  readonly clientInstanceSha256: string;
  readonly credentialSha256: string;
  readonly ordinal: number;
  readonly request: Omit<SyncRead["request"], "query"> & {
    readonly query: SyncRead["request"]["query"] & { readonly cursorSha256?: string };
  };
  readonly sentAt: number;
}

export interface OwnerViewSyncEvidence {
  readonly changedOpen: SyncRead;
  readonly changedResume: SyncRead;
  readonly newResolution: ViewResolution;
  readonly oldResolution: ViewResolution;
  /** From the history store at replay time, independently of the replay reply and issuance deadline. */
  readonly originalHistory?: {
    readonly checkpointSha256: string;
    readonly observedAt: number;
    readonly retained: boolean;
  };
  /** Checkpoint expiration from the issuance record, independent of the replay reply. */
  readonly originalIssuance: { readonly checkpointSha256: string; readonly expiresAt: number };
  readonly originalOpen: SyncRead;
  readonly originalResume: SyncRead;
  readonly provenance: "operator-ordinary-owner-sync";
  readonly replay: SyncRead;
}

export interface OwnerViewSyncClientEvidence {
  readonly capture: {
    readonly origin: "ordinary-client-wire-capture";
    readonly targetId: string;
    readonly targetVersion: string;
    readonly rejected: ClientSyncRequest & {
      readonly exchangeSha256: string;
      readonly deliveredAt: number;
      readonly response: { readonly status: number; readonly code: string; readonly type: string };
    };
    /** Adjacent in the complete request log for this client instance and named view. */
    readonly nextRequest: ClientSyncRequest;
  };
  /** Exchange identifier from the server's replay log, also recorded by the client capture. */
  readonly replayExchangeSha256: string;
  readonly trial: OwnerViewSyncEvidence;
}

const CONTEXT: ObjectContract = {
  origin: "label",
  path: "path",
  scopeSha256: "sha256",
  subjectSha256: "sha256",
  view: "label",
};
const RESOLUTION: ObjectContract = {
  context: { fields: CONTEXT },
  effectiveAt: "epoch-ms",
  fields: { list: "label" },
  otherConfigSha256: "sha256",
  revision: "label",
};
const QUERY: ObjectContract = {
  changesSinceBeginning: { optional: { literal: "beginning" } },
  changesSinceSha256: { optional: "sha256" },
};
const REQUEST: ObjectContract = {
  context: { fields: CONTEXT },
  method: { literal: "GET" },
  tokenKind: { literal: "owner" },
  version: { literal: "0.1" },
};
const READ: ObjectContract = {
  at: "epoch-ms",
  credentialSha256: "sha256",
  request: {
    fields: {
      ...REQUEST,
      query: { fields: QUERY },
    },
  },
  response: {
    fields: {
      checkpointSha256: { optional: "sha256" },
      code: { optional: "label" },
      hasMore: { optional: "boolean" },
      recordCount: "integer",
      status: "integer",
      type: { optional: "label" },
      version: { optional: "label" },
    },
  },
  viewRevision: "label",
};

const CONTRACT: ObjectContract = {
  provenance: { literal: "operator-ordinary-owner-sync" },
  originalHistory: {
    optional: { fields: { checkpointSha256: "sha256", observedAt: "epoch-ms", retained: "boolean" } },
  },
  originalIssuance: { fields: { checkpointSha256: "sha256", expiresAt: "epoch-ms" } },
  oldResolution: { fields: RESOLUTION },
  newResolution: { fields: RESOLUTION },
  originalOpen: { fields: READ },
  originalResume: { fields: READ },
  replay: { fields: READ },
  changedOpen: { fields: READ },
  changedResume: { fields: READ },
};

const CLIENT_REQUEST: ObjectContract = {
  clientInstanceSha256: "sha256",
  ordinal: "integer",
  sentAt: "epoch-ms",
  credentialSha256: "sha256",
  request: {
    fields: {
      ...REQUEST,
      query: { fields: { ...QUERY, cursorSha256: { optional: "sha256" } } },
    },
  },
};
const CLIENT_CONTRACT: ObjectContract = {
  trial: { fields: CONTRACT },
  replayExchangeSha256: "sha256",
  capture: {
    fields: {
      origin: { literal: "ordinary-client-wire-capture" },
      targetId: "label",
      targetVersion: "label",
      rejected: {
        fields: {
          ...CLIENT_REQUEST,
          exchangeSha256: "sha256",
          deliveredAt: "epoch-ms",
          response: { fields: { status: "integer", code: "label", type: "label" } },
        },
      },
      nextRequest: { fields: CLIENT_REQUEST },
    },
  },
};

const STREAM_RECORDS_SUFFIX = /^[^/]+\/records$/u;
const BEGINNING = createHash("sha256").update("beginning").digest("hex");

function terminalCheckpoint({ response }: SyncRead): string | undefined {
  if (
    response.status === 200 &&
    response.version === "0.1" &&
    response.hasMore === false &&
    response.checkpointSha256 !== BEGINNING &&
    response.code === undefined &&
    response.type === undefined
  ) {
    return response.checkpointSha256;
  }
  return undefined;
}

function usesCheckpoint(read: SyncRead, checkpoint: string | undefined): boolean {
  const { query } = read.request;
  return (
    checkpoint !== undefined && query.changesSinceSha256 === checkpoint && query.changesSinceBeginning === undefined
  );
}

function workingSession(open: SyncRead, resume: SyncRead): boolean {
  const { query } = open.request;
  return (
    query.changesSinceBeginning === "beginning" &&
    query.changesSinceSha256 === undefined &&
    open.response.recordCount > 0 &&
    usesCheckpoint(resume, terminalCheckpoint(open)) &&
    terminalCheckpoint(resume) !== undefined
  );
}

function control(facet: string, holds: boolean, evidence: string): Finding {
  return holds ? verified(facet, evidence) : unobserved(facet, `Missing control: ${evidence}`);
}

export function evaluateOwnerViewSync(evidence: OwnerViewSyncEvidence, targetStreams: URL): Evaluation {
  const problems = contractProblems(evidence, CONTRACT);
  if (problems.length) {
    return { problems, findings: [] };
  }
  return evaluateTrial(evidence, targetStreams);
}

function evaluateTrial(evidence: OwnerViewSyncEvidence, targetStreams: URL): Evaluation {
  const { originalOpen, originalResume, oldResolution, newResolution, replay, changedOpen, changedResume } = evidence;
  const reads = [originalOpen, originalResume, replay, changedOpen, changedResume];
  if (reads.some(({ response }) => response.recordCount < 0 || response.status < 200 || response.status > 599)) {
    return { problems: ["The sync capture contains an invalid HTTP status or record count"], findings: [] };
  }

  const oldFields = new Set(oldResolution.fields);
  const newFields = new Set(newResolution.fields);
  const { origin, path } = oldResolution.context;
  const sameContext =
    origin === targetStreams.origin &&
    path.startsWith(targetStreams.pathname) &&
    STREAM_RECORDS_SUFFIX.test(path.slice(targetStreams.pathname.length)) &&
    new URL(path, targetStreams).pathname === path &&
    isDeepStrictEqual(oldResolution.context, newResolution.context) &&
    reads.every(
      (read) =>
        read.credentialSha256 === originalOpen.credentialSha256 &&
        isDeepStrictEqual(read.request.context, oldResolution.context)
    );
  const pinnedResolutions =
    oldResolution.revision !== newResolution.revision &&
    oldResolution.otherConfigSha256 === newResolution.otherConfigSha256 &&
    [originalOpen, originalResume].every((read) => read.viewRevision === oldResolution.revision) &&
    [replay, changedOpen, changedResume].every((read) => read.viewRevision === newResolution.revision) &&
    oldResolution.effectiveAt <= originalOpen.at &&
    originalOpen.at < originalResume.at &&
    originalResume.at < newResolution.effectiveAt &&
    newResolution.effectiveAt <= replay.at &&
    replay.at < changedOpen.at &&
    changedOpen.at < changedResume.at;

  const originalCheckpoint = terminalCheckpoint(originalOpen);
  const { originalHistory } = evidence;
  const controls = [
    control(
      "same-owner-view",
      sameContext,
      "All reads use the same owner credential, scope and view name at a list endpoint of the evaluated resource server."
    ),
    control(
      "view-resolution",
      pinnedResolutions && !isDeepStrictEqual(oldFields, newFields),
      "Independent configuration records pin different field sets for the same view before and after the change."
    ),
    control(
      "original-checkpoint",
      workingSession(originalOpen, originalResume) &&
        usesCheckpoint(replay, originalCheckpoint) &&
        originalCheckpoint === evidence.originalIssuance.checkpointSha256 &&
        replay.at < evidence.originalIssuance.expiresAt,
      "The original checkpoint works before the change and is retried before its issuance deadline."
    ),
    control(
      "retained-history",
      originalHistory?.retained === true &&
        originalHistory.checkpointSha256 === originalCheckpoint &&
        originalHistory.observedAt === replay.at,
      "Independent storage evidence shows the original checkpoint's required history is available at replay."
    ),
    control(
      "new-checkpoint",
      workingSession(changedOpen, changedResume) && terminalCheckpoint(changedOpen) !== originalCheckpoint,
      "A fresh beginning session populates the changed view and issues its own working checkpoint."
    ),
  ];
  const replayResponse = replay.response;
  const rejected =
    replayResponse.status === 400 &&
    replayResponse.code === "invalid_cursor" &&
    replayResponse.type === "invalid_request_error" &&
    replayResponse.recordCount === 0 &&
    replayResponse.checkpointSha256 === undefined;
  const structuredRefusal =
    replayResponse.status >= 400 &&
    replayResponse.status < 500 &&
    replayResponse.status !== 401 &&
    replayResponse.status !== 404 &&
    !isNonDecision(replayResponse.status) &&
    replayResponse.code !== undefined &&
    replayResponse.type !== undefined;
  const decodedTerminal = terminalCheckpoint(replay) !== undefined || structuredRefusal;
  let result: Finding;
  if (replayResponse.version !== "0.1") {
    result = unobserved("old-checkpoint-rejection", "The replay response does not establish the Core 0.1 contract.");
  } else if (replayResponse.status === 200 && replayResponse.recordCount > 0) {
    result = violated(
      "old-checkpoint-rejection",
      "The old checkpoint replay emitted records under the changed view, even though its terminal checkpoint was not captured."
    );
  } else if (rejected) {
    result = verified(
      "old-checkpoint-rejection",
      "The changed view refuses the original checkpoint with 400 invalid_cursor."
    );
  } else if (decodedTerminal) {
    result = violated(
      "old-checkpoint-rejection",
      `The old checkpoint returned HTTP ${replayResponse.status} without a clean invalid_cursor refusal.`
    );
  } else {
    result = unobserved(
      "old-checkpoint-rejection",
      `The replay response HTTP ${replayResponse.status} is not a decoded terminal decision.`
    );
  }
  return {
    problems: [],
    findings: settle(controls, [result], {
      "old-checkpoint-rejection": ["same-owner-view", "view-resolution", "original-checkpoint", "retained-history"],
    }),
  };
}

export function evaluateOwnerViewSyncRestart(
  evidence: OwnerViewSyncClientEvidence,
  target: { readonly targetId: string; readonly targetVersion: string; readonly streamsUrl: URL }
): Evaluation {
  const problems = contractProblems(evidence, CLIENT_CONTRACT);
  if (problems.length) {
    return { problems, findings: [] };
  }
  const { trial, capture, replayExchangeSha256 } = evidence;
  const comparison = evaluateTrial(trial, target.streamsUrl);
  if (comparison.problems.length) {
    return comparison;
  }

  const { replay } = trial;
  const { rejected, nextRequest } = capture;
  const { status, code, type } = replay.response;
  const controls = [
    control(
      "changed-view-refusal",
      comparison.findings.every(({ state }) => state === "verified"),
      "The independent view resolutions, working sync sessions and unexpired checkpoint establish the changed-view refusal."
    ),
    control(
      "client-delivery",
      capture.targetId === target.targetId &&
        capture.targetVersion === target.targetVersion &&
        rejected.exchangeSha256 === replayExchangeSha256 &&
        rejected.credentialSha256 === replay.credentialSha256 &&
        isDeepStrictEqual(rejected.request, replay.request) &&
        isDeepStrictEqual(rejected.response, { status, code, type }) &&
        rejected.sentAt <= replay.at &&
        replay.at < rejected.deliveredAt,
      "The tested client's capture shows delivery of the archived replay's exact invalid_cursor refusal."
    ),
    control(
      "next-same-view-request",
      nextRequest.clientInstanceSha256 === rejected.clientInstanceSha256 &&
        nextRequest.credentialSha256 === rejected.credentialSha256 &&
        isDeepStrictEqual(nextRequest.request.context, rejected.request.context) &&
        rejected.ordinal >= 0 &&
        nextRequest.ordinal === rejected.ordinal + 1 &&
        rejected.deliveredAt < nextRequest.sentAt &&
        nextRequest.sentAt <= trial.changedResume.at,
      "The next request is from the same client instance for the same owner view after delivery and within the trial."
    ),
  ];
  const { query } = nextRequest.request;
  const restarted =
    query.changesSinceBeginning === "beginning" &&
    query.changesSinceSha256 === undefined &&
    query.cursorSha256 === undefined;
  const result = restarted
    ? verified("client-restart", "The client sent changes_since=beginning without a cursor.")
    : violated("client-restart", "The client did not send a fresh changes_since=beginning request without a cursor.");
  return { problems, findings: settle(controls, [result]) };
}
