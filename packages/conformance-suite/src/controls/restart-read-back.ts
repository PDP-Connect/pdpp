// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A restart is a kit control: its "ready" is the kit's word. With the provenance flag on, a case that rests on a
// restart has the suite read the deployment back instead (ADAPTER-CONTRACT.md 3.4): a discovery read after the restart,
// and a record or grant created before the restart, read before and after it with the same answer.

import { currentCaseExchanges, recordRestartRead } from "../harness/case-exchanges.ts";
import { currentProvenance } from "../harness/provenance-mode.ts";
import { restartGrantProblem } from "../report/grant-journey.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { reason } from "../report/verdict.ts";
import type { ControlOutcomeV1 } from "./perform.ts";

/** What the suite reads to see that the restarted deployment is the one the case set up. */
export interface RestartReadBack {
  /** The deployment's discovery document (RFC 8414 metadata of its AS or RFC 9728 metadata of its RS). */
  readonly discoveryUrl: string;
  /** A suite read that identifies the case's grant, obtained before restart and before any restored backup. */
  readonly read: () => Promise<{ readonly body: string; readonly status: number }>;
}

export const RESTART_READ_BACK_NEEDED =
  "The restart read-back needs captured discovery after restart and captured reads of the case's grant before and after it. Both reads must identify the same grant and give the same answer.";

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
  const provenance = currentProvenance();
  if (!provenance) {
    return { value: await restart() };
  }
  if (!readBack) {
    return { stop: reason.control("restart", RESTART_READ_BACK_NEEDED) };
  }
  const prior = currentCaseExchanges();
  const { value: before, exchanges: beforeReads } = await recordRestartRead(readBack.read);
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
  const { value: discovery, exchanges: discoveryReads } = await recordRestartRead(() => fetch(readBack.discoveryUrl));
  const { value: after, exchanges: afterReads } = await recordRestartRead(readBack.read);
  if (served(discovery.status) && served(after.status)) {
    const problem = restartGrantProblem(
      beforeReads, afterReads, prior, provenance.deployedEntry, provenance.productOrigins, provenance.registeredClients
    );
    if (problem) return { stop: reason.input(problem.code, problem.text) };
    if (!discoveryReads.some(({ wire }) => wire?.captureId)) {
      return { stop: reason.input("restart-discovery-capture-missing", RESTART_READ_BACK_NEEDED) };
    }
    if (after.body === before.body) return { value };
  }
  const seen = `discovery answered ${discovery.status}; the read answered ${after.status}${served(after.status) && after.body !== before.body ? " with a different body" : ""}`;
  return { stop: reason.control("restart", `${RESTART_READ_BACK_NEEDED} After the restart, ${seen}.`) };
}
