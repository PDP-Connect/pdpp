// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the suite's own authorization server saw of a client's lifecycle requests, as a lifecycle wire trace.
//
// In the client role the suite plays the authorization server (client-issuer.ts, client-adapter.ts), so every lifecycle
// request the client sends passes through suite code. This module turns the request log of that peer into the
// records `evaluateWire` judges: one capture stands for both sides of each exchange (provenance
// `suite-peer-observed`), so it can judge only what the client sent. The client supplies nothing, and neither does the
// target: the claims are read from the request as received, and the credential is known from what the peer issued.

import { createHash } from "node:crypto";
import type { ClientRequest } from "./client-adapter.ts";
import type {
  AsDecision,
  ClientEgress,
  CredentialControl,
  EpochMs,
  LifecycleForm,
  LifecycleWireTrace,
  WireClaims,
} from "./lifecycle-wire-trace.ts";
import { claimsDigest } from "./lifecycle-wire-trace.ts";

/** One client against one suite-run authorization server, and what that server issued the client. */
export interface PeerLifecycleSession {
  readonly clientId: string;
  readonly clientType: "public" | "confidential";
  /** The grants the peer issued the credential for. */
  readonly grantIds: readonly string[];
  /** When the peer issued the credential, on the clock `performance.now()` reads. */
  readonly issuedAtMs: number;
  readonly issuer: string;
  readonly label: string;
  readonly lifecyclePath: string;
  /** The token endpoint method the peer registered the client for; absent for a public client. */
  readonly registeredAuthMethod?: string;
  readonly requests: readonly ClientRequest[];
}

const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
const epoch = (monotonicMs: number): EpochMs => Math.round(performance.timeOrigin + monotonicMs);
const JWT_BEARER_ASSERTION = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
const BASIC_SCHEME = /^basic\s/iu;

/** The client authentication method a request shows, named from where the credential travelled, never its value. */
function authMethodOf(request: ClientRequest, form: URLSearchParams): string {
  const header = request.headers.authorization as string | undefined;
  if (header !== undefined && BASIC_SCHEME.test(header)) {
    return "client_secret_basic";
  }
  if (form.get("client_assertion_type") === JWT_BEARER_ASSERTION || form.has("client_assertion")) {
    return "client_assertion";
  }
  return form.has("client_secret") ? "client_secret_post" : "none";
}

function lifecycleForm(request: ClientRequest, form: URLSearchParams): LifecycleForm {
  const grantIds = form.getAll("grant_id");
  const report = form.get("report");
  const disposition = form.get("pdpp_disposition");
  const instructionId = form.get("instruction_id");
  const reportedAt = form.get("reported_at");
  const retainedUntil = form.get("retained_until");
  const hint = form.get("token_type_hint");
  return {
    authMethod: authMethodOf(request, form),
    contentType: (request.headers["content-type"] as string | undefined) ?? "",
    grantIdCount: grantIds.length,
    grantIds,
    instructionIdPresent: instructionId !== null && instructionId !== "",
    ...(instructionId ? { instructionId } : {}),
    ...(report === null ? {} : { report }),
    ...(disposition === null ? {} : { disposition }),
    ...(reportedAt === null ? {} : { reportedAt }),
    ...(retainedUntil === null ? {} : { retainedUntil }),
    ...(hint === null ? {} : { tokenTypeHint: hint }),
  };
}

/**
 * The lifecycle trace of one peer session: each completed POST to the lifecycle endpoint becomes a decision and its
 * paired egress record, with a credential control built from what the peer issued. Requests the peer never answered
 * are left out, since an exchange needs the peer's response to count.
 */
export function peerLifecycleTrace(session: PeerLifecycleSession): LifecycleWireTrace {
  const endpoint = `${session.issuer}${session.lifecyclePath}`;
  const controls = new Map<string, CredentialControl>();
  const decisions: AsDecision[] = [];
  const egress: ClientEgress[] = [];
  const issuedAt = epoch(session.issuedAtMs);
  for (const [index, request] of session.requests.entries()) {
    if (
      !(
        request.method === "POST" &&
        request.path === session.lifecyclePath &&
        request.responseStatus !== undefined &&
        request.receivedAtMs !== undefined
      )
    ) {
      continue;
    }
    const form = new URLSearchParams(request.rawBody ?? "");
    const token = form.get("token") ?? "";
    const tokenSha256 = sha256Hex(token);
    const credentialId = `${session.label}-credential-${tokenSha256.slice(0, 12)}`;
    if (!controls.has(credentialId)) {
      controls.set(credentialId, {
        id: credentialId,
        clientId: session.clientId,
        clientType: session.clientType,
        grantIds: session.grantIds,
        issuedAt,
        kind: "access",
        tokenSha256,
        ...(session.registeredAuthMethod === undefined ? {} : { registeredAuthMethod: session.registeredAuthMethod }),
      });
    }
    const parsed = lifecycleForm(request, form);
    const claims: WireClaims = {
      method: "POST",
      operation: parsed.report !== undefined || parsed.disposition !== undefined ? "write" : "query",
      url: endpoint,
      form: parsed,
    };
    const claimsSha256 = claimsDigest(claims);
    const transactionId = `${session.label}-${index}`;
    const at = epoch(request.receivedAtMs);
    egress.push({ claims, claimsSha256, clientId: session.clientId, credentialId, sentAt: at, transactionId });
    decisions.push({
      claims,
      claimsSha256,
      clientId: session.clientId,
      credentialId,
      origin: "ordinary-request",
      receivedAt: at,
      status: request.responseStatus,
      transactionId,
    });
  }
  return {
    approvals: [],
    configuration: { endpoint, issuer: session.issuer },
    controls: [...controls.values()],
    decisions,
    egress,
    instructions: [],
    proofWindowMs: 300_000,
    provenance: { captureId: `suite-peer-${session.label}`, origin: "suite-peer-observed" },
    retries: [],
    revocations: [],
  };
}
