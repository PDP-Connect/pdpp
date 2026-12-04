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

import type { TargetAdapter } from "../harness/adapter.ts";
import { createUuApiAdapter } from "./uu-api-adapter.ts";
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
  return createUuApiAdapter({
    appKey,
    baseUrl: need("UU_BASE_URL"),
    commit: need("UU_COMMIT"),
    encryptionKey,
    seedGrant: grantSeeder(runPsql, appId),
  });
}
