// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { CaseChannelError } from "../harness/case-channel-client.ts";
import { stop } from "../harness/case-stop.ts";
import { unavailableMember } from "../harness/family.ts";
import type { CaseVerdict, FamilyCase } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { labelHistoryLossVerdict } from "./lifecycle-durability.ts";
import { OWNER_LIFECYCLE_AUTHORITY_CASES } from "./owner-lifecycle-authority.ts";
import { needOwnerEvidence } from "./owner-lifecycle-kit.ts";

// The same lifecycle query quota case (7.21-21b) on a throwaway server whose clock is moved forward inside its own
// process, so the next retry interval is reached without the real one-hour wait. The real-wait case stays as it is; it is
// a confirmation a run takes only when it names it (confirmationOnly), so this case decides the record in an ordinary run.
// All logic sits in function bodies: nothing here runs when the file is imported.

const REAL_WAIT_CASE = "7.21-21b/lifecycle-query-quota-admits-one-per-client-and-grant";

function movableClockQuotaCase(): FamilyCase<"tokens"> {
  return {
    caseId: "7.21-21b/lifecycle-query-quota-holds-under-movable-clock",
    family: "tokens",
    requirements: requirementRecords(["7.21-21b"]),
    verdict: "per-record",
    run: (family) => runMovableClockQuota(family),
  };
}

type TokensFamily = Parameters<FamilyCase<"tokens">["run"]>[0];
type CaseResult = Awaited<ReturnType<FamilyCase<"tokens">["run"]>>;

async function runMovableClockQuota(family: TokensFamily): Promise<CaseResult> {
  const open = needOwnerEvidence(
    family.openOwnerLifecycleMovableClock,
    reason.control(
      "tokens.openOwnerLifecycleMovableClock",
      unavailableMember(
        family,
        "openOwnerLifecycleMovableClock",
        "The target offers no throwaway server whose clock is moved inside its own process."
      )
    )
  );
  const realWait = OWNER_LIFECYCLE_AUTHORITY_CASES.find((c) => c.caseId === REAL_WAIT_CASE);
  if (!realWait) {
    throw new Error(`The real-wait case ${REAL_WAIT_CASE} is missing.`);
  }
  let control = "preload";
  const verdict = await realWait.run({
    ...family,
    openOwnerLifecycle: async (options) => {
      const { fixture, shortTokens } = await openForQuota(open, options);
      ({ control } = fixture.movableClock);
      return shortTokens ? { ...fixture, advanceTo: needsLongTokens } : fixture;
    },
  });
  // The label is the one the isolated-control cases carry (lifecycle-durability.ts); its fields are shared by both shapes.
  return labelHistoryLossVerdict(
    movedClockWording(verdict) as unknown as CaseVerdict,
    `movable clock (${control}); measured with the server's clock moved forward, the real one-hour wait is a separate confirmation run`
  ) as unknown as CaseResult;
}

type OpenMovable = NonNullable<TokensFamily["openOwnerLifecycleMovableClock"]>;

/**
 * The long access tokens matter only where the AS limits queries, because only then does the case go on to the next
 * interval. A product with no setting for them is opened as it is: whether it limits queries at all is asked first.
 */
async function openForQuota(open: OpenMovable, options: Parameters<OpenMovable>[0]) {
  try {
    return { fixture: await open(options), shortTokens: false };
  } catch (error) {
    if (error instanceof CaseChannelError && error.publicCode === "restart-configuration-refused") {
      return { fixture: await open(), shortTokens: true };
    }
    throw error;
  }
}

function needsLongTokens(): never {
  throw stop.control("configuration.lifetimes.accessToken", "An access-token lifetime longer than the advertised retry interval, to query the same grants again after it");
}

/** The real-wait case says no clock moved; here the server's clock was moved forward inside its process. */
function movedClockWording(verdict: CaseResult): CaseResult {
  return JSON.parse(
    JSON.stringify(verdict).replaceAll(
      "after a real wait with no clock moved",
      "after the server's clock was moved forward inside its own process, with no restart"
    )
  ) as CaseResult;
}

export const OWNER_QUOTA_MOVABLE_CLOCK_CASES: readonly FamilyCase<"tokens">[] = [movableClockQuotaCase()];
