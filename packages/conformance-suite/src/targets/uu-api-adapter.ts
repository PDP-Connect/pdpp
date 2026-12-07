// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// UU API (vana-com/uu-api) assessed in the PDPP client role, against the suite's own controlled peer.
//
// UU API is a stateless pass-through: it keeps grants and tokens, never records. The adapter drives the
// running service through its app-facing HTTP route and points a seeded grant at the suite's AS/RS peer
// (docs/targets/uu-api.md). A control UU API cannot supply is a named missing input, never a guess.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { TargetAdapter } from "../harness/adapter.ts";
import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientActionResult, ClientFixtureAuthorizationMetadata } from "../harness/client-adapter.ts";
import { registerClientLocalReadback, startClientFixture } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../harness/client-oauth.ts";
import { DEFAULT_SOURCES } from "../harness/client-selection.ts";
import type { HeldDataClient, HeldDataFamily } from "../harness/families/held-data.ts";
import type { HeldDataPassThrough, PassThroughGrant } from "../harness/held-data-pass-through.ts";
import type { AccountPeer } from "./uu-account-peer.ts";
import type { AccountAuthorizer, AccountAuthorizerInput } from "./uu-api-authorize.ts";
import { createAccountAuthorizer, FIXTURE_CLIENT_ID } from "./uu-api-authorize.ts";
import { UU_API_DECLARATIONS } from "./uu-api-declarations.ts";
import type { createUuLocalObserver, UuSeededGrantScope } from "./uu-api-observer.ts";

const IV_BYTES = 12;
const TAG_BYTES = 16;
const SOURCE_SLUG = "fixture";
const SOURCE_ID = "https://example.invalid/conformance-source";

/** Encrypt as UU API's `encrypt` does: base64 of iv, auth tag, body (AES-256-GCM). */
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
   * (`VANA_<NETWORK>_ACCOUNT_ORIGIN`, set for this run only) and pinned to the client id `fixture-client`
   * (`VANA_<NETWORK>_PDPP_CLIENT_ID`). Absent means `authorize` has no Account to complete against.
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
  readonly observer?: ReturnType<typeof createUuLocalObserver>;
  /** Store the grant and return the connection that reads it. Seeding is a test hook, not a UU API route. */
  readonly seedGrant: (
    seed: UuApiGrantSeed,
    ciphertext: string
  ) => Promise<{ readonly connectionId: string; readonly localScope?: UuSeededGrantScope }>;
  /** The catalog choice every application of one run shares; the first one to need it makes it. */
  readonly sharedCatalog?: AccountAuthorizerInput["shared"];
}

const missing = (input: string) => new PreconditionFailed(input);

const NO_SYNC =
  "A Stream Sync client: UU API has no sync session (it forwards cursor and changes_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.";
const NO_COPY =
  "A read-back of what UU API holds per stream: UU API stores no record payload, so no copy exists to read.";
const NO_AUTHORIZE =
  "A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.";

const ACCOUNT_LIMIT =
  "Authorization runs through the suite's Vana Account-shaped peer: UU API pushes its request to the peer, the peer relays the owner's decision from the suite's AS stand-in and signs the handoff UU API verifies, and UU API then discovers and redeems at the stand-in. The authorization request the cases read is the stand-in's copy of what UU API pushed, unchanged. UU API can name only a catalog source, so the cases are handed one catalog source and stream chosen at run time (the stand-in declares it), and field selection is not carried: UU API names its own catalog fields.";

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
  readonly grantId: string;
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
    authorization_details?: { type?: string; grant?: { grant_id?: string } }[];
  };
  const grantId = issued.authorization_details?.find((detail) => detail?.type === "https://pdpp.dev/data-access")?.grant
    ?.grant_id;
  if (!(token.ok && issued.access_token && grantId)) {
    throw new Error(`The suite peer issued no access token for the fixture authorization (HTTP ${token.status}).`);
  }
  return { accessToken: issued.access_token, grantId };
}

function grantSeed(
  fixtureUrl: string,
  { accessToken, grantId }: PeerIssuedGrant,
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
    revocationEndpoint: `${fixtureUrl}${FIXTURE_AS_PATHS.revocation}`,
    source: SOURCE_SLUG,
    sourceId: SOURCE_ID,
    sourceKind: "connector",
    streams: [stream],
    tokenEndpoint: `${fixtureUrl}${FIXTURE_AS_PATHS.token}`,
  };
}

const FIXTURE_STREAM = "fixture_stream";

export function createUuApiAdapter(
  environment: UuApiEnvironment
): TargetAdapter & { readonly accountAuthorizer?: AccountAuthorizer } {
  const { accountPeer } = environment;
  // One authorizer per run: the catalog source it names and the session budget outlive any one client.
  const account = accountPeer
    ? createAccountAuthorizer({
        appKey: environment.appKey,
        baseUrl: environment.baseUrl,
        ...(environment.diagnose ? { diagnose: environment.diagnose } : {}),
        peer: accountPeer,
        ...(environment.sharedCatalog ? { shared: environment.sharedCatalog } : {}),
      })
    : undefined;
  const heldData: HeldDataFamily = {
    kind: "heldData",
    limits: account ? [HELD_DATA_LIMIT, ACCOUNT_LIMIT] : [HELD_DATA_LIMIT],
    controls: {},
    async openClient(): Promise<HeldDataClient> {
      // With an Account peer the stand-in registers the OAuth client UU API pushed (its client id and callback, as it
      // sent them), because UU API redeems the code with them, and declares the one catalog source UU API will be asked
      // for, because UU API refuses a grant for any other.
      // A catalog UU API refuses is not fatal here: only `authorize` needs it, and it names the missing input.
      const entry = await account?.catalog().catch(() => undefined);
      const realFixture = await startClientFixture(
        undefined,
        entry ? entry.registration : { clientId: FIXTURE_CLIENT_ID },
        undefined,
        undefined,
        entry ? { sources: [...DEFAULT_SOURCES, entry.declaration] } : undefined
      );
      let advertised: ClientFixtureAuthorizationMetadata = {};
      const fixture = account
        ? {
            ...realFixture,
            close: async () => {
              accountPeer?.detach();
              await realFixture.close();
            },
            configureAuthorizationServer: (metadata: ClientFixtureAuthorizationMetadata) => {
              advertised = metadata;
              realFixture.configureAuthorizationServer?.(metadata);
            },
          }
        : realFixture;
      if (entry) {
        accountPeer?.attach({ fixtureUrl: fixture.url });
      }
      /** One grant the peer issued, stored in UU API's disposable database and read through its own connection. */
      interface SeededGrant {
        readonly connectionId: string;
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
          encryptUuApiToken(issued.accessToken, environment.encryptionKey)
        );
        return { ...stored, grantId: issued.grantId };
      };
      let connection: Promise<SeededGrant> | undefined;
      const seeded = () => {
        connection ??= seedAnother();
        return connection;
      };
      const readThrough = async (
        { connectionId, localScope }: SeededGrant,
        stream: string,
        cursor?: string
      ): Promise<ClientActionResult> => {
        const before =
          localScope && localScope.connectionId === connectionId
            ? await environment.observer?.grant(localScope)
            : undefined;
        const url = new URL(
          `/app/api/v1/connections/${encodeURIComponent(connectionId)}/records/${encodeURIComponent(stream)}`,
          environment.baseUrl
        );
        if (cursor !== undefined) {
          url.searchParams.set("cursor", cursor);
        }
        const response = await fetch(url, { headers: { Authorization: `Bearer ${environment.appKey}` } });
        const body: unknown = await response.json().catch(() => undefined);
        if (before && localScope) {
          const after = await environment.observer?.grant(localScope);
          if (after) {
            const present = (fact: { kind: "present" | "absent" }) => fact.kind;
            const reported = after.kind === "present" && after.times.erasure_completed_at != null;
            const deadline = after.kind === "present" && after.times.erasure_deadline_at != null;
            const transition =
              before.kind === "present" && after.kind === "present"
                ? `Local status changed: ${before.status === after.status ? "no" : "yes"}; disposition changed: ${before.disposition === after.disposition ? "no" : "yes"}. `
                : "";
            registerClientLocalReadback(
              `Scoped local grant before/after the ordinary record request: ${present(before)}/${present(after)}. ` +
                transition +
                `Local erasure deadline recorded: ${deadline ? "yes" : "no"}; local completion report recorded: ${reported ? "yes" : "no"}. ` +
                "This is not peer revocation or witnessed deletion."
            );
          }
        }
        if (response.ok) {
          return { ...decodeRecordPage(body), status: response.status };
        }
        return { errorCode: errorCodeOf(body), ok: false, status: response.status };
      };
      const readPage = async (stream: string, cursor?: string) => readThrough(await seeded(), stream, cursor);
      /** An application's own route for one connection, with a JSON body as UU API's documented routes take. */
      const postJson = async (
        { connectionId }: SeededGrant,
        route: "disconnect" | "erasure-receipt",
        body: Record<string, unknown>
      ): Promise<ClientActionResult> => {
        const response = await fetch(
          new URL(`/app/api/v1/connections/${encodeURIComponent(connectionId)}/${route}`, environment.baseUrl),
          {
            body: JSON.stringify(body),
            headers: { Authorization: `Bearer ${environment.appKey}`, "Content-Type": "application/json" },
            method: "POST",
          }
        );
        const answer: unknown = await response.json().catch(() => undefined);
        return response.ok
          ? { ok: true, status: response.status }
          : { errorCode: errorCodeOf(answer), ok: false, status: response.status };
      };
      const asPassThroughGrant = (grant: SeededGrant): PassThroughGrant => ({
        disconnect: (disposition) => postJson(grant, "disconnect", { disposition }),
        grantId: grant.grantId,
        readPage: (stream, cursor) => readThrough(grant, stream, cursor),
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
      const heldDataPassThrough: HeldDataPassThrough = {
        adapterId: "vana-uu-api",
        grant: async () => asPassThroughGrant(await seeded()),
        openGrant: async (options) => asPassThroughGrant(await seedAnother(options?.retentionMaxDuration)),
        source: PASS_THROUGH_SOURCE,
        stream: FIXTURE_STREAM,
      };
      return {
        authorize: account
          ? (selection) => account.authorize(selection, advertised.detailTypes)
          : () => Promise.reject(missing(NO_AUTHORIZE)),
        fixture,
        heldDataPassThrough,
        ordinaryCopy: () => Promise.reject(missing(NO_COPY)),
        ...(entry ? { selection: entry.selection } : {}),
        ordinaryRead: () => Promise.reject(missing(NO_COPY)),
        readPage,
        // UU API answers its callers with its own envelope: its status and error code are not the peer's.
        surfacesPeerOutcome: false,
        syncAgain: () => Promise.reject(missing(NO_SYNC)),
        syncOnce: () => Promise.reject(missing(NO_SYNC)),
      };
    },
  };
  return {
    ...(account ? { accountAuthorizer: account } : {}),
    baseUrl: environment.baseUrl,
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: false,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: false,
      views: false,
    },
    declarations: UU_API_DECLARATIONS,
    families: { heldData },
    issueGrant: () =>
      Promise.reject(missing("Role: UU API is a client; grant issuance is an AS duty out of scope here.")),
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
