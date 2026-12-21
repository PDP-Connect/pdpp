// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { setTimeout as delay } from "node:timers/promises";
import { isBootCredentialAdoptionError } from "./boot-adoption-error.ts";
import { caseEpoch } from "./case-lifecycle-fence.ts";
import { requireProductRepair } from "./case-time-limit.ts";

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
    const reply = await fixture.readRestoreHistory?.();
    if (reply && current(reply) === true) return undefined;
  } catch (error) {
    if (isBootCredentialAdoptionError(error)) throw error;
  }
  return "A protected owner history read reporting current=true before the destructive control.";
}

/** Infrastructure only; never evidence of the failing-closed behavior under test. No write on a missing/unreadable state. */
export async function restoreCaseHistory(fixture: HistoryRepair, pollMs = 250): Promise<void> {
  if (!fixture.readRestoreHistory) throw new Error("the kit did not declare an owner history read");
  const signal = caseEpoch.getStore()?.signal;
  const before = current(await fixture.readRestoreHistory());
  if (before === true) return;
  if (before !== false) throw new Error("the owner history read did not establish currency");
  signal?.throwIfAborted();
  if (fixture.reestablishHistory) {
    const reply = await fixture.reestablishHistory();
    if (reply.status < 200 || reply.status >= 300) throw new Error("the kit's owner history recovery was refused");
  } else if (fixture.restoreAuthoritativeHistory) {
    await fixture.restoreAuthoritativeHistory();
  } else {
    throw new Error("the kit did not declare owner history recovery");
  }
  // A successful control response is not recovery. Re-read the same protected owner route.
  for (let index = 0; index < 9; index += 1) {
    signal?.throwIfAborted();
    const verified = current(await fixture.readRestoreHistory());
    if (verified === true) return;
    if (verified !== false || index === 8) break;
    await delay(pollMs, undefined, signal ? { signal } : {});
  }
  throw new Error("the owner history read did not confirm current=true after declared recovery");
}

/** Register before the first operation which can leave the shared disposable product degraded. */
export function requireCaseHistoryRepair(fixture: HistoryRepair): void {
  requireProductRepair(() => restoreCaseHistory(fixture));
}
