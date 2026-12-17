// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { VanaClockProcess } from "./vana-ps-clock-process.ts";

export const REAL_GRANT_LIFETIME_LIMIT_SECONDS = 600;

/** Configure the disposable boot's ordinary clients, never the clock or the grant request. */
export function grantLifetimeBoot(process: Pick<VanaClockProcess, "restart" | "grantLifetimeSeconds">) {
  return {
    get grantLifetimeSeconds() { return process.grantLifetimeSeconds; },
    async ensureEndsAt(endsAt: number): Promise<boolean> {
      const seconds = Math.ceil((endsAt - Date.now()) / 1000);
      if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > REAL_GRANT_LIFETIME_LIMIT_SECONDS)
        return false;
      await process.restart(undefined, { grantLifetimeSeconds: seconds });
      return true;
    },
    async ensureDefault(): Promise<void> {
      if (process.grantLifetimeSeconds !== undefined) await process.restart();
    },
  };
}
