// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A second throwaway server run by a different owner, for a product that serves exactly one owner per server (the kit
// declares `ownerSubjects: "single"`). The run's case channel starts a second instance of the kit's own launcher; each
// instance holds its own owner, so no kit code is needed. The suite seeds the second server with the same cast and reads
// it back with that server's own owner credential (adapter contract section 4.2, `ownerSubjects`).

import type { SecondInstance } from "../case-channel-client.ts";
import type { OtherOwnerServer } from "../families/resources.ts";
import type { KitRun } from "../kit/kit-config.ts";
import { secondRunOf } from "../families/flip-auth-privacy.ts";

/** What seeding the second server yields: a stream the second owner's read lists, and that owner's bearer. */
export interface SeededOtherOwner {
  readonly ownerToken: string;
  readonly stream: string;
}

export interface OtherOwnerChannel {
  readonly abilities: () => Promise<{ readonly secondInstance: boolean }>;
  readonly secondInstance: () => Promise<SecondInstance>;
}

/**
 * The opener the resources family offers as `openOtherOwnerServer`. Null when the run's channel cannot start a second
 * instance. The caller closes the server it is given; a failure while seeding stops the second instance before it throws.
 */
export function otherOwnerServerOpener(options: {
  readonly channel: OtherOwnerChannel | undefined;
  readonly queryBase: string;
  readonly run: KitRun;
  readonly seed: (second: KitRun, queryBase: string) => Promise<SeededOtherOwner>;
}): () => Promise<(OtherOwnerServer & { readonly close: () => Promise<void> }) | null> {
  const { channel, queryBase, run, seed } = options;
  const path = new URL(queryBase);
  return async () => {
    if (channel === undefined || !(await channel.abilities()).secondInstance) return null;
    const second = await channel.secondInstance();
    try {
      const secondRun = secondRunOf(run, second);
      const root = secondRun.bases.rs ?? secondRun.bases.as;
      if (root === undefined) return null;
      // The second server answers at its own address, on the same path the first one's Core routes use.
      const base = `${root.replace(/\/+$/u, "")}${path.pathname.replace(/\/+$/u, "")}`;
      const seeded = await seed(secondRun, base);
      return { queryBase: base, ownerToken: seeded.ownerToken, stream: seeded.stream, close: async () => void (await second.stop()) };
    } catch (error) {
      await second.stop().catch(() => undefined);
      throw error;
    }
  };
}
