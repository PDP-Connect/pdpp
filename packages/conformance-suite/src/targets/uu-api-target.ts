// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// UU API as a CLI target: `--target src/targets/uu-api-target.ts`. The default export is the factory the
// CLI loads; it reads the running service from the environment and seeds one synthetic app in its
// disposable database. scripts/uu-api-target.sh sets the environment and boots the service.
//
//   UU_BASE_URL   origin of the running UU API
//   UU_COMMIT     the pinned UU API commit under test
//   UU_ENC_KEY    base64 APP_KEY_ENCRYPTION_KEY of that service
//   PG*           the disposable database (psql)
//   UU_ACCOUNT_PEER_PORT  loopback port of the suite's Account-shaped peer. The launcher started UU API with
//                 VANA_<NETWORK>_ACCOUNT_ORIGIN pointing at it (this run only); absent, `authorize` has no Account.

import type { TargetAdapter } from "../harness/adapter.ts";
import { startAccountPeer } from "./uu-account-peer.ts";
import { createUuApiAdapter } from "./uu-api-adapter.ts";
import { createUuLocalObserver } from "./uu-api-observer.ts";
import { grantSeeder, runPsql, seedApp } from "./uu-api-seed.ts";

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Set ${name}.`);
  }
  return value;
};

export default async function uuApiTarget(): Promise<TargetAdapter> {
  const encryptionKey = need("UU_ENC_KEY");
  const { appId, appKey } = await seedApp(runPsql, encryptionKey);
  // The launcher alone opts in, using the same isolated database as the synthetic seed.
  const host = process.env.PGHOST ?? "";
  const localHost = host === "127.0.0.1" || host === "::1" || /^\/[a-zA-Z0-9/_.-]+$/u.test(host);
  const observerEnabled =
    process.env.UU_SYNTHETIC_PG_OBSERVER === "1" &&
    localHost &&
    !process.env.PGHOSTADDR &&
    !process.env.PGSERVICE &&
    !process.env.PGSERVICEFILE &&
    /^\d{1,5}$/u.test(process.env.PGPORT ?? "") &&
    /^[a-z0-9_][a-z0-9_-]{0,62}$/iu.test(process.env.PGDATABASE ?? "");
  const peerPort = process.env.UU_ACCOUNT_PEER_PORT;
  if (peerPort !== undefined && !/^\d{1,5}$/u.test(peerPort)) {
    throw new Error("Set UU_ACCOUNT_PEER_PORT to a port number.");
  }
  const accountPeer = peerPort === undefined ? undefined : await startAccountPeer({ port: Number(peerPort) });
  return createUuApiAdapter({
    ...(accountPeer ? { accountPeer } : {}),
    appKey,
    baseUrl: need("UU_BASE_URL"),
    commit: need("UU_COMMIT"),
    encryptionKey,
    seedGrant: grantSeeder(runPsql, appId),
    ...(observerEnabled ? { observer: createUuLocalObserver(runPsql) } : {}),
  });
}
