// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientActionResult, ClientCoreOperations } from "../harness/client-adapter.ts";
import { registerClientLocalReadback } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../harness/client-oauth.ts";
import type {
  HeldDataPassThrough,
  PassThroughErasureRecord,
  PassThroughGrant,
} from "../harness/held-data-pass-through.ts";
import type { CredentialControl } from "../harness/lifecycle-wire-trace.ts";
import type { UuAccountCase } from "./uu-api-account-authorizer.ts";
import type { createUuAppClient } from "./uu-api-app-client.ts";
import { decodeRecordPage, errorCodeOf } from "./uu-api-app-client.ts";
import { FIXTURE_CLIENT_ID } from "./uu-api-authorize.ts";
import type { UuApiEnvironment, UuApiGrantSeed, UuGrantConnection, UuIssuerContext } from "./uu-api-environment.ts";
import { FIXTURE_STREAM } from "./uu-api-environment.ts";
import type { createUuLocalObserver, UuSeededGrantScope } from "./uu-api-observer.ts";
import { issuedCredential } from "./uu-api-wire-trace.ts";

const IV_BYTES = 12;
const TAG_BYTES = 16;
const SOURCE_SLUG = "fixture";
const SOURCE_ID = "https://example.invalid/conformance-source";

const stampOf = (value: unknown): number | undefined => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? undefined : time;
};

/** What one grant's lifecycle row says UU API itself recorded about the erasure instruction it holds. */
function erasureRecordFrom(row: Record<string, unknown> | undefined): PassThroughErasureRecord {
  const times = {
    completedAt: stampOf(row?.erasure_completed_at),
    deleteBy: stampOf(row?.erasure_delete_by),
    firstReceivedAt: stampOf(row?.erasure_first_received_at),
    receiptSentAt: stampOf(row?.erasure_receipt_sent_at),
    stopUseBy: stampOf(row?.erasure_stop_use_by),
  };
  const exception = exceptionOf(row?.erasure_exception);
  return {
    ...Object.fromEntries(Object.entries(times).filter(([, time]) => time !== undefined)),
    ...(exception === undefined ? {} : { exception }),
    ...(typeof row?.erasure_instruction_id === "string" ? { instructionId: row.erasure_instruction_id } : {}),
  };
}

/** The exception UU API's own record states for an erasure instruction: scope, basis and the end of the obligation. */
function exceptionOf(value: unknown): PassThroughErasureRecord["exception"] {
  if (typeof value !== "object" || value === null) {
    return;
  }
  const word = (key: string): string | undefined => {
    const found = (value as Record<string, unknown>)[key];
    return typeof found === "string" ? found : undefined;
  };
  const [basis, retainedUntil, scope] = [word("retention_basis"), word("retained_until"), word("retention_scope")];
  return {
    ...(basis === undefined ? {} : { basis }),
    ...(retainedUntil === undefined ? {} : { retainedUntil }),
    ...(scope === undefined ? {} : { scope }),
  };
}

/** Match UU API's AES-256-GCM encoding with the IV, authentication tag and ciphertext in base64. */
export function encryptUuApiToken(plaintext: string, base64Key: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(base64Key, "base64"), iv);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function decryptUuApiToken(ciphertext: string, base64Key: string): string {
  const raw = Buffer.from(ciphertext, "base64");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(base64Key, "base64"), raw.subarray(0, IV_BYTES));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}

const NO_BLOB_SIZE =
  "UU API has no blob size route: `GET /connections/:id/blobs/:blobId` returns the bytes, and the application's only way to learn a size is to read them (docs/targets/uu-api.md).";

const PASS_THROUGH_SOURCE =
  "UU API keeps grants and tokens, never record payloads: it forwards each page from the resource server to its application in the same request (docs/targets/uu-api.md).";

/** A grant as the peer's own authorization flow issues it: the access token and grant the peer's lifecycle endpoint knows. */
export interface PeerIssuedGrant {
  readonly accessToken: string;
  readonly controls: readonly CredentialControl[];
  readonly grantId: string;
  /** What the peer issued with a continuous grant, so the client holds the credential a real continuous grant carries. */
  readonly refreshToken?: string;
}

/**
 * Walk the suite peer's authorization endpoint and token endpoint once, as a client would, and return
 * what it issued. A seeded grant that carries a token the peer never issued gets `invalid_token` from the
 * peer's lifecycle endpoint, so the product reports the grant `unknown` instead of the state the case set up.
 */
export async function issueGrantAtPeer(
  fixtureUrl: string,
  redirect = `${fixtureUrl}/callback`,
  clientId = FIXTURE_CLIENT_ID
): Promise<PeerIssuedGrant> {
  const verifier = randomBytes(32).toString("base64url");
  const approval = await fetch(
    `${fixtureUrl}${FIXTURE_AS_PATHS.authorization}?${new URLSearchParams({
      authorization_details: JSON.stringify([FIXTURE_SELECTION]),
      client_id: clientId,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      redirect_uri: redirect,
      response_type: "code",
    })}`,
    { redirect: "manual" }
  );
  const code = new URL(approval.headers.get("location") ?? redirect, fixtureUrl).searchParams.get("code");
  if (!code) {
    throw new Error(`The suite peer did not approve the fixture authorization (HTTP ${approval.status}).`);
  }
  const token = await fetch(`${fixtureUrl}${FIXTURE_AS_PATHS.token}`, {
    body: new URLSearchParams({
      client_id: clientId,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirect,
    }),
    method: "POST",
  });
  const issued = (await token.json()) as {
    access_token?: string;
    refresh_token?: string;
    authorization_details?: { type?: string; grant?: { grant_id?: string; issued_at?: string } }[];
  };
  const grant = issued.authorization_details?.find((detail) => detail?.type === FIXTURE_SELECTION.type)?.grant;
  const grantId = grant?.grant_id;
  if (!(token.ok && issued.access_token && grantId)) {
    throw new Error(`The suite peer issued no access token for the fixture authorization (HTTP ${token.status}).`);
  }
  const issuedAt = stampOf(grant?.issued_at);
  const controls =
    issuedAt === undefined
      ? []
      : [
          issuedCredential(
            { clientId, clientType: "public", grantIds: [grantId], issuedAt, kind: "access" },
            issued.access_token
          ),
          ...(typeof issued.refresh_token === "string"
            ? [
                issuedCredential(
                  { clientId, clientType: "public", grantIds: [grantId], issuedAt, kind: "refresh" },
                  issued.refresh_token
                ),
              ]
            : []),
        ];
  return {
    accessToken: issued.access_token,
    controls,
    grantId,
    ...(typeof issued.refresh_token === "string" ? { refreshToken: issued.refresh_token } : {}),
  };
}

function grantSeed(
  fixtureUrl: string,
  { accessToken, grantId, refreshToken }: PeerIssuedGrant,
  stream: string,
  clientId: string,
  retentionMaxDuration?: unknown
): UuApiGrantSeed {
  return {
    accessToken,
    artifact: {
      ...(retentionMaxDuration === undefined
        ? {}
        : { retention: { max_duration: retentionMaxDuration, on_expiry: "delete" } }),
      version: "0.1.0",
      grant_id: grantId,
      issued_at: new Date().toISOString(),
      subject: { id: "synthetic-subject" },
      client: { client_id: clientId },
      source: { kind: "connector", id: SOURCE_ID },
      source_declaration: { version: "synthetic-v1" },
      purpose_code: "https://pdpp.dev/purpose/personalization",
      access_mode: "continuous",
      streams: [{ name: stream, fields: ["id", "title", "name"], required_fields: ["id"] }],
    },
    clientId,
    coreQueryBaseUrl: `${fixtureUrl}/v1`,
    grantId,
    issuer: fixtureUrl,
    lifecycleEndpoint: `${fixtureUrl}${FIXTURE_AS_PATHS.lifecycle}`,
    ...(refreshToken === undefined ? {} : { refreshToken }),
    revocationEndpoint: `${fixtureUrl}${FIXTURE_AS_PATHS.revocation}`,
    source: SOURCE_SLUG,
    sourceId: SOURCE_ID,
    sourceKind: "connector",
    streams: [stream],
    tokenEndpoint: `${fixtureUrl}${FIXTURE_AS_PATHS.token}`,
  };
}

type LocalGrantReadback = NonNullable<Awaited<ReturnType<ReturnType<typeof createUuLocalObserver>["grant"]>>>;

function noteGrantReadback(before: LocalGrantReadback, after: LocalGrantReadback): void {
  const transition =
    before.kind === "present" && after.kind === "present"
      ? `Local status changed: ${before.status === after.status ? "no" : "yes"}; disposition changed: ${before.disposition === after.disposition ? "no" : "yes"}. `
      : "";
  const reported = after.kind === "present" && Boolean(after.times.erasure_completed_at);
  const deadline = after.kind === "present" && Boolean(after.times.erasure_deadline_at);
  registerClientLocalReadback(
    `Scoped local grant before/after the ordinary record request: ${before.kind}/${after.kind}. ` +
      transition +
      `Local erasure deadline recorded: ${deadline ? "yes" : "no"}; local completion report recorded: ${reported ? "yes" : "no"}. ` +
      "This is not peer revocation or witnessed deletion."
  );
}

/** One grant the peer issued, stored in UU API's disposable database and read through its connection. */
interface SeededGrant extends UuGrantConnection {
  readonly controls: readonly CredentialControl[];
  readonly localScope?: UuSeededGrantScope;
}

/** Grant arrangement, app-facing operations and lifecycle observations for a pass-through client. */
export function createUuPassThrough(
  environment: Pick<UuApiEnvironment, "encryptionKey" | "observer" | "seedGrant">,
  app: ReturnType<typeof createUuAppClient>,
  context: UuIssuerContext,
  {
    atIssuer,
    authorizeGrant,
    completeRecovery,
    connectionForGrant,
    entry,
    reapproveNarrower,
  }: Pick<
    UuAccountCase,
    "atIssuer" | "authorizeGrant" | "completeRecovery" | "connectionForGrant" | "entry" | "reapproveNarrower"
  >
) {
  const { issuer } = context;
  const seededConnections = new Map<string, UuGrantConnection>();
  const seedAnother = async (retentionMaxDuration?: unknown): Promise<SeededGrant> => {
    const issued = await issueGrantAtPeer(issuer, entry?.registration.redirectUri, entry?.registration.clientId);
    const seed = grantSeed(
      issuer,
      issued,
      FIXTURE_STREAM,
      entry?.registration.clientId ?? FIXTURE_CLIENT_ID,
      retentionMaxDuration
    );
    const stored = await environment.seedGrant(
      seed,
      encryptUuApiToken(issued.accessToken, environment.encryptionKey),
      issued.refreshToken === undefined ? undefined : encryptUuApiToken(issued.refreshToken, environment.encryptionKey)
    );
    const grant = { ...stored, controls: issued.controls, grantId: issued.grantId };
    seededConnections.set(grant.grantId, grant);
    return grant;
  };
  let connection: Promise<SeededGrant> | undefined;
  const seeded = () => {
    connection ??= seedAnother().catch((error: unknown) => {
      connection = undefined;
      throw error;
    });
    return connection;
  };
  const readThrough = async (
    { connectionId, localScope }: UuGrantConnection & { readonly localScope?: UuSeededGrantScope },
    stream: string,
    cursor?: string,
    key?: string
  ): Promise<ClientActionResult> => {
    const observe =
      localScope?.connectionId === connectionId && environment.observer
        ? () => environment.observer?.grant(localScope)
        : undefined;
    const before = await observe?.();
    const query = cursor === undefined ? "" : `?${new URLSearchParams({ cursor })}`;
    const { body, response } = await app.request(connectionId, `/records/${encodeURIComponent(stream)}${query}`, {
      key,
    });
    const after = before && (await observe?.());
    if (before && after) {
      noteGrantReadback(before, after);
    }
    return response.ok
      ? { ...decodeRecordPage(body), status: response.status }
      : { errorCode: errorCodeOf(body), ok: false, status: response.status };
  };
  const readPage = async (stream: string, cursor?: string) => readThrough(await seeded(), stream, cursor);
  /** An application's own route for one connection, with a JSON body as UU API's documented routes take. */
  const postJson = async (
    { connectionId }: UuGrantConnection,
    route: "disconnect" | "erasure-receipt",
    body: Record<string, unknown>
  ): Promise<ClientActionResult> => {
    const { body: answer, response } = await app.request(connectionId, `/${route}`, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    return response.ok
      ? { ok: true, status: response.status }
      : { errorCode: errorCodeOf(answer), ok: false, status: response.status };
  };
  async function grantViewOf({ connectionId, grantId }: UuGrantConnection, lifecycle = false) {
    const { body } = await app.request(connectionId, lifecycle ? "/lifecycle" : "");
    const rows = typeof body === "object" && body !== null ? (body as { grants?: unknown }).grants : undefined;
    return (Array.isArray(rows) ? rows : []).find(
      (row: unknown): row is Record<string, unknown> =>
        typeof row === "object" && row !== null && (row as { grant_id?: unknown }).grant_id === grantId
    );
  }
  /** Ask the AS through UU before returning its public record of the instruction. */
  const erasureRecordOf = async (grant: UuGrantConnection): Promise<PassThroughErasureRecord> => {
    const found = await grantViewOf(grant, true);
    return erasureRecordFrom(found);
  };
  /** Where UU API's own lifecycle route says the grant stands, after it asked the authorization server. */
  const standingOf = async (grant: UuGrantConnection): Promise<"active" | "ended" | undefined> => {
    const found = await grantViewOf(grant, true);
    if (found?.status === "active") {
      return "active";
    }
    return found?.status === "revoked" || found?.status === "expired" ? "ended" : undefined;
  };
  const postRecovery = async ({ connectionId, grantId }: UuGrantConnection) => {
    const { body, response } = await app.request(connectionId, "/lifecycle-recovery", {
      body: JSON.stringify({ grant_id: grantId }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    return { errorCode: errorCodeOf(body), ok: response.ok, status: response.status };
  };

  const recoverGrant = (grant: UuGrantConnection, recoveryIssuer: string) =>
    completeRecovery(recoveryIssuer, () => postRecovery(grant));

  const asPassThroughGrant = (grant: UuGrantConnection): PassThroughGrant => ({
    disconnect: (disposition) => postJson(grant, "disconnect", { disposition }),
    erasureRecord: () => erasureRecordOf(grant),
    grantId: grant.grantId,
    localErasureRecord: async () => {
      const local = await grantViewOf(grant);
      return local && erasureRecordFrom(local);
    },
    readPage: (stream, cursor) => readThrough(grant, stream, cursor),
    standing: () => standingOf(grant),
    reportErasure: (report) =>
      postJson(grant, "erasure-receipt", {
        recovery_token: report.recoveryToken,
        report: report.report,
        reported_at: report.reportedAt,
        retained_until: report.retainedUntil,
        retention_basis: report.retentionBasis,
        retention_scope: report.retentionScope,
      }),
  });
  /** One Core operation through UU API's own route for the seeded connection. */
  const routeOperation = async (path: string): Promise<ClientActionResult> => {
    const { connectionId } = await seeded();
    const { body, response } = await app.request(connectionId, `/${path}`);
    return response.ok
      ? { ok: true, status: response.status }
      : { errorCode: errorCodeOf(body), ok: false, status: response.status };
  };
  const coreOperations: ClientCoreOperations = {
    listStreams: () => routeOperation("streams"),
    readBlob: (blobId, instanceId) =>
      routeOperation(`blobs/${encodeURIComponent(blobId)}?${new URLSearchParams({ instance_id: instanceId })}`),
    readRecord: (stream, id, instanceId) =>
      routeOperation(
        `records/${encodeURIComponent(stream)}/${encodeURIComponent(id)}?${new URLSearchParams({ instance_id: instanceId })}`
      ),
    readStreamMetadata: (stream) => routeOperation(`streams/${encodeURIComponent(stream)}`),
    unoffered: { readBlobSize: NO_BLOB_SIZE },
  };
  const heldDataPassThrough = {
    adapterId: "vana-uu-api",
    ...(entry
      ? {
          approveGrant: async () => {
            const approved = await authorizeGrant(context, entry.selection);
            if (!approved) {
              throw new PreconditionFailed("A live owner approval before an in-flight read.");
            }
            return asPassThroughGrant(approved);
          },
        }
      : {}),
    grant: async () => asPassThroughGrant(await seeded()),
    openGrant: async (options?: { readonly retentionMaxDuration?: unknown }) =>
      asPassThroughGrant(await seedAnother(options?.retentionMaxDuration)),
    ...(reapproveNarrower ? { reapproveNarrower: () => reapproveNarrower(readThrough) } : {}),
    source: PASS_THROUGH_SOURCE,
    stream: FIXTURE_STREAM,
  } satisfies HeldDataPassThrough;
  async function requestLifecycleRecovery(grantId: string): Promise<ClientActionResult> {
    const live = connectionForGrant(grantId);
    const grant = live ?? seededConnections.get(grantId);
    if (!grant) {
      throw new PreconditionFailed("The UU connection returned for the grant being recovered.");
    }
    return await atIssuer(live?.issuer ?? issuer, () => postRecovery(grant));
  }

  return {
    coreOperations,
    disconnectAtApi: async (disposition?: "keep" | "delete") =>
      postJson(await seeded(), "disconnect", disposition === undefined ? {} : { disposition }),
    erasureRecordOf,
    heldDataPassThrough,
    postJson,
    postRecovery,
    queryLifecycle: async ({ connectionId }: UuGrantConnection) => {
      const { response } = await app.request(connectionId, "/lifecycle");
      return { ok: response.ok, status: response.status };
    },
    openCaller: async (appKey: string) => {
      const grant = await seeded();
      return { readPage: (stream: string) => readThrough(grant, stream, undefined, appKey) };
    },
    readPage,
    readPageInContext: (stream: string, query: URLSearchParams) =>
      routeOperation(`records/${encodeURIComponent(stream)}?${query}`),
    readThrough,
    recoverGrant,
    requestLifecycleRecovery,
    seedAnother,
  };
}

export type UuPassThrough = ReturnType<typeof createUuPassThrough>;
