// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import type { ClientRequest } from "../harness/client-adapter.ts";
import type { FixtureTokenIssuance } from "../harness/client-oauth.ts";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import type {
  CredentialControl,
  LifecycleForm,
  LifecycleWireTrace,
  RecoveryApproval,
  WireClaims,
} from "../harness/lifecycle-wire-trace.ts";
import { claimsDigest } from "../harness/lifecycle-wire-trace.ts";
import { ACCOUNT_PAR_PATH, recoveryShapes } from "./uu-account-peer.ts";

const OAUTH_ERROR = /^[a-z_]{1,48}$/u;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const epochNow = () => Math.floor(performance.timeOrigin + performance.now());

function credentialId(token: string | null): string {
  return token === null ? "missing-token" : `credential-${sha256(token)}`;
}

export function issuedCredential(
  fields: Omit<CredentialControl, "id" | "tokenSha256">,
  token: string
): CredentialControl {
  return { ...fields, id: credentialId(token), tokenSha256: sha256(token) };
}

interface Issued {
  readonly control: CredentialControl;
  readonly token: string;
}
const RECOVERY_DETAIL = "https://pdpp.dev/grant-lifecycle";

function issuedScope(details: readonly Record<string, unknown>[]) {
  const dataGrantIds = details.flatMap((detail) => {
    const id = (detail.grant as { grant_id?: unknown } | undefined)?.grant_id;
    return typeof id === "string" ? [id] : [];
  });
  const recovery = details.find((detail) => detail.type === RECOVERY_DETAIL);
  const recoveredIds = Array.isArray(recovery?.grant_ids)
    ? recovery.grant_ids.filter((id): id is string => typeof id === "string")
    : [];
  return { dataGrantIds, recovery, grantIds: recovery ? recoveredIds : dataGrantIds };
}

export function createCredentialCapture(clientId: string) {
  const credentials = new Map<string, Issued>();
  const approvals: RecoveryApproval[] = [];

  function record({ approvedRecoveryGrantIds, issuedAt, response }: FixtureTokenIssuance): void {
    const details: unknown = response.authorization_details;
    if (!(Array.isArray(details) && typeof response.access_token === "string")) {
      return;
    }
    const { dataGrantIds, recovery, grantIds } = issuedScope(details);
    if (grantIds.length === 0) {
      return;
    }
    const base = { clientId, clientType: "public", grantIds, issuedAt } as const;
    const expiredAt = typeof response.expires_in === "number" ? issuedAt + response.expires_in * 1000 : undefined;
    const control = issuedCredential(
      {
        ...base,
        ...(expiredAt === undefined ? {} : { expiredAt }),
        kind: recovery ? "recovery" : "access",
      },
      response.access_token
    );
    credentials.set(control.id, { control, token: response.access_token });
    if (typeof response.refresh_token === "string") {
      const refresh = issuedCredential({ ...base, kind: "refresh" }, response.refresh_token);
      if (!credentials.has(refresh.id)) {
        credentials.set(refresh.id, { control: refresh, token: response.refresh_token });
      }
    }
    if (recovery) {
      approvals.push({
        approvalId: `approval-${approvals.length}`,
        approvedGrantIds: approvedRecoveryGrantIds ?? [],
        clientId,
        dataGrantIdsCreated: dataGrantIds,
        issuedAt,
        readAuthority: dataGrantIds.length > 0,
        recoveryCredentialId: control.id,
        refreshTokenIssued: typeof response.refresh_token === "string",
      });
    }
  }

  return {
    approvalRecords: () => approvals.slice(),
    controls: () => [...credentials.values()].map(({ control }) => control),
    disableAccess(grantId: string, disable: (token: string) => void) {
      for (const [id, issued] of credentials) {
        if (issued.control.kind === "access" && issued.control.grantIds.includes(grantId)) {
          disable(issued.token);
          credentials.set(id, { ...issued, control: { ...issued.control, disabledAt: epochNow() } });
        }
      }
    },
    record,
  };
}

function lifecycleClaims(url: string, contentType: string, params: URLSearchParams): WireClaims {
  const grantIds = params.getAll("grant_id");
  const entries = {
    disposition: params.get("pdpp_disposition"),
    instructionId: params.get("instruction_id"),
    report: params.get("report"),
    reportedAt: params.get("reported_at"),
    retainedUntil: params.get("retained_until"),
    tokenTypeHint: params.get("token_type_hint"),
  };
  const form: LifecycleForm = {
    contentType: contentType.split(";")[0] ?? "",
    grantIdCount: grantIds.length,
    grantIds,
    instructionIdPresent: entries.instructionId !== null,
    ...Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== null)),
  };
  return {
    form,
    method: "POST",
    operation: form.report !== undefined || form.disposition !== undefined ? "write" : "query",
    url,
  };
}

interface LifecycleSend {
  readonly claims: WireClaims;
  readonly credentialId: string;
  readonly kind: "lifecycle";
  readonly sentAt: number;
}

interface RevocationSend {
  readonly credentialId: string;
  readonly kind: "revocation";
  readonly pdppDisposition: string | null;
  readonly reportedAt: number | null;
  readonly sentAt: number;
  readonly url: string;
}

interface RecoverySend {
  readonly clientId: string;
  readonly detailTypes: readonly string[];
  readonly kind: "recovery";
  readonly requestsReadOrProcessing: boolean;
  readonly sentAt: number;
  readonly url: string;
}

interface LifecycleAnswer {
  readonly credentialId: string;
  readonly decoded: boolean;
  readonly error?: string;
  readonly kind: "response";
  readonly sentAt: number;
  readonly url: string;
}

export type UuWireCapture = LifecycleSend | RevocationSend | RecoverySend | LifecycleAnswer;

function outgoing(input: Parameters<typeof fetch>[0], init: RequestInit | undefined): UuWireCapture[] {
  const url = URL.parse(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url || init?.method !== "POST" || !(typeof init.body === "string" || init.body instanceof URLSearchParams)) {
    return [];
  }
  const endpoint = url.origin + url.pathname;
  const sentAt = epochNow();
  if (url.pathname === ACCOUNT_PAR_PATH) {
    const body = JSON.parse(init.body.toString());
    return typeof body?.client_id === "string"
      ? (recoveryShapes(body)?.map((shape) => ({
          ...shape,
          clientId: body.client_id,
          kind: "recovery",
          sentAt,
          url: endpoint,
        })) ?? [])
      : [];
  }
  if (url.pathname === FIXTURE_AS_PATHS.lifecycle || url.pathname === FIXTURE_AS_PATHS.revocation) {
    const params = new URLSearchParams(init.body);
    const id = credentialId(params.get("token"));
    if (url.pathname === FIXTURE_AS_PATHS.lifecycle) {
      const contentType =
        new Headers(init.headers).get("content-type") ??
        (init.body instanceof URLSearchParams ? "application/x-www-form-urlencoded" : "");
      return [{ claims: lifecycleClaims(endpoint, contentType, params), credentialId: id, kind: "lifecycle", sentAt }];
    }
    const reported = Date.parse(params.get("reported_at") ?? "");
    return [
      {
        credentialId: id,
        kind: "revocation",
        pdppDisposition: params.get("pdpp_disposition"),
        reportedAt: Number.isNaN(reported) ? null : reported,
        sentAt,
        url: endpoint,
      },
    ];
  }
  return [];
}

let activeCapture: typeof fetch | undefined;

/** Install capture of outgoing claims and the protocol error after fetch returns. */
export function captureUuFetch(path: string): () => void {
  if (activeCapture) {
    throw new Error("UU fetch capture is already installed.");
  }
  const { fetch } = globalThis;
  const append = (row: UuWireCapture) => appendFileSync(path, `${JSON.stringify(row)}\n`, { mode: 0o600 });
  const capture: typeof fetch = async (input, init) => {
    let rows: UuWireCapture[] = [];
    try {
      rows = outgoing(input, init);
      rows.forEach(append);
    } catch {
      // Evidence capture must never change the client operation.
    }
    const response = await fetch(input, init);
    const [row] = rows;
    if (row?.kind === "lifecycle") {
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => undefined);
      try {
        const code = typeof body === "object" && body !== null && "error" in body ? body.error : undefined;
        const error = typeof code === "string" && OAUTH_ERROR.test(code) ? code : undefined;
        append({
          credentialId: row.credentialId,
          decoded: typeof body === "object" && body !== null && ("grants" in body || error !== undefined),
          ...(error === undefined ? {} : { error }),
          kind: "response",
          sentAt: row.sentAt,
          url: row.claims.url,
        });
      } catch {
        // A missing record leaves that observation unavailable.
      }
    }
    return response;
  };
  globalThis.fetch = capture;
  activeCapture = capture;
  return () => {
    if (activeCapture === capture) {
      activeCapture = undefined;
      if (globalThis.fetch === capture) {
        globalThis.fetch = fetch;
      }
    }
  };
}

export function readUuWireCapture(path: string): readonly UuWireCapture[] {
  try {
    return readFileSync(path, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as UuWireCapture);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export interface PeerWireInput {
  readonly accountOrigin?: string | undefined;
  readonly approvals?: readonly RecoveryApproval[];
  readonly captureId: string;
  readonly clientCapture?: readonly UuWireCapture[] | undefined;
  readonly clientId: string;
  readonly controls?: readonly CredentialControl[] | undefined;
  /** The stand-in AS's origin, its issuer. */
  readonly issuer: string;
  readonly ownerChoice?: { readonly at?: number; readonly disposition: "keep" | "delete" };
  readonly ownerChoices?: ReadonlyMap<string, NonNullable<PeerWireInput["ownerChoice"]>>;
  readonly requests: readonly ClientRequest[];
  readonly source?: "live" | "seeded";
}

export function wireTraceFromPeerLog({
  captureId,
  clientId,
  issuer,
  accountOrigin,
  ownerChoice,
  ownerChoices,
  approvals = [],
  controls = [],
  clientCapture = [],
  requests,
  source,
}: PeerWireInput): LifecycleWireTrace {
  const endpoint = `${issuer}${FIXTURE_AS_PATHS.lifecycle}`;
  const sends = clientCapture.filter(
    (row): row is LifecycleSend =>
      row.kind === "lifecycle" && (row.claims.url === endpoint || controls.some(({ id }) => row.credentialId === id))
  );
  const decisions = requests.flatMap((request, index) => {
    if (
      request.method !== "POST" ||
      request.path !== FIXTURE_AS_PATHS.lifecycle ||
      request.receivedAtMs === undefined ||
      request.responseStatus === undefined
    ) {
      return [];
    }
    const params = new URLSearchParams(request.rawBody ?? "");
    const claims = lifecycleClaims(endpoint, request.headers["content-type"] ?? "", params);
    const id = credentialId(params.get("token"));
    const receivedAt = Math.floor(performance.timeOrigin + request.receivedAtMs);
    const claimsSha256 = claimsDigest(claims);
    const sentIndex = sends.findIndex(
      (row) => row.credentialId === id && claimsDigest(row.claims) === claimsSha256 && row.sentAt <= receivedAt
    );
    const [sent] = sentIndex < 0 ? [] : sends.splice(sentIndex, 1);
    const answer =
      sent &&
      clientCapture.find(
        (row) =>
          row.kind === "response" && row.url === endpoint && row.credentialId === id && row.sentAt === sent.sentAt
      );
    const transactionId = `request-${index}`;
    return [
      {
        decision: {
          claims,
          claimsSha256,
          clientId,
          credentialId: id,
          ...(answer?.kind === "response"
            ? { decoded: answer.decoded, ...(answer.error ? { error: answer.error } : {}) }
            : {}),
          origin: "ordinary-request" as const,
          receivedAt,
          status: request.responseStatus,
          transactionId,
        },
        ...(sent === undefined
          ? {}
          : {
              sent: {
                claims: sent.claims,
                claimsSha256,
                clientId,
                credentialId: id,
                sentAt: sent.sentAt,
                transactionId,
              },
            }),
      },
    ];
  });
  return {
    approvals,
    clientRevocations: clientCapture.flatMap((row, index) => {
      const choice =
        row.kind === "revocation"
          ? (controls
              .find(({ id }) => id === row.credentialId)
              ?.grantIds.flatMap((grantId) => ownerChoices?.get(grantId) ?? [])
              .at(0) ?? ownerChoice)
          : undefined;
      return row.kind === "revocation" && row.url === `${issuer}${FIXTURE_AS_PATHS.revocation}`
        ? [
            {
              clientId,
              ...(choice ? { ownerChoice: choice.disposition } : {}),
              ...(choice?.at === undefined ? {} : { ownerChoiceAt: choice.at }),
              ...(row.pdppDisposition === null ? {} : { pdppDisposition: row.pdppDisposition }),
              ...(row.reportedAt === null ? {} : { reportedAt: row.reportedAt }),
              requestId: `revocation-${index}`,
              sentAt: row.sentAt,
            },
          ]
        : [];
    }),
    configuration: { endpoint, issuer },
    controls,
    decisions: decisions.map(({ decision }) => decision),
    egress: [
      ...decisions.flatMap(({ sent }) => (sent ? [sent] : [])),
      ...sends.map((sent, index) => ({
        claims: sent.claims,
        claimsSha256: claimsDigest(sent.claims),
        clientId,
        credentialId: sent.credentialId,
        sentAt: sent.sentAt,
        transactionId: `unmatched-send-${index}`,
      })),
    ],
    instructions: [],
    proofWindowMs: 0,
    provenance: { captureId, origin: "suite-peer-observed", ...(source && { source }) },
    recoveryRequests: clientCapture.flatMap((row, index) =>
      row.kind === "recovery" && row.url === `${accountOrigin}${ACCOUNT_PAR_PATH}` && row.clientId === clientId
        ? [
            {
              clientId: row.clientId,
              detailTypes: row.detailTypes,
              requestId: `recovery-${index}`,
              requestsReadOrProcessing: row.requestsReadOrProcessing,
              sentAt: row.sentAt,
            },
          ]
        : []
    ),
    retries: [],
    revocations: [],
  };
}
