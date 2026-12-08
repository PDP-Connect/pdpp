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
//   UU_ACCOUNT_DATA_ACCESS_CHECK=1  opt in to the peer reading the source AS data-access advertisement.
//   UU_CLIENT_METADATA  when 1, independently register each app through its public client metadata.
//   UU_DIAGNOSTICS  a private directory the launcher made; the peer and the authorizer write shape-only notes there.
//   UU_PDPP_TEST_CATALOG_SOURCE  the fixture sources shared with UU's test catalog (docs/targets/uu-api.md).
//                 Enables the isolated-reader cases for those sources.
//
// One run has one peer and one catalog choice, because UU API was started with one Account origin.
// Each client case still gets its own application and account (`createClientTarget`), so no case spends another's
// connect sessions or reads another's grant.

import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { TargetAdapter } from "../harness/adapter.ts";
import type { ClientUnderTest } from "../harness/client-adapter.ts";
import type { HeldDataFamily } from "../harness/families/held-data.ts";
import type { AccountPeer, AccountPeerDiagnostic } from "./uu-account-peer.ts";
import { startAccountPeer } from "./uu-account-peer.ts";
import { createUuApiAdapter } from "./uu-api-adapter.ts";
import type { CatalogChoice } from "./uu-api-authorize.ts";
import { loadCimdRegistration } from "./uu-api-authorize.ts";
import { createUuLocalObserver } from "./uu-api-observer.ts";
import type { RunSql } from "./uu-api-seed.ts";
import { grantSeeder, runPsql, seedApp, tokenDueMaker } from "./uu-api-seed.ts";
import { readUuWireCapture } from "./uu-api-wire-trace.ts";

const PORT = /^\d{1,5}$/u;
const LOCAL_SOCKET_DIRECTORY = /^\/[a-zA-Z0-9/_.-]+$/u;
const DATABASE_NAME = /^[a-z0-9_][a-z0-9_-]{0,62}$/iu;

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Set ${name}.`);
  }
  return value;
};

/** Private notes for the operator who started the run. Nothing here is a verdict or reaches a report. */
function diagnoser(): (event: AccountPeerDiagnostic) => void {
  const directory = process.env.UU_DIAGNOSTICS;
  if (!directory) {
    return () => undefined;
  }
  const file = join(directory, "suite-account-peer.log");
  return (event) => {
    try {
      appendFileSync(file, `${JSON.stringify(event)}\n`, { mode: 0o600 });
    } catch {
      // A note that cannot be written never changes a run.
    }
  };
}

interface SharedPeer {
  holders: number;
  readonly peer: AccountPeer;
}

let sharedPeer: Promise<SharedPeer> | undefined;
let sharedCatalog: { choice?: Promise<CatalogChoice> } = {};

/** The run's one peer: every target of this process holds it, and the last one to close ends it. */
async function holdPeer(port: number): Promise<AccountPeer> {
  sharedPeer ??= startAccountPeer({
    checkDataAccessSupport: process.env.UU_ACCOUNT_DATA_ACCESS_CHECK === "1",
    diagnose: diagnoser(),
    port,
  }).then((peer) => ({ holders: 0, peer }));
  const shared = await sharedPeer;
  shared.holders += 1;
  let released = false;
  return {
    ...shared.peer,
    close: async () => {
      if (released) {
        return;
      }
      released = true;
      shared.holders -= 1;
      if (shared.holders === 0) {
        sharedPeer = undefined;
        sharedCatalog = {};
        await shared.peer.close();
      }
    },
  };
}

async function openTarget(run: RunSql, encryptionKey: string, peerPort: number | undefined): Promise<TargetAdapter> {
  const { appId, appKey } = await seedApp(run, encryptionKey);
  // The launcher alone opts in, using the same isolated database as the synthetic seed.
  const host = process.env.PGHOST ?? "";
  const localHost = host === "127.0.0.1" || host === "::1" || LOCAL_SOCKET_DIRECTORY.test(host);
  const observerEnabled =
    process.env.UU_SYNTHETIC_PG_OBSERVER === "1" &&
    localHost &&
    !process.env.PGHOSTADDR &&
    !process.env.PGSERVICE &&
    !process.env.PGSERVICEFILE &&
    PORT.test(process.env.PGPORT ?? "") &&
    DATABASE_NAME.test(process.env.PGDATABASE ?? "");
  const accountPeer = peerPort === undefined ? undefined : await holdPeer(peerPort);
  const baseUrl = need("UU_BASE_URL");
  const useCimd = process.env.UU_CLIENT_METADATA === "1";
  return createUuApiAdapter({
    ...(accountPeer ? { accountPeer, diagnose: diagnoser(), sharedCatalog } : {}),
    appKey,
    baseUrl,
    ...(useCimd ? { loadRegistration: () => loadCimdRegistration(baseUrl, appId) } : {}),
    ...(process.env.UU_PDPP_TEST_CATALOG_SOURCE ? { testCatalogSource: process.env.UU_PDPP_TEST_CATALOG_SOURCE } : {}),
    otherApp: async () => {
      const other = await seedApp(run, encryptionKey);
      return {
        appKey: other.appKey,
        ...(useCimd ? { loadRegistration: () => loadCimdRegistration(baseUrl, other.appId) } : {}),
      };
    },
    commit: need("UU_COMMIT"),
    encryptionKey,
    seedGrant: grantSeeder(run, appId),
    ...(process.env.UU_DIAGNOSTICS
      ? { wireCapture: () => readUuWireCapture(join(need("UU_DIAGNOSTICS"), "uu-wire.jsonl")) }
      : {}),
    makeTokenDue: tokenDueMaker(run, appId),
    ...(observerEnabled ? { observer: createUuLocalObserver(run) } : {}),
  });
}

/** One client case's own target: a fresh application, grant and stand-in, with the client the case drives. */
function caseTarget(adapter: TargetAdapter): TargetAdapter {
  const openClient = adapter.families?.heldData?.openClient;
  let client: Awaited<ReturnType<NonNullable<typeof openClient>>> | undefined;
  return {
    ...adapter,
    // Absent until `setup` has opened it, which the caller always does first.
    get clientUnderTest(): ClientUnderTest {
      return client as ClientUnderTest;
    },
    setup: async () => {
      client = await openClient?.();
      return { streams: [] };
    },
    teardown: async () => {
      await client?.fixture.close();
      await adapter.teardown();
    },
  };
}

function heldDataOf(adapter: TargetAdapter): HeldDataFamily {
  const family = adapter.families?.heldData;
  if (!family) {
    throw new Error("The UU API adapter declares no held-data family.");
  }
  return family;
}

/**
 * The held-data family opens one client per case, and each must be a client of its own: UU API counts connect sessions
 * per account per day, so cases that shared one account would spend each other's allowance. Each opened client gets its
 * own application, account and stand-in (as `createClientTarget` gives the legacy cases), and closing its fixture ends them.
 */
function ownApplications(
  adapter: TargetAdapter,
  run: RunSql,
  encryptionKey: string,
  peerPort: number | undefined
): HeldDataFamily {
  return {
    ...heldDataOf(adapter),
    openClient: async (options) => {
      const own = await openTarget(run, encryptionKey, peerPort);
      const client = await heldDataOf(own).openClient(options);
      return {
        ...client,
        fixture: {
          ...client.fixture,
          close: async () => {
            await client.fixture.close();
            await own.teardown();
          },
        },
      };
    },
  };
}

/** The target factory over a SQL runner; the CLI's default export runs psql, a test runs its own. */
export function uuApiTargetOver(run: RunSql): () => Promise<TargetAdapter> {
  return async () => {
    const encryptionKey = need("UU_ENC_KEY");
    const peerPort = process.env.UU_ACCOUNT_PEER_PORT;
    if (peerPort !== undefined && !PORT.test(peerPort)) {
      throw new Error("Set UU_ACCOUNT_PEER_PORT to a port number.");
    }
    const port = peerPort === undefined ? undefined : Number(peerPort);
    const adapter = await openTarget(run, encryptionKey, port);
    return Object.assign(adapter, {
      createClientTarget: async () => caseTarget(await openTarget(run, encryptionKey, port)),
      ...(adapter.families?.heldData
        ? { families: { ...adapter.families, heldData: ownApplications(adapter, run, encryptionKey, port) } }
        : {}),
    });
  };
}

export default uuApiTargetOver(runPsql);
