// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A lifecycle wire trace for UU API built from the suite peer's own request log.
//
// UU API sends its lifecycle queries, reports and revocations to the suite's AS stand-in, which logs each request it
// receives. This turns that log into the records the client-role lifecycle cases read. The peer is the only capture, so the
// trace says so (`suite-peer-observed`): it can judge what the client sent and never what an authorization server decided.
// No credential is kept: the token a request carried becomes a digest and an identifier derived from it.

import { createHash } from "node:crypto";
import type { ClientRequest } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../harness/client-oauth.ts";
import type {
  AsDecision,
  ClientEgress,
  ClientRecoveryRequest,
  ClientRevocationRequest,
  CredentialControl,
  LifecycleForm,
  LifecycleWireTrace,
  WireClaims,
} from "../harness/lifecycle-wire-trace.ts";
import { claimsDigest } from "../harness/lifecycle-wire-trace.ts";
import type { PushedRecovery } from "./uu-account-peer.ts";

export interface PeerWireInput {
  readonly captureId: string;
  readonly clientId: string;
  /** The stand-in AS's origin, its issuer. */
  readonly issuer: string;
  /** The owner's choice the application passed to UU API's disconnect route, and when the owner made it. */
  readonly ownerChoice?: { readonly at?: number; readonly disposition: "keep" | "delete" };
  /** The recovery requests the Account-shaped peer received while this trace was captured. */
  readonly recoveries?: readonly PushedRecovery[];
  readonly requests: readonly ClientRequest[];
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const form = (request: ClientRequest) => new URLSearchParams(request.rawBody ?? "");
const at = (request: ClientRequest) => request.receivedAtMs ?? 0;

function lifecycleForm(request: ClientRequest): LifecycleForm {
  const params = form(request);
  const grantIds = params.getAll("grant_id");
  const optional = (name: string) => params.get(name) ?? undefined;
  const entries = {
    disposition: optional("pdpp_disposition"),
    instructionId: optional("instruction_id"),
    report: optional("report"),
    reportedAt: optional("reported_at"),
    retainedUntil: optional("retained_until"),
    tokenTypeHint: optional("token_type_hint"),
  };
  return {
    contentType: (request.headers["content-type"] as string | undefined)?.split(";").at(0) ?? "",
    grantIdCount: grantIds.length,
    grantIds,
    instructionIdPresent: entries.instructionId !== undefined,
    ...Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined)),
  };
}

/** One revocation request as the client sent it, beside the owner's choice. */
function revocationRow(
  request: ClientRequest,
  index: number,
  clientId: string,
  ownerChoice: PeerWireInput["ownerChoice"]
): ClientRevocationRequest {
  const params = form(request);
  const disposition = params.get("pdpp_disposition");
  const reported = Date.parse(params.get("reported_at") ?? "");
  return {
    clientId,
    ...(ownerChoice ? { ownerChoice: ownerChoice.disposition } : {}),
    ...(ownerChoice?.at === undefined ? {} : { ownerChoiceAt: ownerChoice.at }),
    ...(disposition === null ? {} : { pdppDisposition: disposition }),
    ...(Number.isNaN(reported) ? {} : { reportedAt: reported }),
    requestId: `revocation-${index}`,
    sentAt: at(request),
  };
}

/** The trace of every lifecycle query, report and revocation the client sent to the peer, in the peer's log order. */
export function wireTraceFromPeerLog({
  captureId,
  clientId,
  issuer,
  ownerChoice,
  recoveries = [],
  requests,
}: PeerWireInput): LifecycleWireTrace {
  const endpoint = `${issuer}${FIXTURE_AS_PATHS.lifecycle}`;
  const controls = new Map<string, CredentialControl>();
  const decisions: AsDecision[] = [];
  const egress: ClientEgress[] = [];
  const clientRevocations: ClientRevocationRequest[] = [];
  requests.forEach((request, index) => {
    if (request.method !== "POST") {
      return;
    }
    if (request.path === FIXTURE_AS_PATHS.revocation) {
      clientRevocations.push(revocationRow(request, index, clientId, ownerChoice));
      return;
    }
    if (request.path !== FIXTURE_AS_PATHS.lifecycle) {
      return;
    }
    const lifecycle = lifecycleForm(request);
    const credentialDigest = sha256(form(request).get("token") ?? "");
    const credentialId = `credential-${credentialDigest.slice(0, 16)}`;
    const existing = controls.get(credentialId);
    controls.set(credentialId, {
      clientId,
      clientType: "public",
      grantIds: [...new Set([...(existing?.grantIds ?? []), ...(lifecycle.grantIds ?? [])])],
      id: credentialId,
      issuedAt: 0,
      kind: "access",
      tokenSha256: credentialDigest,
    });
    const claims: WireClaims = {
      form: lifecycle,
      method: "POST",
      operation: lifecycle.report !== undefined || lifecycle.disposition !== undefined ? "write" : "query",
      url: endpoint,
    };
    const common = {
      claims,
      claimsSha256: claimsDigest(claims),
      clientId,
      credentialId,
      transactionId: `request-${index}`,
    };
    egress.push({ ...common, sentAt: at(request) });
    decisions.push({
      ...common,
      origin: "ordinary-request",
      receivedAt: at(request),
      status: request.responseStatus ?? 0,
    });
  });
  return {
    approvals: [],
    clientRevocations,
    configuration: { endpoint, issuer },
    controls: [...controls.values()],
    decisions,
    egress,
    instructions: [],
    proofWindowMs: 0,
    provenance: { captureId, origin: "suite-peer-observed" },
    recoveryRequests: recoveries.map(
      (row, index): ClientRecoveryRequest => ({
        clientId,
        detailTypes: row.detailTypes,
        requestId: `recovery-${index}`,
        requestsReadOrProcessing: row.requestsReadOrProcessing,
        sentAt: row.receivedAtMs,
      })
    ),
    retries: [],
    revocations: [],
  };
}
