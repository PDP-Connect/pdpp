// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CoreClientFixture } from "../harness/client-adapter.ts";
import type { AccountPeer } from "./uu-account-peer.ts";
import type { AccountAuthorizerInput } from "./uu-api-authorize.ts";
import type { createUuLocalObserver, UuSeededGrantScope } from "./uu-api-observer.ts";
import type { UuWireCapture } from "./uu-api-wire-trace.ts";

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

/** The fixture supplying observations and the issuer selected for the Account request. */
export interface UuIssuerContext<Fixture = CoreClientFixture> {
  readonly fixture: Fixture;
  readonly issuer: string;
}

/** The app connection for an independently issued grant. */
export interface UuGrantConnection {
  readonly connectionId: string;
  readonly grantId: string;
}

export const FIXTURE_STREAM = "fixture_stream";
