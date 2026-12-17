// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import type { OwnerLifecycleFixture } from "@pdpp/conformance-suite";

const run = promisify(execFile);

/**
 * The operator's mark that this machine is a throwaway one whose system clock the kit may set (driver ruling on
 * 7.14-1, 12-12 02:17Z: a throwaway VM, never the measured one, the clock moved from outside the product). No offload
 * host and no desktop carries it.
 */
export const SYSTEM_CLOCK_CONTROL_MARKER = "/etc/pdpp-conformance/system-clock-control";

/** Longer than the one second Node keeps a cached Date header string. */
const DATE_HEADER_REFRESH_MS = 1_500;

/** How far the system clock is behind real time now, summed over every set-back the kit made. */
let behindMs = 0;

async function setSystemClock(epochMs: number): Promise<void> {
  await run("sudo", ["-n", "date", "-u", "-s", `@${(epochMs / 1000).toFixed(3)}`]);
}

/**
 * Set the machine's system clock back with the operating system's own `date`, after turning off network time so the
 * step holds; the server process, the kit and every other process see the same clock, and nothing is loaded into the
 * product. The time the server reports is read from the `Date` header of its own answer; the elapsed clock is the
 * kit's monotonic clock, which a system-clock step does not move. Offered only where the operator placed the marker.
 */
export function systemClockControl(baseUrl: string): NonNullable<OwnerLifecycleFixture["systemClock"]> | undefined {
  if (!existsSync(SYSTEM_CLOCK_CONTROL_MARKER)) return undefined;
  return {
    rewindWallBy: async (milliseconds) => {
      await run("sudo", ["-n", "timedatectl", "set-ntp", "false"]);
      await setSystemClock(Date.now() - milliseconds);
      behindMs += milliseconds;
      // Node's HTTP server reuses its Date header string for up to a second (a monotonic timer refreshes it), so the
      // first answer after the step still shows the old time. Wait past that refresh before anything is sampled.
      await new Promise((resolve) => setTimeout(resolve, DATE_HEADER_REFRESH_MS));
    },
    sample: async () => {
      const answer = await fetch(`${baseUrl}/.well-known/oauth-authorization-server/pdpp/v1`);
      await answer.arrayBuffer();
      const wallTimeMs = Date.parse(answer.headers.get("date") ?? "");
      return Number.isFinite(wallTimeMs) ? { wallTimeMs, elapsedMs: performance.now() } : null;
    },
  };
}

/** Put the system clock forward by what the kit took from it and turn network time back on. Safe to call twice. */
export async function restoreSystemClock(): Promise<void> {
  if (behindMs === 0) return;
  await setSystemClock(Date.now() + behindMs);
  behindMs = 0;
  await run("sudo", ["-n", "timedatectl", "set-ntp", "true"]);
}
