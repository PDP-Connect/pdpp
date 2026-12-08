// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Seeds a disposable UU API database: one synthetic account, app and test key, and one approved grant
// per client under test. Values reach psql as variables, so the SQL text carries no data.

import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { UuApiGrantSeed } from "./uu-api-adapter.ts";
import { encryptUuApiToken } from "./uu-api-adapter.ts";

export type RunSql = (sql: string, variables: Readonly<Record<string, string>>) => Promise<string>;

/** Run SQL with psql against the database the environment names (PGHOST, PGPORT, PGUSER, PGDATABASE). */
export const runPsql: RunSql = (sql, variables) =>
  new Promise((resolve, reject) => {
    const args = ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"];
    for (const [name, value] of Object.entries(variables)) {
      args.push("-v", `${name}=${value}`);
    }
    const child = spawn("psql", [...args, "-f", "-"], { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve(Buffer.concat(out).toString("utf8").trim())
        : reject(new Error(`psql exited ${code}: ${Buffer.concat(err).toString("utf8").trim()}`))
    );
    child.stdin.end(sql);
  });

export interface SeededApp {
  readonly appId: string;
  readonly appKey: string;
}

const APP_SQL = `
INSERT INTO accounts (id, privy_did, email) VALUES (:'account'::uuid, :'did', 'conformance@example.invalid');
INSERT INTO apps (id, account_id, name) VALUES (:'app', :'account'::uuid, 'PDPP conformance client under test');
INSERT INTO api_keys (app_id, mode, lookup, hash, ciphertext) VALUES (:'app', 'test', :'lookup', :'hash', :'cipher');
`;

/** The synthetic app and its test key. `uu_test_sk_` plus 48 hex characters; the first 12 are the lookup. */
export async function seedApp(run: RunSql, encryptionKey: string): Promise<SeededApp> {
  const body = randomBytes(24).toString("hex");
  const appKey = `uu_test_sk_${body}`;
  const appId = `app_${randomUUID().replaceAll("-", "")}`;
  await run(APP_SQL, {
    account: randomUUID(),
    app: appId,
    cipher: encryptUuApiToken(appKey, encryptionKey),
    did: `did:synthetic:${randomUUID()}`,
    hash: createHash("sha256").update(appKey).digest("hex"),
    lookup: body.slice(0, 12),
  });
  return { appId, appKey };
}

const GRANT_SQL = `
BEGIN;
INSERT INTO connections (id, app_id, mode, network, owner_address, grant_id, ps_url, scopes, status)
  VALUES (:'connection', :'app', 'test', 'moksha', :'owner', :'grant', :'issuer', ARRAY[:'scope'], 'active');
INSERT INTO pdpp_grants (id, connection_id, app_id, mode, network, grant_id, issuer, ps_origin, core_query_base_url,
    token_endpoint, lifecycle_endpoint, revocation_endpoint, client_id, pairwise_subject_id, source, source_id,
    source_kind, access_mode, grant_artifact, access_token_ciphertext, refresh_token_ciphertext, status)
  VALUES (:'row', :'connection', :'app', 'test', 'moksha', :'grant', :'issuer', :'issuer', :'query_base',
    :'token_endpoint', :'lifecycle_endpoint', :'revocation_endpoint', :'client', 'synthetic-subject', :'source',
    :'source_id', :'source_kind', 'continuous', :'artifact'::jsonb, :'cipher', NULLIF(:'refresh_cipher', ''), 'active');
COMMIT;
`;

/** The `seedGrant` hook: one connection and one active grant row pointing at the suite peer. */
export function grantSeeder(run: RunSql, appId: string) {
  return async (seed: UuApiGrantSeed, ciphertext: string, refreshCiphertext?: string) => {
    const connectionId = `conn_${randomUUID().replaceAll("-", "")}`;
    const rowId = `pg_${randomUUID().replaceAll("-", "")}`;
    await run(GRANT_SQL, {
      app: appId,
      artifact: JSON.stringify(seed.artifact),
      cipher: ciphertext,
      client: seed.clientId,
      connection: connectionId,
      grant: seed.grantId,
      issuer: seed.issuer,
      lifecycle_endpoint: seed.lifecycleEndpoint,
      owner: `synthetic-owner-${randomUUID()}`,
      query_base: seed.coreQueryBaseUrl,
      refresh_cipher: refreshCiphertext ?? "",
      revocation_endpoint: seed.revocationEndpoint,
      row: rowId,
      scope: `pdpp.${seed.source}.${seed.streams[0] ?? ""}`,
      source: seed.source,
      source_id: seed.sourceId,
      source_kind: seed.sourceKind,
      token_endpoint: seed.tokenEndpoint,
    });
    return { connectionId, localScope: { rowId, appId, connectionId } };
  };
}

const CONNECTION_ID = /^conn_[0-9a-f]{24,32}$/u;

const TOKEN_DUE_SQL = `
UPDATE pdpp_grants SET token_expires_at = now()
  WHERE connection_id = :'connection' AND app_id = :'app' AND mode = 'test' AND status = 'active';
`;

/**
 * The `makeTokenDue` hook: the access token UU API holds for a connection reaches the end of its life, as it would
 * after waiting out its `expires_in`. Nothing else about the grant changes, and UU API alone decides what to do next.
 */
export function tokenDueMaker(run: RunSql, appId: string) {
  return async (connectionId: string): Promise<void> => {
    if (!CONNECTION_ID.test(connectionId)) {
      throw new Error("A connection UU API opened, to wait out the life of its access token.");
    }
    await run(TOKEN_DUE_SQL, { app: appId, connection: connectionId });
  };
}
