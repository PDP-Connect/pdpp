// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// UU API (vana-com/uu-api) assessed in the PDPP client role, against the suite's own controlled peer.
//
// UU API is a stateless pass-through: it keeps grants and tokens, never records. The adapter drives the
// running service through its app-facing HTTP route and points a seeded grant at the suite's AS/RS peer
// (docs/targets/uu-api.md). A control UU API cannot supply is a named missing input, never a guess.

import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type { TargetAdapter } from "../harness/adapter.ts";
import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientActionResult } from "../harness/client-adapter.ts";
import { startClientFixture } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../harness/client-oauth.ts";
import type { HeldDataClient, HeldDataFamily } from "../harness/families/held-data.ts";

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
  /** The app key (`uu_test_sk_...`) of the seeded app. */
  readonly appKey: string;
  /** Origin of the running UU API, for example http://localhost:3101. */
  readonly baseUrl: string;
  /** The pinned UU API commit under test. */
  readonly commit: string;
  /** Base64 `APP_KEY_ENCRYPTION_KEY` of the running service, for the stored token ciphertext. */
  readonly encryptionKey: string;
  /** Store the grant and return the connection that reads it. Seeding is a test hook, not a UU API route. */
  readonly seedGrant: (seed: UuApiGrantSeed, ciphertext: string) => Promise<{ readonly connectionId: string }>;
}

const missing = (input: string) => new PreconditionFailed(input);

const NO_SYNC =
  "A Stream Sync client: UU API has no sync session (it forwards cursor and changes_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.";
const NO_COPY =
  "A read-back of what UU API holds per stream: UU API stores no record payload, so no copy exists to read.";
const NO_AUTHORIZE =
  "A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.";

const HELD_DATA_LIMIT =
  "UU API is driven through its app-facing record route against a grant seeded into its disposable database. Status and error code are UU API's own, not the peer's. UU API keeps no record copy, runs no sync session and exposes no clock, so rows that need those controls are Not verified.";

function errorCodeOf(body: unknown): unknown {
  if (body && typeof body === "object" && "error" in body) {
    const { error } = body as { error: unknown };
    return error && typeof error === "object" ? (error as { code?: unknown }).code : error;
  }
  return undefined;
}

function grantSeed(fixtureUrl: string, accessToken: string, stream: string): UuApiGrantSeed {
  const grantId = `grant-uu-${randomUUID()}`;
  return {
    accessToken,
    artifact: {
      version: "0.1.0",
      grant_id: grantId,
      issued_at: new Date().toISOString(),
      subject: { id: "synthetic-subject" },
      client: { client_id: "fixture-client" },
      source: { kind: "connector", id: SOURCE_ID },
      source_declaration: { version: "synthetic-v1" },
      purpose_code: "https://pdpp.dev/purpose/personalization",
      access_mode: "continuous",
      streams: [{ name: stream, fields: ["id", "title", "name"], required_fields: ["id"] }],
    },
    clientId: "fixture-client",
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

export function createUuApiAdapter(environment: UuApiEnvironment): TargetAdapter {
  const heldData: HeldDataFamily = {
    kind: "heldData",
    limits: [HELD_DATA_LIMIT],
    controls: {},
    async openClient(): Promise<HeldDataClient> {
      const fixture = await startClientFixture(undefined, { clientId: "fixture-client" });
      const { accessToken } = fixture;
      if (accessToken === undefined) {
        await fixture.close();
        throw new Error("The suite peer issued no access token for the seeded grant.");
      }
      let connection: Promise<string> | undefined;
      const seeded = () => {
        connection ??= (async () => {
          const seed = grantSeed(fixture.url, accessToken, FIXTURE_STREAM);
          const { connectionId } = await environment.seedGrant(
            seed,
            encryptUuApiToken(accessToken, environment.encryptionKey)
          );
          return connectionId;
        })();
        return connection;
      };
      const readPage = async (stream: string, cursor?: string): Promise<ClientActionResult> => {
        const connectionId = await seeded();
        const url = new URL(
          `/app/api/v1/connections/${encodeURIComponent(connectionId)}/records/${encodeURIComponent(stream)}`,
          environment.baseUrl
        );
        if (cursor !== undefined) {
          url.searchParams.set("cursor", cursor);
        }
        const response = await fetch(url, { headers: { Authorization: `Bearer ${environment.appKey}` } });
        if (response.ok) {
          await response.body?.cancel();
          return { ok: true, status: response.status };
        }
        const body: unknown = await response.json().catch(() => undefined);
        return { errorCode: errorCodeOf(body), ok: false, status: response.status };
      };
      return {
        authorize: () => Promise.reject(missing(NO_AUTHORIZE)),
        fixture,
        ordinaryCopy: () => Promise.reject(missing(NO_COPY)),
        ordinaryRead: () => Promise.reject(missing(NO_COPY)),
        readPage,
        syncAgain: () => Promise.reject(missing(NO_SYNC)),
        syncOnce: () => Promise.reject(missing(NO_SYNC)),
      };
    },
  };
  return {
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
    families: { heldData },
    issueGrant: () =>
      Promise.reject(missing("Role: UU API is a client; grant issuance is an AS duty out of scope here.")),
    ownerToken: () => Promise.reject(missing("Role: UU API is a client; owner tokens are out of scope here.")),
    revokeGrant: () => Promise.reject(missing("Role: UU API is a client; revocation by the AS is out of scope here.")),
    roles: ["client"],
    setup: () => Promise.resolve({ streams: [] }),
    targetId: "vana-uu-api",
    targetVersion: environment.commit,
    teardown: () => Promise.resolve(),
  };
}
