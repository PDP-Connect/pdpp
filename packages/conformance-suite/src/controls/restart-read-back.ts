// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A restart is a kit control: its "ready" is the kit's word. With the provenance flag on, a case that rests on a
// restart has the suite read the deployment back instead (ADAPTER-CONTRACT.md 3.4): a discovery read after the restart,
// and a record or grant created before the restart, read before and after it with the same answer.

import { decidingRun } from "../harness/case-exchanges.ts";
import { provenanceEnforced } from "../harness/provenance-mode.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { reason } from "../report/verdict.ts";
import type { ControlOutcomeV1 } from "./perform.ts";

/** What the suite reads to see that the restarted deployment is the one the case set up. */
export interface RestartReadBack {
  /** The deployment's discovery document (RFC 8414 metadata of its AS or RFC 9728 metadata of its RS). */
  readonly discoveryUrl: string;
  /** A suite read of a record or grant created before the restart (and before any backup the restart restores). */
  readonly read: () => Promise<{ readonly body: string; readonly status: number }>;
}

export const RESTART_READ_BACK_NEEDED =
  "A suite read-back of the restarted deployment: a discovery read after the restart, and a record or grant created before the restart read before and after it with the same answer. With the provenance flag on, the kit's ready signal alone does not show the restart happened.";

const served = (status: number) => status >= 200 && status < 300;

/** The kit reported the deployment back in service: its word only, which the read-back checks with the flag on. */
export const restartReady = (outcome: ControlOutcomeV1<"restart">): boolean =>
  outcome.outcome === "observed" && outcome.observation.state === "ready";

/**
 * Run `restart`. With the provenance flag off it only runs it. With it on, the result stands only when the suite reads
 * the deployment back (see `RestartReadBack`); otherwise it is the Not run reason naming what is missing. `ready` says
 * whether the kit reported the deployment back; a restart that is not ready is the caller's to report.
 */
export async function readBackRestart<T>(
  readBack: RestartReadBack | undefined,
  restart: () => Promise<T>,
  ready: (value: T) => boolean
): Promise<{ readonly value: T } | { readonly stop: Reason<NeedCode> }> {
  if (!provenanceEnforced()) {
    return { value: await restart() };
  }
  if (!readBack) {
    return { stop: reason.control("restart", RESTART_READ_BACK_NEEDED) };
  }
  const before = await decidingRun(readBack.read);
  if (!served(before.status)) {
    return {
      stop: reason.control(
        "restart",
        `${RESTART_READ_BACK_NEEDED} The read before the restart answered ${before.status}.`
      ),
    };
  }
  const value = await restart();
  if (!ready(value)) {
    return { value };
  }
  const discovery = await decidingRun(() => fetch(readBack.discoveryUrl));
  const after = await decidingRun(readBack.read);
  if (served(discovery.status) && served(after.status) && after.body === before.body) {
    return { value };
  }
  const seen = `discovery answered ${discovery.status}; the read answered ${after.status}${served(after.status) && after.body !== before.body ? " with a different body" : ""}`;
  return { stop: reason.control("restart", `${RESTART_READ_BACK_NEEDED} After the restart, ${seen}.`) };
}
