// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// A record of a second source, for the cross-source reference case (Core 2602, RS-23b).
//
// The resources family's records belong to one source. The seed source is a second, independently identified source
// on the same server: this ingests one target record into it through the ordinary owner ingest route and mints the
// owner token scoped to that source and connection through the ordinary owner token route. Nothing here answers for
// the product; the case writes the reference and reads what the product serves.

import type { ResourcesFamily } from "@pdpp/conformance-suite";
import {
  VANA_SEED_SOURCE_ID,
  VANA_SEED_TARGET_STREAM,
  type VanaSeedConfig,
  vanaSeedKit,
} from "./vana-ps-seed-fixtures.ts";

type OwnerQueryFixture = NonNullable<ResourcesFamily["fixture"]["ownerQuery"]>;
export type CrossSourceReference = NonNullable<OwnerQueryFixture["crossSourceReference"]>;

/** Owner tokens live 15 minutes (packages/core/src/pdpp-http/pdpp-auth.ts); mint again well before that. */
const REFRESH_MS = 5 * 60 * 1000;
const TARGET_ID = "xsrc-target-1";

/** The second source's target and its owner token, written once and the token minted again as it nears expiry. */
export function vanaCrossSourceReference(config: VanaSeedConfig, http: typeof fetch = fetch) {
  const kit = vanaSeedKit(config, http);
  let stored: { id: string; mintedAt: number; token: string } | undefined;

  return {
    /** Undefined when the product refuses any step; the case then stays Not run. */
    async fixture(localTarget: CrossSourceReference["localTarget"]): Promise<CrossSourceReference | undefined> {
      if (!stored || Date.now() - stored.mintedAt >= REFRESH_MS) {
        const owner = await kit.sourceOwner();
        const instance = owner ? await kit.openInstance(owner, "Cross-source reference target") : null;
        const data = { id: TARGET_ID, label: "Cross-source target" };
        if (
          !(owner && instance && (await kit.ingest(owner, instance.id, [{ id: TARGET_ID, data }], VANA_SEED_TARGET_STREAM)))
        ) {
          return undefined;
        }
        stored = { id: instance.id, mintedAt: Date.now(), token: instance.scoped };
      }
      return {
        ownerToken: stored.token,
        source: VANA_SEED_SOURCE_ID,
        stream: VANA_SEED_TARGET_STREAM,
        id: TARGET_ID,
        instanceId: stored.id,
        localTarget,
      };
    },
  };
}
