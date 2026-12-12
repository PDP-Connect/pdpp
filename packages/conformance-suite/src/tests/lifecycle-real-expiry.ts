// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { notRun } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { matches, time } from "./lifecycle-case.ts";
import { longestRealWaitSeconds } from "./real-lifetime.ts";

/**
 * Real, short grant lifetimes for the cases that watch a grant end. The suite asks the ordinary issuance
 * route for a grant ending `lifetimeMs` from now, reads the ending the product answered, and then waits on
 * the real clock. `marginMs` is the distance each judgement keeps from the ending: a "before" read is made
 * at least that long before it, an "after" read at least that long after it. Unit tests shorten both because
 * the stand-in has no network latency; a real run keeps the defaults.
 */
export const realExpiry = { lifetimeMs: 20_000, marginMs: 2000 };

/**
 * The client the kit registers with a short grant lifetime (about 20 real seconds, conformance vana-target.sh). The
 * ordinary client's grants last a year, and a product may answer a short request on it with the year, so the short
 * grant is issued on this client. Its observed ending, not the requested one, is the deadline.
 */
export const REAL_EXPIRY_CLIENT = "lifecycle_expiry";

/** The longest short lifetime a case may ask for: the request, not the product, chooses this ending. */
const LONGEST_REQUEST_MS = 600_000;

export const sleepUntil = (instant: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, instant - Date.now())));

export interface ShortGrant {
  /** The ending the product answered for the issued grant, in epoch milliseconds. */
  readonly deadline: number;
  readonly grant: LifecycleGrantFixture;
}

/**
 * Issue a grant through the ordinary request with a short real expiry and return the ending the product
 * answered. Returns a Not run verdict when the deployment issued nothing, or answered an ending that is not
 * ahead of the request or is farther away than a short request allows (the deployment ignored the request).
 */
export async function issueShortGrant(
  fixture: LifecycleFixture,
  options: Omit<Parameters<LifecycleFixture["issue"]>[0], "expiresAt"> = {},
  lifetimeMs: number = realExpiry.lifetimeMs
): Promise<ShortGrant | CaseVerdict> {
  const requestedAt = Date.now();
  const grant = await fixture.issue({
    client: REAL_EXPIRY_CLIENT,
    ...options,
    expiresAt: requestedAt + lifetimeMs,
  });
  if (!grant) {
    return notRun(reason.fixture("short-lived-grant", "No grant with a short real expiry was issued."));
  }
  // The deciding ending is the one in the product's issuance answer, not the one the case asked for.
  const answered = time((grant.issuedGrant as { readonly expires_at?: unknown } | undefined)?.expires_at);
  const deadline = Number.isFinite(answered) ? answered : grant.expiresAt;
  if (
    !Number.isFinite(deadline) ||
    deadline <= requestedAt ||
    deadline - requestedAt > LONGEST_REQUEST_MS ||
    grant.expiresAt !== deadline
  ) {
    return notRun(
      reason.fixture(
        "short-lived-grant",
        "The issuance answer did not carry a short ending ahead of the request, so no real ending can be watched."
      )
    );
  }
  return { grant, deadline };
}

export const isShortGrant = <G extends ShortGrant>(value: G | CaseVerdict): value is G => "deadline" in value;

export interface RestartSizedGrant extends ShortGrant {
  /** One measured restart of the product (a declared snapshot: stop, copy, start), in milliseconds. */
  readonly restartMs: number;
}

/**
 * Issue a short grant that outlasts `restarts` restarts of the product before its ending. The time a restart takes is
 * the product's start-up, which Core does not bound, so the case times one declared snapshot first and asks for a grant
 * that ends that many restarts plus the ordinary short lifetime from now. The grant still ends on the real clock and
 * the case still reads after the ending; only the distance to the ending follows the measured start-up. A lifetime
 * beyond the longest short request is Not run with the measured restart named.
 */
export async function issueGrantOutlastingRestarts(
  fixture: LifecycleFixture,
  restarts: number,
  snapshot: () => Promise<unknown>
): Promise<RestartSizedGrant | CaseVerdict> {
  const startedAt = Date.now();
  await snapshot();
  const restartMs = Date.now() - startedAt;
  const lifetimeMs = restarts * restartMs + realExpiry.lifetimeMs;
  if (lifetimeMs > LONGEST_REQUEST_MS) {
    return tooSlowForShortGrant(restartMs);
  }
  const issued = await issueShortGrant(fixture, {}, lifetimeMs);
  return isShortGrant(issued) ? { ...issued, restartMs } : issued;
}

/** True while there is still `marginMs` left before the ending, so a read now is a read before expiry. */
export const beforeEnding = (deadline: number): boolean => Date.now() <= deadline - realExpiry.marginMs;

export const tooSlowForShortGrant = (restartMs?: number): CaseVerdict =>
  notRun(
    reason.fixture(
      "short-lived-grant-window",
      restartMs === undefined
        ? "The arrangement took longer than the short grant lifetime, so no read could be made before its ending."
        : `The arrangement took longer than the short grant lifetime, so no read could be made before its ending. One measured restart of the product took ${restartMs} ms.`
    )
  );

/** Wait on the real clock until `marginMs` past the ending. */
export const waitPastEnding = (deadline: number): Promise<void> => sleepUntil(deadline + realExpiry.marginMs);

/**
 * The product states an access token's ending in whole seconds: the token's `exp` is a NumericDate, an integer. A
 * token issued with a grant that ends at a millisecond instant therefore ends up to one second before its grant. This
 * is the only slack the suite allows, and it applies only to a bound that came from such an integer-second wire value.
 * Every other comparison stays exact.
 */
export const WIRE_SECOND_SLACK_MS = 1000;

export const tokenOutlivesGrant = (tokenExpiresAt: number, grantEnding: number): boolean =>
  tokenExpiresAt + WIRE_SECOND_SLACK_MS >= grantEnding;

/**
 * True when a product-recorded instant lies inside the window of the request that produced it: from the moment the
 * request was sent to the moment its response was received. Both ends are inclusive, and no slack is allowed.
 */
export const recordedWithinRequest = (recorded: number, sentAt: number, receivedAt: number): boolean =>
  Number.isFinite(recorded) && recorded >= sentAt && recorded <= receivedAt;

/**
 * True when `answer` shows a grant ended by the request sent at `sentAt` and answered at `receivedAt`: the answer's own
 * ended_at lies inside that request window (no slack) and the answer matches the given state with that ending.
 */
export function endedWithinRequest(
  answer: Readonly<Record<string, unknown>>,
  readState: string,
  heldData: "permitted" | "erase",
  sentAt: number,
  receivedAt: number
): boolean {
  const endedAt = time(answer.ended_at);
  return recordedWithinRequest(endedAt, sentAt, receivedAt) && matches(answer, readState, heldData, endedAt);
}

/**
 * Start a case on the product's own clock. The product is never moved: a time that is already now needs no wait, and the
 * deployment answers with the times it records on its real clock. A stand-in that keeps a virtual clock follows the wall
 * clock from here on, as a deployed server's clock does.
 */
export const startOnRealClock = (fixture: LifecycleFixture): Promise<void> => fixture.advanceTo(Date.now());

/**
 * The longest real wait a case makes for one ending (Ruling A: a declared lifetime of 30 minutes or less). A run that
 * sets PDPP_CONFORMANCE_MAX_REAL_WAIT_SECONDS above that raises it to the same setting.
 */
export const longestCaseWaitMs = (env: Readonly<Record<string, string | undefined>> = process.env): number =>
  Math.max(30 * 60_000, longestRealWaitSeconds(env) * 1000);
