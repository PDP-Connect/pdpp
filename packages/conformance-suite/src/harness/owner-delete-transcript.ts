// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ObjectContract } from "./artifact-contract.ts";
import { contractProblems } from "./artifact-contract.ts";
import { CORE_HTTP_VERSION } from "./http.ts";
import type { Evaluation } from "./passive-findings.ts";
import { unobserved, verified, violated } from "./passive-findings.ts";

/** Sanitized records from one deployment. Collect both controls independently of the DELETE response. */
export interface OwnerDeleteTranscript {
  /** Effective authority from issuance or scope records at request time, including permission to delete. */
  readonly authorization: {
    readonly ownerAlias: string;
    readonly kind: "owner";
    readonly active: boolean;
    readonly operation: "delete";
    readonly stream: string;
    readonly instanceId: string;
  };
  /** Exact pair opted in by the fixture owner and known to be live at the time of the request. */
  readonly disposableRecord: { readonly stream: string; readonly id: string; readonly instanceId: string };
  /** Advertised Core query base path for the deployment that answered. */
  readonly queryBase: string;
  /** Capture from the named deployment, using its Core query base. Retain aliases only. */
  readonly request: {
    readonly ownerAlias: string;
    readonly method: "DELETE";
    readonly origin: string;
    readonly path: string;
    readonly query: { readonly instance_id: string };
    readonly version: string;
  };
  readonly response: {
    readonly status: number;
    readonly version?: string;
    readonly code?: string;
    readonly type?: string;
  };
}

const OWNER_DELETE_CONTRACT = {
  queryBase: "path",
  disposableRecord: { fields: { stream: "label", id: "label", instanceId: "label" } },
  authorization: {
    fields: {
      ownerAlias: "label",
      kind: { literal: "owner" },
      active: "boolean",
      operation: { literal: "delete" },
      stream: "label",
      instanceId: "label",
    },
  },
  request: {
    fields: {
      ownerAlias: "label",
      method: { literal: "DELETE" },
      origin: "label",
      path: "path",
      query: { fields: { instance_id: "label" } },
      version: { literal: CORE_HTTP_VERSION },
    },
  },
  response: {
    fields: {
      status: "integer",
      version: { optional: "label" },
      code: { optional: "label" },
      type: { optional: "label" },
    },
  },
} as const satisfies ObjectContract;

const TRAILING_SLASH = /\/$/u;
const ENDPOINT = "owner DELETE endpoint";

export function evaluateOwnerDelete(transcript: OwnerDeleteTranscript, streamsUrl: URL): Evaluation {
  const problems = contractProblems(transcript, OWNER_DELETE_CONTRACT);
  if (problems.length > 0) {
    return { findings: [], problems };
  }
  const { authorization, disposableRecord, queryBase, request, response } = transcript;
  const { stream, id, instanceId } = disposableRecord;
  if (
    !authorization.active ||
    authorization.ownerAlias !== request.ownerAlias ||
    authorization.stream !== stream ||
    authorization.instanceId !== instanceId ||
    request.query.instance_id !== instanceId
  ) {
    return {
      findings: [unobserved(ENDPOINT, "The request lacks matching owner delete authority for the disposable pair.")],
      problems,
    };
  }
  if (
    request.origin !== streamsUrl.origin ||
    streamsUrl.pathname !== `${queryBase.replace(TRAILING_SLASH, "")}/streams/` ||
    !(stream.isWellFormed() && id.isWellFormed()) ||
    request.path !==
      `${queryBase.replace(TRAILING_SLASH, "")}/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}` ||
    URL.parse(`${request.origin}${request.path}`)?.pathname !== request.path
  ) {
    return {
      findings: [unobserved(ENDPOINT, "The capture does not bind a canonical detail path to a Core 0.1 response.")],
      problems,
    };
  }

  const { status } = response;
  if (response.version !== CORE_HTTP_VERSION) {
    return {
      findings: [unobserved(ENDPOINT, "The capture does not establish the Core 0.1 response contract.")],
      problems,
    };
  }
  const decodedUnavailable = status === 501 && response.code === "not_implemented" && response.type === "api_error";
  if (decodedUnavailable || ([401, 403, 404, 405].includes(status) && response.code?.trim() && response.type?.trim())) {
    return {
      findings: [violated(ENDPOINT, `The decoded target refused an authorized owner DELETE with HTTP ${status}.`)],
      problems,
    };
  }
  const finding =
    status === 204
      ? verified(ENDPOINT, "An authorized owner DELETE returned HTTP 204.")
      : unobserved(ENDPOINT, "No decoded owner DELETE acknowledgement or refusal establishes availability.");
  return { findings: [finding], problems };
}
