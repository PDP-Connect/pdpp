// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// data-connect as a family-supplying target.
//
// `ReferenceAsAdapter` drives the product's routes for the legacy cases and holds no families.
// This wraps it for a run through the standard path (`--target <config>.json`): `setup()` also
// starts the case families, and `teardown()` stops them. The wrapper is applied where a target
// configuration is loaded, so building a `ReferenceAsAdapter` directly stays a plain, local object.
// See docs/targets/data-connect.md.

import type { TargetAdapter } from "../harness/adapter.ts";
import type { FamilyAdapters } from "../harness/family.ts";
import { DataConnectFamilies } from "./data-connect-families.ts";
import type { ReferenceAsAdapter, ReferenceAsConfig } from "./reference-as-adapter.ts";

export function withDataConnectFamilies(
  adapter: ReferenceAsAdapter,
  config: ReferenceAsConfig,
  send?: typeof fetch
): TargetAdapter {
  const setup = adapter.setup.bind(adapter);
  const teardown = adapter.teardown.bind(adapter);
  let supply: DataConnectFamilies | null = null;
  let families: Partial<FamilyAdapters> | undefined;
  return Object.defineProperties(adapter, {
    families: { enumerable: true, get: () => families },
    setup: {
      value: async () => {
        const result = await setup();
        supply = new DataConnectFamilies({
          asUrl: config.asUrl,
          rsUrl: config.rsUrl,
          dcrInitialAccessToken: config.dcrInitialAccessToken,
          source: config.source,
          subjectId: config.subjectId,
          ...(send ? { fetch: send } : {}),
          ...(config.introspectionCredentials ? { introspectionCredentials: config.introspectionCredentials } : {}),
        });
        families = await supply.start();
        return result;
      },
    },
    teardown: {
      value: async () => {
        await supply?.stop();
        supply = null;
        await teardown();
      },
    },
  });
}
