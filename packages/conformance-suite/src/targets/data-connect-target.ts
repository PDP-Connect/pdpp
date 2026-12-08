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
import { DATA_CONNECT_NO_LIFECYCLE_DEPLOYMENT, DataConnectFamilies } from "./data-connect-families.ts";
import type { ReferenceAsAdapter, ReferenceAsConfig } from "./reference-as-adapter.ts";

const wrappedTargets = new WeakMap<object, TargetAdapter>();

export function withDataConnectFamilies(
  adapter: ReferenceAsAdapter,
  config: ReferenceAsConfig,
  send?: typeof fetch
): TargetAdapter {
  const existing = wrappedTargets.get(adapter);
  if (existing) {
    return existing;
  }
  const setup = adapter.setup.bind(adapter);
  const teardown = adapter.teardown.bind(adapter);
  let supply: DataConnectFamilies | null = null;
  let families: Partial<FamilyAdapters> | undefined;
  let isSetup = false;
  let setupResult: Awaited<ReturnType<typeof setup>>;
  const wrapped = Object.defineProperties(adapter, {
    families: { enumerable: true, get: () => families },
    lifecycleDeploymentUnavailable: { enumerable: true, value: DATA_CONNECT_NO_LIFECYCLE_DEPLOYMENT },
    setup: {
      value: async () => {
        if (families) {
          return setupResult;
        }
        setupResult = await setup();
        isSetup = true;
        supply = new DataConnectFamilies({
          asUrl: config.asUrl,
          rsUrl: config.rsUrl,
          dcrInitialAccessToken: config.dcrInitialAccessToken,
          source: config.source,
          subjectId: config.subjectId,
          ...(send ? { fetch: send } : {}),
          ...(config.introspectionCredentials ? { introspectionCredentials: config.introspectionCredentials } : {}),
        });
        try {
          families = await supply.start();
          return setupResult;
        } catch (error) {
          const failedSupply = supply;
          supply = null;
          families = undefined;
          try {
            await failedSupply.stop();
          } finally {
            isSetup = false;
            await teardown();
          }
          throw error;
        }
      },
    },
    teardown: {
      value: async () => {
        if (!(isSetup || supply || families)) {
          return;
        }
        const activeSupply = supply;
        supply = null;
        families = undefined;
        isSetup = false;
        let stopError: unknown;
        try {
          await activeSupply?.stop();
        } catch (error) {
          stopError = error;
        }
        try {
          await teardown();
        } catch (error) {
          if (stopError === undefined) {
            throw error;
          }
        }
        if (stopError !== undefined) {
          throw stopError;
        }
      },
    },
  });
  wrappedTargets.set(adapter, wrapped);
  return wrapped;
}
