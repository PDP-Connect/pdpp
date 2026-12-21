// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { setTimeout as delay } from "node:timers/promises";
import { isBootCredentialAdoptionError } from "./boot-adoption-error.ts";
import { CaseRecoveryError, caseEpoch } from "./case-lifecycle-fence.ts";
import { restoreStage } from "./restore-timeline.ts";
import { requireProductRepair } from "./case-time-limit.ts";

const MAX_HISTORY_READS = 60;

type HistoryReply = { readonly status: number; readonly body?: unknown };
type HistoryRepair = {
  readonly readRestoreHistory?: () => Promise<HistoryReply>;
  readonly reestablishHistory?: () => Promise<HistoryReply>;
  readonly restoreAuthoritativeHistory?: () => Promise<void>;
};

const current = (r: HistoryReply): boolean | undefined => {
  if (r.status !== 200 || !r.body || typeof r.body !== "object" || !("current" in r.body)) return undefined;
  return typeof r.body.current === "boolean" ? r.body.current : undefined;
};

export function historyRepairMissing(fixture: HistoryRepair): string | undefined {
  if (!fixture.readRestoreHistory) return "A protected owner history read that does not require minting a source token.";
  if (!(fixture.reestablishHistory || fixture.restoreAuthoritativeHistory)) {
    return "A protected owner history recovery that does not require minting a source token.";
  }
  return undefined;
}

/** Check eligibility and an actual current baseline before any capture or mutation. Read only. */
export async function preflightCaseHistory(fixture: HistoryRepair): Promise<string | undefined> {
  const missing = historyRepairMissing(fixture);
  if (missing) return missing;
  try {
    const reply = await restoreStage("preflight-read", async () => fixture.readRestoreHistory?.(), (value) => value?.status);
    if (reply && current(reply) === true) return undefined;
    if (reply?.status === 401 || reply?.status === 403) {
      return `An accepted fixture owner credential for the protected history read (HTTP ${reply.status}).`;
    }
    if (reply && current(reply) === false) {
      return "A protected owner history read reporting current=true before the destructive control; the product reported current=false.";
    }
  } catch (error) {
    if (isBootCredentialAdoptionError(error)) throw error;
  }
  return "A protected owner history read reporting current=true before the destructive control.";
}

/** Infrastructure only; never evidence of the failing-closed behavior under test. No write on a missing/unreadable state. */
export async function restoreCaseHistory(fixture: HistoryRepair, pollMs = 250): Promise<void> {
  const read = fixture.readRestoreHistory;
  if (!read) throw new CaseRecoveryError("history read", "unavailable");
  const readCurrent = async (): Promise<boolean> => {
    const reply = await restoreStage("protected-read", read, (value) => value.status).catch((error: unknown) => {
      if (isBootCredentialAdoptionError(error) || error instanceof CaseRecoveryError) throw error;
      throw new CaseRecoveryError("history read", "failed", { cause: error });
    });
    const value = current(reply);
    if (value === undefined) throw new CaseRecoveryError("history read", "invalid response", reply.status === 200 ? undefined : { status: reply.status });
    return value;
  };
  const signal = caseEpoch.getStore()?.signal;
  if (await readCurrent()) return;
  signal?.throwIfAborted();
  if (fixture.reestablishHistory) {
    const reply = await fixture.reestablishHistory().catch((error: unknown) => {
      if (isBootCredentialAdoptionError(error) || error instanceof CaseRecoveryError) throw error;
      throw new CaseRecoveryError("history re-establish", "failed", { cause: error });
    });
    if (reply.status < 200 || reply.status >= 300) throw new CaseRecoveryError("history re-establish", "failed", { status: reply.status });
  } else if (fixture.restoreAuthoritativeHistory) {
    await fixture.restoreAuthoritativeHistory().catch((error: unknown) => {
      if (isBootCredentialAdoptionError(error) || error instanceof CaseRecoveryError) throw error;
      throw new CaseRecoveryError("history re-establish", "failed", { cause: error });
    });
  } else {
    throw new CaseRecoveryError("history re-establish", "unavailable");
  }
  // A successful control response is not recovery. Re-read the same protected owner route.
  // The product may need several seconds to rebuild it; the recovery budget still ends the wait.
  for (let index = 0; index < MAX_HISTORY_READS; index += 1) {
    signal?.throwIfAborted();
    if (await readCurrent()) return;
    if (index === MAX_HISTORY_READS - 1) break;
    await delay(pollMs, undefined, signal ? { signal } : {});
  }
  throw new CaseRecoveryError("history read", "still not current");
}

/** Register before the first operation which can leave the shared disposable product degraded. */
export function requireCaseHistoryRepair(fixture: HistoryRepair): void {
  requireProductRepair(() => restoreCaseHistory(fixture));
}
