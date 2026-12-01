// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { ObjectContract } from "./artifact-contract.ts";
import { contractProblems } from "./artifact-contract.ts";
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

export interface OwnerViewSyncEvidence {
  readonly changedOpen: SyncRead;
  readonly changedResume: SyncRead;
  readonly newResolution: ViewResolution;
  readonly oldResolution: ViewResolution;
  /** Checkpoint expiration from the issuance record, independent of the replay reply. */
  readonly originalIssuance: { readonly checkpointSha256: string; readonly expiresAt: number };
  readonly originalOpen: SyncRead;
  readonly originalResume: SyncRead;
  readonly provenance: "operator-ordinary-owner-sync";
  readonly replay: SyncRead;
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
const READ: ObjectContract = {
  at: "epoch-ms",
  credentialSha256: "sha256",
  request: {
    fields: {
      context: { fields: CONTEXT },
      method: { literal: "GET" },
      query: {
        fields: {
          changesSinceBeginning: { optional: { literal: "beginning" } },
          changesSinceSha256: { optional: "sha256" },
        },
      },
      tokenKind: { literal: "owner" },
      version: { literal: "0.1" },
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
  originalIssuance: { fields: { checkpointSha256: "sha256", expiresAt: "epoch-ms" } },
  oldResolution: { fields: RESOLUTION },
  newResolution: { fields: RESOLUTION },
  originalOpen: { fields: READ },
  originalResume: { fields: READ },
  replay: { fields: READ },
  changedOpen: { fields: READ },
  changedResume: { fields: READ },
};

const LIST_PATH = /\/streams\/[^/]+\/records$/u;

function terminalCheckpoint({ response }: SyncRead): string | undefined {
  if (
    response.status === 200 &&
    response.version === "0.1" &&
    response.hasMore === false &&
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

export function evaluateOwnerViewSync(evidence: OwnerViewSyncEvidence): Evaluation {
  const problems = contractProblems(evidence, CONTRACT);
  if (problems.length) {
    return { problems, findings: [] };
  }
  const { originalOpen, originalResume, oldResolution, newResolution, replay, changedOpen, changedResume } = evidence;
  const reads = [originalOpen, originalResume, replay, changedOpen, changedResume];
  if (reads.some(({ response }) => response.recordCount < 0 || response.status < 200 || response.status > 599)) {
    return { problems: ["The sync capture contains an invalid HTTP status or record count"], findings: [] };
  }

  const oldFields = new Set(oldResolution.fields);
  const newFields = new Set(newResolution.fields);
  const sameContext =
    LIST_PATH.test(oldResolution.context.path) &&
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
  const controls = [
    control(
      "same-owner-view",
      sameContext,
      "All reads use the same owner credential, scope, list endpoint and view name."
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
      "The original checkpoint works before the change and is retried before its original expiration."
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
  const result = rejected
    ? verified("old-checkpoint-rejection", "The changed view refuses the original checkpoint with 400 invalid_cursor.")
    : violated(
        "old-checkpoint-rejection",
        `The old checkpoint returned HTTP ${replayResponse.status} without a clean invalid_cursor refusal.`
      );
  return { problems, findings: settle(controls, [result]) };
}
