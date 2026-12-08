// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// UU API (vana-com/uu-api) assessed in the PDPP client role, against the suite's own controlled peer.
//
// UU API is a stateless pass-through: it keeps grants and tokens, never records. The adapter drives the
// running service through its app-facing HTTP route and points a seeded grant at the suite's AS/RS peer
// (docs/targets/uu-api.md). A control UU API cannot supply is a named missing input, never a guess.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { setTimeout as waitForBoundary } from "node:timers/promises";
import type { TargetAdapter } from "../harness/adapter.ts";
import { PreconditionFailed } from "../harness/adapter.ts";
import type {
  ClientActionResult,
  ClientCoreOperations,
  ClientSelection,
  CoreClientFixture,
  PeerOutcomeMapping,
  SyncRecord,
} from "../harness/client-adapter.ts";
import { registerClientLocalReadback, startClientFixture } from "../harness/client-adapter.ts";
import type { IssuerBoundClient, LiveIssuerFixture } from "../harness/client-issuer.ts";
import { useLiveIssuer } from "../harness/client-issuer.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../harness/client-oauth.ts";
import type { ClientRecordOutput, IsolatedRecordReader } from "../harness/client-record-reader.ts";
import type { ClientFixtureSource } from "../harness/client-selection.ts";
import { DEFAULT_SOURCES } from "../harness/client-selection.ts";
import type { HeldDataClient, HeldDataFamily } from "../harness/families/held-data.ts";
import type {
  HeldDataPassThrough,
  PassThroughErasureRecord,
  PassThroughGrant,
} from "../harness/held-data-pass-through.ts";
import type { CredentialControl, LifecycleWireTrace } from "../harness/lifecycle-wire-trace.ts";
import type { AccountPeer } from "./uu-account-peer.ts";
import type { AccountAuthorizer, AccountAuthorizerInput, AuthorizedResult } from "./uu-api-authorize.ts";
import { createAccountAuthorizer, FIXTURE_CLIENT_ID } from "./uu-api-authorize.ts";
import { uuApiDeclarations } from "./uu-api-declarations.ts";
import type { createUuLocalObserver, UuSeededGrantScope } from "./uu-api-observer.ts";
import { parseTestCatalog } from "./uu-api-test-catalog.ts";
import type { UuWireCapture } from "./uu-api-wire-trace.ts";
import { createCredentialCapture, issuedCredential, wireTraceFromPeerLog } from "./uu-api-wire-trace.ts";

const IV_BYTES = 12;
const TAG_BYTES = 16;
const SOURCE_SLUG = "fixture";
const SOURCE_ID = "https://example.invalid/conformance-source";

const stampOf = (value: unknown): number | undefined => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? undefined : time;
};

/**
 * The sources the stand-in owner can approve: the suite's own sources, with the catalog's declaration of the same source
 * folded in. The suite's fixture source and UU API's test catalog name one source id, and the owner finds a source by id,
 * so a second entry with that id would never be reached and a request for a catalog stream the suite's source lacks
 * would be refused. The suite's own definition of a stream wins; the catalog adds the streams the suite does not define.
 */
export function fixtureSources(declaration: ClientFixtureSource): readonly ClientFixtureSource[] {
  const own = DEFAULT_SOURCES.find(({ id }) => id === declaration.id);
  if (!own) {
    return [...DEFAULT_SOURCES, declaration];
  }
  const named = new Set(own.streams.map(({ name }) => name));
  const merged = { ...own, streams: [...own.streams, ...declaration.streams.filter(({ name }) => !named.has(name))] };
  return [...DEFAULT_SOURCES.filter(({ id }) => id !== declaration.id), merged];
}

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

/** What the adapter asks the environment to store as one approved grant (a `pdpp_grants` row and its connection). */
export interface UuApiGrantSeed {
  readonly accessToken: string;
  readonly artifact: Readonly<Record<string, unknown>>;
  readonly clientId: string;
  readonly coreQueryBaseUrl: string;
  readonly grantId: string;
  readonly issuer: string;
  readonly lifecycleEndpoint: string;
  /** The refresh token the peer issued with a continuous grant; absent when the peer issued none. */
  readonly refreshToken?: string;
  readonly revocationEndpoint: string;
  readonly source: string;
  readonly sourceId: string;
  readonly sourceKind: string;
  readonly streams: readonly string[];
  readonly tokenEndpoint: string;
}

/** A running UU API and how to reach its disposable database. */
export interface UuApiEnvironment {
  /**
   * The suite's Vana Account-shaped peer, listening on the origin this UU API was started with
   * (`VANA_<NETWORK>_ACCOUNT_ORIGIN`, set for this run only). Absent means `authorize` has no Account to complete against.
   */
  readonly accountPeer?: AccountPeer;
  /** The app key (`uu_test_sk_...`) of the seeded app. */
  readonly appKey: string;
  /** Origin of the running UU API, for example http://localhost:3101. */
  readonly baseUrl: string;
  /** The pinned UU API commit under test. */
  readonly commit: string;
  /** Private run diagnostics: shapes only, never a credential or a body. */
  readonly diagnose?: AccountAuthorizerInput["diagnose"];
  /** Base64 `APP_KEY_ENCRYPTION_KEY` of the running service, for the stored token ciphertext. */
  readonly encryptionKey: string;
  readonly loadRegistration?: AccountAuthorizerInput["loadRegistration"];
  /**
   * Let the access token UU API holds for a connection reach the end of its life, as waiting out its `expires_in`
   * would. Absent when the suite cannot reach the service's database.
   */
  readonly makeTokenDue?: (connectionId: string) => Promise<void>;
  readonly observer?: ReturnType<typeof createUuLocalObserver>;
  /** Another application of the same product, with its own account and key, that holds no grant. */
  readonly otherApp?: () => Promise<{
    readonly appKey: string;
    readonly loadRegistration?: AccountAuthorizerInput["loadRegistration"];
  }>;
  /** Store the grant and return the connection that reads it. Seeding is a test hook, not a UU API route. */
  readonly seedGrant: (
    seed: UuApiGrantSeed,
    ciphertext: string,
    refreshCiphertext?: string
  ) => Promise<{ readonly connectionId: string; readonly localScope?: UuSeededGrantScope }>;
  /** The catalog choice every application of one run shares; the first one to need it makes it. */
  readonly sharedCatalog?: AccountAuthorizerInput["shared"];
  /**
   * The value of `UU_PDPP_TEST_CATALOG_SOURCE`, the fixture source UU API's test catalog names. Set, and equal to the
   * suite's fixture source, the isolated-reader cases can be arranged through `authorize`; unset, they name the missing input.
   */
  readonly testCatalogSource?: string;
  /** Sanitized lifecycle fetches recorded independently by the launched UU process. */
  readonly wireCapture?: () => readonly UuWireCapture[];
}

const missing = (input: string) => new PreconditionFailed(input);

/**
 * What UU API's record routes answer when the peer answered `peerStatus` (src/server/connect/read-failure.ts,
 * `pdppReadError`): a 4xx that is not a token or grant-ending signal keeps its status. A 401 is settled through the grant
 * lifecycle first, and a 5xx or an ended grant is mapped by what UU API then learns, so no status is claimed for them.
 */
const KEPT_PEER_STATUSES: ReadonlySet<number> = new Set([400, 403, 404, 410, 429]);
const UU_PEER_OUTCOME: PeerOutcomeMapping = {
  status: (peerStatus) => (KEPT_PEER_STATUSES.has(peerStatus) ? peerStatus : undefined),
};

const NO_BLOB_SIZE =
  "UU API has no blob size route: `GET /connections/:id/blobs/:blobId` returns the bytes, and the application's only way to learn a size is to read them (docs/targets/uu-api.md).";

const NO_SYNC =
  "A Stream Sync client: UU API has no sync session (it forwards cursor and changes_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.";
const NO_COPY =
  "A read-back of what UU API holds per stream: UU API stores no record payload, so no copy exists to read.";
const NO_READER =
  "An isolated reader for UU API: a grant for the suite's fixture source reaches UU API only through its Account flow, and UU API accepts a source only when its catalog names it. Set UU_PDPP_TEST_CATALOG_SOURCE (docs/targets/uu-api.md) for UU API and for the suite, with PDPP_ALLOW_LOCAL=true for UU API, to name the suite's fixture source.";
const NO_AUTHORIZE =
  "A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.";

const ACCOUNT_LIMIT =
  "Authorization runs through the suite's Vana Account-shaped peer: UU API pushes its request to the peer, the peer relays the owner's decision from the suite's AS stand-in and signs the handoff UU API verifies, and UU API then discovers and redeems at the stand-in. The authorization request the cases read is the stand-in's copy of what UU API pushed, unchanged. UU API can name only a catalog source, so the cases are handed one catalog source and stream chosen at run time (the stand-in declares it), and explicitly requested fields and supported session terms are passed through to UU API.";

const PASS_THROUGH_SOURCE =
  "UU API keeps grants and tokens, never record payloads: it forwards each page from the resource server to its application in the same request (docs/targets/uu-api.md).";

const HELD_DATA_LIMIT =
  "UU API is driven through its app-facing record route against a grant seeded into its disposable database. Status and error code are UU API's own, not the peer's. UU API keeps no record copy, runs no sync session and exposes no clock, so rows that need those controls are Not verified.";

function errorCodeOf(body: unknown): unknown {
  if (body && typeof body === "object" && "error" in body) {
    const { error } = body as { error: unknown };
    return error && typeof error === "object" ? (error as { code?: unknown }).code : error;
  }
  return undefined;
}

function hasErrorEnvelope(body: unknown): boolean {
  return typeof body === "object" && body !== null && "error" in body && body.error !== null;
}

const ABSENCE_MEMBERS: readonly (readonly [string, boolean])[] = [
  ["record_absent", true],
  ["absent_from_source", true],
  ["source_absent", true],
  ["exists", false],
];
const COMPLETENESS_MEMBERS = ["collection_complete", "source_complete", "complete", "exhaustive"];

/**
 * What UU API's own answer tells its caller about the source, read from the members that would state it: that the
 * record is absent from the source, or that the collection is complete. A page or a miss UU API relays as it came
 * (`records`, `has_more`, an error code scoped to the grant) states neither; only an explicit member does.
 */
export function sourceClaimsOf(body: unknown): { recordAbsent: boolean; collectionComplete: boolean } {
  const objects = [body, (body as { error?: unknown } | null)?.error, (body as { meta?: unknown } | null)?.meta].filter(
    (value): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
  );
  const states = (member: string, value: boolean) => objects.some((object) => object[member] === value);
  return {
    collectionComplete: COMPLETENESS_MEMBERS.some((member) => states(member, true)),
    recordAbsent: ABSENCE_MEMBERS.some(([member, value]) => states(member, value)),
  };
}

function decodeRecordPage(body: unknown): ClientActionResult {
  const records = typeof body === "object" && body !== null ? (body as { records?: unknown }).records : undefined;
  const decoded =
    Array.isArray(records) &&
    records.every(
      (record) => typeof record === "object" && record !== null && typeof (record as { id?: unknown }).id === "string"
    );
  const recordIds = decoded ? (records as { id: string }[]).map(({ id }) => id) : undefined;
  const errorCode = errorCodeOf(body);
  return {
    ok: decoded && !hasErrorEnvelope(body),
    status: 200,
    ...(errorCode === undefined ? {} : { errorCode }),
    ...(recordIds === undefined ? {} : { recordIds }),
  };
}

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

const FIXTURE_STREAM = "fixture_stream";

export function createUuApiAdapter(
  environment: UuApiEnvironment
): TargetAdapter & { readonly accountAuthorizer?: AccountAuthorizer } {
  const { accountPeer } = environment;
  const testSources = parseTestCatalog(environment.testCatalogSource);
  const [testSource, secondSource] = testSources;
  // One authorizer per run: the catalog source it names and the session budget outlive any one client.
  const account = accountPeer
    ? createAccountAuthorizer({
        appKey: environment.appKey,
        baseUrl: environment.baseUrl,
        ...(environment.diagnose ? { diagnose: environment.diagnose } : {}),
        peer: accountPeer,
        ...(environment.loadRegistration ? { loadRegistration: environment.loadRegistration } : {}),
        ...(environment.sharedCatalog ? { shared: environment.sharedCatalog } : {}),
        testSources,
      })
    : undefined;
  const heldData: HeldDataFamily = {
    kind: "heldData",
    limits: account ? [HELD_DATA_LIMIT, ACCOUNT_LIMIT] : [HELD_DATA_LIMIT],
    controls: {},
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: this is the composition of one app and its case controls.
    async openClient(caseOptions): Promise<HeldDataClient> {
      // With an Account peer the stand-in registers the OAuth client UU API pushed (its client id and callback, as it
      // sent them), because UU API redeems the code with them, and declares the one catalog source UU API will be asked
      // for, because UU API refuses a grant for any other.
      // A catalog UU API refuses is not fatal here: only `authorize` needs it, and it names the missing input.
      const entry = await account?.catalog().catch(() => undefined);
      const sources = entry && [
        ...fixtureSources(entry.declaration),
        ...testSources.slice(1).map(
          (source): ClientFixtureSource => ({
            id: source.sourceUri,
            kind: "connector",
            streams: source.streams.map(({ name, fields }) => ({
              fields,
              instanceIds: ["instance-a"],
              name,
              requiredFields: ["id"],
            })),
            version: "1",
          })
        ),
      ];
      const realFixture = await startClientFixture(
        undefined,
        entry ? entry.registration : { clientId: FIXTURE_CLIENT_ID },
        undefined,
        undefined,
        { ...(sources && { sources }), ...(caseOptions?.peerClock && { clock: caseOptions.peerClock }) }
      );
      const bind = (fixtureUrl: string) =>
        accountPeer?.attach({
          ...(environment.loadRegistration && entry ? { clientId: entry.registration.clientId } : {}),
          fixtureUrl,
        });
      const fixture = account
        ? {
            ...realFixture,
            close: async () => {
              accountPeer?.detach(environment.loadRegistration ? entry?.registration.clientId : undefined);
              await realFixture.close();
            },
          }
        : realFixture;
      if (entry) {
        bind(fixture.url);
      }
      /** One grant the peer issued, stored in UU API's disposable database and read through its own connection. */
      interface SeededGrant {
        readonly connectionId: string;
        readonly controls?: readonly CredentialControl[];
        readonly grantId: string;
        readonly localScope?: UuSeededGrantScope;
      }
      const seedAnother = async (retentionMaxDuration?: unknown): Promise<SeededGrant> => {
        const issued = await issueGrantAtPeer(
          fixture.url,
          entry?.registration.redirectUri,
          entry?.registration.clientId
        );
        const seed = grantSeed(
          fixture.url,
          issued,
          FIXTURE_STREAM,
          entry?.registration.clientId ?? FIXTURE_CLIENT_ID,
          retentionMaxDuration
        );
        const stored = await environment.seedGrant(
          seed,
          encryptUuApiToken(issued.accessToken, environment.encryptionKey),
          issued.refreshToken === undefined
            ? undefined
            : encryptUuApiToken(issued.refreshToken, environment.encryptionKey)
        );
        return { ...stored, controls: issued.controls, grantId: issued.grantId };
      };
      let connection: Promise<SeededGrant> | undefined;
      const seeded = () => {
        connection ??= seedAnother();
        return connection;
      };
      /** Everything UU API's application routes have returned to this client's application, as text. */
      const appOutput: string[] = [];
      /** One call to an application route as an application: its text is kept, and its JSON body decoded when it has one. */
      const callApp = async (
        url: URL,
        init: RequestInit & { readonly key?: string | undefined } = {}
      ): Promise<{ readonly body: unknown; readonly response: Response }> => {
        const { key = environment.appKey, ...rest } = init;
        const response = await fetch(url, {
          ...rest,
          headers: { ...(rest.headers as Record<string, string> | undefined), Authorization: `Bearer ${key}` },
        });
        const text = await response.text();
        appOutput.push(text);
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          body = undefined;
        }
        return { body, response };
      };
      const readThrough = async (
        { connectionId, localScope }: SeededGrant,
        stream: string,
        cursor?: string,
        key?: string
      ): Promise<ClientActionResult> => {
        const observe =
          localScope?.connectionId === connectionId && environment.observer
            ? () => environment.observer?.grant(localScope)
            : undefined;
        const before = await observe?.();
        const url = new URL(
          `/app/api/v1/connections/${encodeURIComponent(connectionId)}/records/${encodeURIComponent(stream)}`,
          environment.baseUrl
        );
        if (cursor !== undefined) {
          url.searchParams.set("cursor", cursor);
        }
        const { body, response } = await callApp(url, { key });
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
        { connectionId }: SeededGrant,
        route: "disconnect" | "erasure-receipt",
        body: Record<string, unknown>
      ): Promise<ClientActionResult> => {
        const { body: answer, response } = await callApp(
          new URL(`/app/api/v1/connections/${encodeURIComponent(connectionId)}/${route}`, environment.baseUrl),
          { body: JSON.stringify(body), headers: { "Content-Type": "application/json" }, method: "POST" }
        );
        return response.ok
          ? { ok: true, status: response.status }
          : { errorCode: errorCodeOf(answer), ok: false, status: response.status };
      };
      async function grantViewOf({ connectionId, grantId }: SeededGrant, lifecycle = false) {
        const path = `/app/api/v1/connections/${encodeURIComponent(connectionId)}`;
        const { body } = await callApp(new URL(lifecycle ? `${path}/lifecycle` : path, environment.baseUrl));
        const rows = typeof body === "object" && body !== null ? (body as { grants?: unknown }).grants : undefined;
        return (Array.isArray(rows) ? rows : []).find(
          (row: unknown): row is Record<string, unknown> =>
            typeof row === "object" && row !== null && (row as { grant_id?: unknown }).grant_id === grantId
        );
      }
      /** Ask the AS through UU before returning its public record of the instruction. */
      const erasureRecordOf = async (grant: SeededGrant): Promise<PassThroughErasureRecord> => {
        const found = await grantViewOf(grant, true);
        return erasureRecordFrom(found);
      };
      /** Where UU API's own lifecycle route says the grant stands, after it asked the authorization server. */
      const standingOf = async (grant: SeededGrant): Promise<"active" | "ended" | undefined> => {
        const found = await grantViewOf(grant, true);
        if (found?.status === "active") {
          return "active";
        }
        return found?.status === "revoked" || found?.status === "expired" ? "ended" : undefined;
      };
      const postRecovery = async ({ connectionId, grantId }: SeededGrant) => {
        const { body, response } = await callApp(
          new URL(
            `/app/api/v1/connections/${encodeURIComponent(connectionId)}/lifecycle-recovery`,
            environment.baseUrl
          ),
          {
            body: JSON.stringify({ grant_id: grantId }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
          }
        );
        return { errorCode: errorCodeOf(body), ok: response.ok, status: response.status };
      };

      async function recoverGrant(grant: SeededGrant, fixtureUrl: string): Promise<AuthorizedResult> {
        if (!(account && accountPeer)) {
          throw missing(NO_AUTHORIZE);
        }
        const first = accountPeer.recoveries().length;
        bind(fixtureUrl);
        try {
          const posted = await postRecovery(grant);
          const pushed = accountPeer.recoveries().at(first);
          if (!(posted.ok && pushed)) {
            return { ...posted, ok: false };
          }
          return await account.completeRecovery(pushed.requestUri);
        } finally {
          bind(fixture.url);
        }
      }

      const asPassThroughGrant = (grant: SeededGrant): PassThroughGrant => ({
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
        const { body, response } = await callApp(
          new URL(`/app/api/v1/connections/${encodeURIComponent(connectionId)}/${path}`, environment.baseUrl)
        );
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
      /** Open a real UU connection, then associate it with the grant the AS independently issued. */
      const authorizeGrant = async (
        selection: ClientSelection,
        issuer: CoreClientFixture = realFixture
      ): Promise<SeededGrant | undefined> => {
        if (!account) {
          throw missing(NO_AUTHORIZE);
        }
        const first = issuer.issuedAuthorizations().length;
        const result = await account.authorize(selection);
        const issued = issuer.issuedAuthorizations().slice(first);
        if (!(result.ok && result.connectionId) || issued.length !== 1 || !issued[0]) {
          return;
        }
        return { connectionId: result.connectionId, grantId: issued[0].grant.grant_id };
      };

      const reapproveNarrower = async () => {
        if (!(entry && account && testSource)) {
          throw missing(NO_READER);
        }
        const keptStream = FIXTURE_STREAM;
        const removedStream = "other_stream";
        const beforeRecordId = "row-before-reapproval";
        const replacementRecordId = "row-after-reapproval";
        realFixture.replaceRecords([
          {
            data: { id: beforeRecordId },
            id: beforeRecordId,
            instance_id: "instance-a",
            sourceId: entry.declaration.id,
            stream: removedStream,
          },
          {
            data: { id: replacementRecordId, title: "Record on the retained stream" },
            id: replacementRecordId,
            instance_id: "instance-a",
            sourceId: entry.declaration.id,
            stream: keptStream,
          },
        ]);
        const kept = { name: keptStream, fields: ["id"] };
        const before = await authorizeGrant({
          ...entry.selection,
          streams: [
            { ...kept, fields: ["id", "title"] },
            { name: removedStream, fields: ["id"] },
          ],
        });
        const beforeRead = before && (await readThrough(before, removedStream));
        const first = realFixture.issuedAuthorizations().length;
        const replacement = await authorizeGrant({ ...entry.selection, streams: [kept] });
        const replacementGrant = realFixture.issuedAuthorizations().at(first)?.grant;
        return {
          beforeGrantId: before?.grantId,
          beforeRead,
          beforeRecordId,
          keptStream,
          removedStream,
          removedAfter: before && (await readThrough(before, removedStream)),
          replacementFields: replacementGrant?.streams.find(({ name }) => name === keptStream)?.fields,
          replacementGrantId: replacement?.grantId,
          replacementRead: replacement && (await readThrough(replacement, keptStream)),
          replacementRecordId,
        };
      };
      const heldDataPassThrough = {
        adapterId: "vana-uu-api",
        ...(entry && account
          ? {
              approveGrant: async () => {
                const approved = await authorizeGrant(entry.selection);
                if (!approved) {
                  throw missing("A live owner approval before an in-flight read.");
                }
                return asPassThroughGrant(approved);
              },
            }
          : {}),
        grant: async () => asPassThroughGrant(await seeded()),
        openGrant: async (options?: { readonly retentionMaxDuration?: unknown }) =>
          asPassThroughGrant(await seedAnother(options?.retentionMaxDuration)),
        ...(entry && testSource ? { reapproveNarrower } : {}),
        source: PASS_THROUGH_SOURCE,
        stream: FIXTURE_STREAM,
      } satisfies HeldDataPassThrough;
      /** One read through the connection an isolated reader's authorization opened, or the refusal that authorization met. */
      const readIsolated = async (authorized: AuthorizedResult, stream: string): Promise<ClientRecordOutput> => {
        if (!(authorized.ok && authorized.connectionId)) {
          return {
            ...(authorized.errorCode === undefined ? {} : { errorCode: authorized.errorCode }),
            ok: false,
            status: authorized.status,
          };
        }
        const { body, response } = await callApp(
          new URL(
            `/app/api/v1/connections/${encodeURIComponent(authorized.connectionId)}/records/${encodeURIComponent(stream)}`,
            environment.baseUrl
          )
        );
        const rows = typeof body === "object" && body !== null ? (body as { records?: unknown }).records : undefined;
        const sourceClaims = sourceClaimsOf(body);
        return response.ok
          ? {
              ...decodeRecordPage(body),
              ...(Array.isArray(rows) ? { records: rows } : {}),
              sourceClaims,
              status: response.status,
            }
          : { errorCode: errorCodeOf(body), ok: false, sourceClaims, status: response.status };
      };
      /** One record through UU API's record route, with the instance the grant names. */
      const readIsolatedRecord = async (
        authorized: AuthorizedResult,
        stream: string,
        id: string,
        instanceId: string
      ): Promise<ClientRecordOutput> => {
        if (!(authorized.ok && authorized.connectionId)) {
          return {
            ...(authorized.errorCode === undefined ? {} : { errorCode: authorized.errorCode }),
            ok: false,
            status: authorized.status,
          };
        }
        const { body, response } = await callApp(
          new URL(
            `/app/api/v1/connections/${encodeURIComponent(authorized.connectionId)}/records/${encodeURIComponent(stream)}/${encodeURIComponent(id)}?${new URLSearchParams({ instance_id: instanceId })}`,
            environment.baseUrl
          )
        );
        const record = typeof body === "object" && body !== null ? (body as { record?: unknown }).record : undefined;
        const sourceClaims = sourceClaimsOf(body);
        return response.ok && typeof record === "object" && record !== null && !hasErrorEnvelope(body)
          ? { ok: true, records: [record as SyncRecord], sourceClaims, status: response.status }
          : { errorCode: errorCodeOf(body), ok: false, sourceClaims, status: response.status };
      };
      /**
       * An isolated application that takes its grant through UU API's own flow: the fixture the case started stands in
       * as the owner's authorization server, UU API redeems the code at the fixture's token endpoint, and every read is
       * UU API's own route for the connection that authorization opened. A refusal at ingestion is what the first
       * read answers. Needs the test catalog, because the case's grant names the suite's fixture source.
       */
      const isolatedReader = async (fixtureUrl: string, selection?: ClientSelection): Promise<IsolatedRecordReader> => {
        if (!(account && accountPeer && entry && testSource)) {
          throw missing(NO_READER);
        }
        bind(fixtureUrl);
        let authorized: AuthorizedResult;
        try {
          authorized = await account.authorize(selection ?? entry.selection);
        } finally {
          bind(fixture.url);
        }
        const grantDetails = async () => {
          if (!(authorized.ok && authorized.connectionId)) {
            return;
          }
          const { body } = await callApp(
            new URL(`/app/api/v1/connections/${encodeURIComponent(authorized.connectionId)}`, environment.baseUrl)
          );
          const grants = typeof body === "object" && body !== null ? (body as { grants?: unknown }).grants : undefined;
          return Array.isArray(grants)
            ? grants.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null)
            : [];
        };
        return {
          // Authorization already restored the binding. A reader can close while another reader is opening.
          close: () => Promise.resolve(),
          noEvidenceProfile: true,
          observedSourceKind: async () => {
            const [grant] = (await grantDetails()) ?? [];
            return typeof grant?.source_kind === "string" ? grant.source_kind : undefined;
          },
          /**
           * The fields UU API itself will hold back a record for, read from its own connection detail: what it stored
           * from the grant it was issued, before it asked the resource server for anything.
           */
          observedRequiredFields: async (stream) => {
            const streams = ((await grantDetails()) ?? []).flatMap(({ streams: grantStreams }) =>
              Array.isArray(grantStreams) ? (grantStreams as { name?: unknown; required_fields?: unknown }[]) : []
            );
            const found = streams.find((row) => row.name === stream);
            return Array.isArray(found?.required_fields) &&
              found.required_fields.every((field): field is string => typeof field === "string")
              ? found.required_fields
              : undefined;
          },
          readPage: (stream) => readIsolated(authorized, stream),
          readRecord: (stream, id, instanceId) => readIsolatedRecord(authorized, stream, id, instanceId),
          /**
           * UU API refreshes a credential inside the read that finds it spent: the token reaches the end of its
           * life, then the application reads, and the read is the ordinary use that refreshes it.
           */
          ...(environment.makeTokenDue && authorized.connectionId
            ? {
                refresh: async () => {
                  await environment.makeTokenDue?.(authorized.connectionId as string);
                  return await readIsolated(authorized, FIXTURE_STREAM);
                },
              }
            : {}),
        };
      };
      const readers =
        account && testSource
          ? {
              openDiscoveredReader: ({ resourceUrl }: { resourceUrl: string }) => isolatedReader(resourceUrl),
              openRecordReader: ({ fixtureUrl, selection }: { fixtureUrl: string; selection?: ClientSelection }) =>
                isolatedReader(fixtureUrl, selection),
            }
          : {};
      /** Only the model and non-Account configurations need an already-issued grant for this capture. */
      const seededWireTrace = async () => {
        const grant = await seedAnother();
        const before = fixture.requestLog().length;
        const sentBefore = environment.wireCapture?.().length ?? 0;
        await grantViewOf(grant, true);
        const chosenAt = Date.now() - 5000;
        await postJson(grant, "disconnect", { disposition: "delete", reported_at: new Date(chosenAt).toISOString() });
        await postRecovery(grant);
        return wireTraceFromPeerLog({
          accountOrigin: accountPeer?.origin,
          captureId: `uu-api-peer-log-${grant.grantId}`,
          clientCapture: environment.wireCapture?.().slice(sentBefore),
          clientId: entry?.registration.clientId ?? FIXTURE_CLIENT_ID,
          controls: grant.controls,
          issuer: fixture.url,
          ownerChoice: { at: chosenAt, disposition: "delete" },
          requests: fixture.requestLog().slice(before),
          source: "seeded",
        });
      };

      /** Drive a lost credential from a live approval through the owner's recovery and the app's resend. */
      const lifecycleWireTrace = async () => {
        if (!(accountPeer && entry && sources)) {
          return await seededWireTrace();
        }
        const events = createCredentialCapture(entry.registration.clientId);
        const issuer = await startClientFixture(undefined, entry.registration, undefined, undefined, {
          accessTokenSeconds: 2,
          onTokenIssued: events.record,
          sources,
        });
        const sentBefore = environment.wireCapture?.().length ?? 0;
        const choices = new Map<string, { at: number; disposition: "keep" | "delete" }>();
        bind(issuer.url);
        try {
          const kept = await authorizeGrant(entry.selection, issuer);
          if (!kept) {
            throw missing("An ordinary live UU approval before the keep disposition.");
          }
          await grantViewOf(kept, true);
          choices.set(kept.grantId, { at: Date.now(), disposition: "keep" });
          await postJson(kept, "disconnect", { disposition: "keep" });

          const removed = await authorizeGrant({ ...entry.selection, access_mode: "single_use" }, issuer);
          if (!removed) {
            throw missing("An ordinary live UU approval before the delete disposition.");
          }
          const at = Date.now() - 5000;
          choices.set(removed.grantId, { at, disposition: "delete" });
          await postJson(removed, "disconnect", { disposition: "delete", reported_at: new Date(at).toISOString() });
          const { instructionId } = await erasureRecordOf(removed);
          const expiry = events
            .controls()
            .find(({ kind, grantIds }) => kind === "access" && grantIds.includes(removed.grantId))?.expiredAt;
          if (!(instructionId && expiry !== undefined)) {
            throw missing("An erasure instruction for the grant and an independently observed access-token deadline.");
          }
          // The trace compares peer receive times with issuance times, so let this short real boundary elapse.
          await waitForBoundary(Math.max(0, expiry - Date.now()) + 5);
          events.disableAccess(removed.grantId, issuer.disableLifecycleToken);
          const report = {
            grant_id: removed.grantId,
            instruction_id: instructionId,
            report: "completed",
            reported_at: new Date().toISOString(),
          };
          await postJson(removed, "erasure-receipt", report);
          const recovered = await recoverGrant(removed, issuer.url);
          if (recovered.ok) {
            await postJson(removed, "erasure-receipt", report);
          }

          return wireTraceFromPeerLog({
            accountOrigin: accountPeer.origin,
            approvals: events.approvalRecords(),
            captureId: `uu-api-peer-log-${removed.grantId}`,
            clientCapture: environment.wireCapture?.().slice(sentBefore),
            clientId: entry.registration.clientId,
            controls: events.controls(),
            issuer: issuer.url,
            ownerChoices: choices,
            requests: issuer.requestLog(),
            source: "live",
          });
        } finally {
          bind(fixture.url);
          await issuer.close();
        }
      };

      const authorizationResultSources =
        entry && secondSource
          ? ([
              {
                instanceId: "instance-a",
                selection: { ...entry.selection, streams: [{ fields: ["id", "title"], name: FIXTURE_STREAM }] },
                sourceId: entry.declaration.id,
                stream: FIXTURE_STREAM,
              },
              {
                instanceId: "instance-a",
                selection: {
                  ...entry.selection,
                  source: { id: secondSource.sourceUri },
                  streams: [{ fields: ["id", "title"], name: FIXTURE_STREAM }],
                },
                sourceId: secondSource.sourceUri,
                stream: FIXTURE_STREAM,
              },
            ] as const)
          : undefined;
      const authorizeSeparateGrants = async () => {
        if (!(account && authorizationResultSources)) {
          throw missing("Two fixture sources in UU's test catalog.");
        }
        const [first, second] = authorizationResultSources;
        return await account.authorizeMany([
          first.selection,
          { ...second.selection, streams: [{ fields: ["id"], name: "second_stream" }] },
        ]);
      };
      const openIssuerBoundClient = (): Promise<IssuerBoundClient> => {
        const second = authorizationResultSources?.[1];
        const source = sources?.find(({ id }) => id === second?.sourceId);
        if (!(account && accountPeer && entry && second && source)) {
          throw missing("A shared fixture source in UU's test catalog for both issuers.");
        }
        const held = new Map<string, { grant: SeededGrant; issuer: LiveIssuerFixture; url: string }>();
        const grantAt = (handle: string) => {
          const selected = held.get(handle);
          if (!selected) {
            throw new Error("The app did not acquire that connection handle.");
          }
          return selected;
        };
        async function approve(url: string, selection: ClientSelection) {
          bind(url);
          try {
            return await account?.authorize(selection);
          } finally {
            bind(fixture.url);
          }
        }
        return Promise.resolve({
          async acquire(url) {
            const issuer = useLiveIssuer(url, { registration: entry.registration, source });
            if (!issuer) {
              throw missing("An unused live issuer fixture for this authorization.");
            }
            const result = await approve(url, second.selection);
            if (!(result?.ok && result.connectionId)) {
              throw missing(`UU authorization did not return a connection for the issuer (HTTP ${result?.status}).`);
            }
            const grantId = issuer.issuedGrantIds().at(-1);
            if (!grantId) {
              throw missing("A grant issued to the UU connection by the selected issuer.");
            }
            const grant = { connectionId: result.connectionId, grantId };
            held.set(grant.connectionId, { grant, issuer, url });
            return { handle: grant.connectionId };
          },
          close: () => Promise.resolve(),
          async queryLifecycle(handle) {
            const selected = grantAt(handle);
            const { response } = await callApp(
              new URL(
                `/app/api/v1/connections/${encodeURIComponent(selected.grant.connectionId)}/lifecycle`,
                environment.baseUrl
              )
            );
            return { ok: response.ok, status: response.status };
          },
          refresh(handle) {
            const selected = grantAt(handle);
            selected.issuer.expireAccess();
            return readThrough(selected.grant, second.stream);
          },
          async reportLifecycle(handle) {
            const selected = grantAt(handle);
            selected.issuer.endGrantForReport(selected.grant.grantId);
            const report = { grant_id: selected.grant.grantId, report: "received" };
            const refused = await postJson(selected.grant, "erasure-receipt", report);
            if (!refused.ok && (await recoverGrant(selected.grant, selected.url)).ok) {
              await postJson(selected.grant, "erasure-receipt", report);
            }
          },
          async reapprove(handle) {
            const selected = grantAt(handle);
            const result = await approve(selected.url, {
              ...second.selection,
              streams: [{ fields: ["id"], name: second.stream }],
            });
            if (!(result?.ok && result.connectionId)) {
              throw missing(`UU reapproval did not return a connection (HTTP ${result?.status}).`);
            }
            const grantId = selected.issuer.issuedGrantIds().at(-1);
            if (!(grantId && grantId !== selected.grant.grantId)) {
              throw missing("A new grant from the issuer after UU reapproval.");
            }
            held.set(result.connectionId, { ...selected, grant: { connectionId: result.connectionId, grantId } });
            return { handle: result.connectionId };
          },
        });
      };
      const readerFixture = (selection?: ClientSelection) => {
        if (!(entry && sources)) {
          throw missing(NO_READER);
        }
        const source = selection?.source as { id?: unknown } | undefined;
        const offered =
          source === undefined ? fixtureSources(entry.declaration) : sources.filter(({ id }) => id === source.id);
        return Promise.resolve({ options: { sources: offered }, registration: entry.registration });
      };
      const appConnections = new Map<string, string>();
      const authorize = async (selection: ClientSelection): Promise<ClientActionResult> => {
        if (!account) {
          throw missing(NO_AUTHORIZE);
        }
        const first = realFixture.issuedAuthorizations().length;
        const result = await account.authorize(selection);
        if (result.ok && result.connectionId) {
          for (const { grant } of realFixture.issuedAuthorizations().slice(first)) {
            appConnections.set(grant.grant_id, result.connectionId);
          }
        }
        return result;
      };
      async function registerSeparateApp(other: {
        readonly appKey: string;
        readonly loadRegistration?: AccountAuthorizerInput["loadRegistration"];
      }) {
        if (!(accountPeer && entry && sources && other.loadRegistration)) {
          return;
        }
        const registration = await other.loadRegistration();
        if (registration.clientId === entry.registration.clientId) {
          throw missing("A distinct client metadata identity for the second UU app.");
        }
        const isolated = await startClientFixture(undefined, registration, undefined, undefined, { sources });
        accountPeer.attach({ clientId: registration.clientId, fixtureUrl: isolated.url });
        try {
          const authorizer = createAccountAuthorizer({
            appKey: other.appKey,
            baseUrl: environment.baseUrl,
            loadRegistration: () => Promise.resolve(registration),
            peer: accountPeer,
            ...(environment.sharedCatalog ? { shared: environment.sharedCatalog } : {}),
            testSources,
          });
          const result = await authorizer.authorize(entry.selection);
          if (!(result.ok && isolated.issuedAuthorizations().length === 1)) {
            throw missing("A successful grant approval through the second UU app's own client identity.");
          }
        } finally {
          accountPeer.detach(registration.clientId);
          await isolated.close();
        }
      }
      const { otherApp } = environment;
      return {
        appFacingOutput: () => appOutput.slice(),
        authorize,
        ...(accountPeer && account
          ? {
              authorizationBroker: {
                name: "Vana Account",
                exchanges: accountPeer.authorizationExchanges,
                model: accountPeer.model,
              },
            }
          : {}),
        ...(authorizationResultSources && account
          ? { authorizationResultSources, authorizeSeparateGrants, openIssuerBoundClient }
          : {}),
        coreOperations,
        disconnectAtApi: async (disposition) =>
          postJson(await seeded(), "disconnect", disposition === undefined ? {} : { disposition }),
        readPageInContext: (stream, query) => routeOperation(`records/${encodeURIComponent(stream)}?${query}`),
        fixture,
        heldDataPassThrough,
        lifecycleWireTrace,
        ...readers,
        ...(account && testSource && entry ? { readerFixture } : {}),
        ...(otherApp
          ? {
              openUngrantedCaller: async () => {
                const other = await otherApp();
                await registerSeparateApp(other);
                const grant = await seeded();
                return { readPage: (stream: string) => readThrough(grant, stream, undefined, other.appKey) };
              },
            }
          : {}),
        ordinaryCopy: () => Promise.reject(missing(NO_COPY)),
        ...(entry ? { selection: entry.selection } : {}),
        ordinaryRead: () => Promise.reject(missing(NO_COPY)),
        readPage,
        ...(account
          ? {
              requestLifecycleRecovery: async (grantId: string) => {
                const live = appConnections.get(grantId);
                if (live) {
                  return await postRecovery({ connectionId: live, grantId });
                }
                const grant = await connection;
                if (grant?.grantId !== grantId) {
                  throw missing("The UU connection returned for the grant being recovered.");
                }
                return await postRecovery(grant);
              },
            }
          : {}),
        // UU API answers its callers with its own envelope. It keeps the peer's status for the errors it passes
        // through, and settles a 401 or a 5xx through the grant lifecycle first.
        surfacesPeerOutcome: UU_PEER_OUTCOME,
        syncAgain: () => Promise.reject(missing(NO_SYNC)),
        syncOnce: () => Promise.reject(missing(NO_SYNC)),
      };
    },
  };
  // The wire groups on this adapter judge the same trace. Reopening for every row spends the app's session limit.
  let lifecycleCapture: Promise<LifecycleWireTrace | null> | undefined;
  async function captureLifecycle(): Promise<LifecycleWireTrace | null> {
    const client = await heldData.openClient();
    try {
      return (await client.lifecycleWireTrace?.()) ?? null;
    } finally {
      await client.fixture.close();
    }
  }
  const declarations = uuApiDeclarations(environment.commit);
  return {
    ...(account ? { accountAuthorizer: account } : {}),
    baseUrl: environment.baseUrl,
    capabilities: {
      incrementalSync: false,
      ownerTokens: false,
      selfExport: false,
      separatedDeployment: false,
      // The live client path can request a single-use grant from its issuer.
      singleUseGrants: account !== undefined,
      views: false,
    },
    ...(declarations && { declarations }),
    families: { heldData },
    issueGrant: () =>
      Promise.reject(missing("Role: UU API is a client; grant issuance is an AS duty out of scope here.")),
    lifecycleWireTrace: () => {
      lifecycleCapture ??= captureLifecycle();
      return lifecycleCapture;
    },
    ownerToken: () => Promise.reject(missing("Role: UU API is a client; owner tokens are out of scope here.")),
    revokeGrant: () => Promise.reject(missing("Role: UU API is a client; revocation by the AS is out of scope here.")),
    roles: ["client"],
    setup: () => Promise.resolve({ streams: [] }),
    targetId: "vana-uu-api",
    targetVersion: environment.commit,
    teardown: async () => {
      await accountPeer?.close();
    },
  };
}
