// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { waitForCaseWallClock } from "../harness/case-time-limit.ts";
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
export const realExpiry = { lifetimeMs: 45_000, marginMs: 2000 };

/**
 * The client the kit registers with a short grant lifetime (about 45 real seconds, so a product whose owner approves on slow real pages still has time to read; the caller's kit sets it for the `lifecycle_expiry` client). The
 * ordinary client's grants last a year, and a product may answer a short request on it with the year, so the short
 * grant is issued on this client. Its observed ending, not the requested one, is the deadline.
 */
export const REAL_EXPIRY_CLIENT = "lifecycle_expiry";

/** The longest short lifetime a case may ask for: the request, not the product, chooses this ending. */
const LONGEST_REQUEST_MS = 600_000;

export const sleepUntil = (instant: number): Promise<void> =>
  waitForCaseWallClock(Math.max(0, instant - Date.now()));

export interface ShortGrant {
  readonly grant: LifecycleGrantFixture;
  /** The ending the product answered for the issued grant, in epoch milliseconds. */
  readonly deadline: number;
}

/**
 * Issue a grant through the ordinary request with a short real expiry and return the ending the product
 * answered. Returns a Not run verdict when the deployment issued nothing, or answered an ending that is not
 * ahead of the request or is farther away than a short request allows (the deployment ignored the request).
 */
export async function issueShortGrant(
  fixture: LifecycleFixture,
  options: Omit<Parameters<LifecycleFixture["issue"]>[0], "expiresAt"> = {}
): Promise<ShortGrant | CaseVerdict> {
  const requestedAt = Date.now();
  const grant = await fixture.issue({
    client: REAL_EXPIRY_CLIENT,
    ...options,
    expiresAt: requestedAt + realExpiry.lifetimeMs,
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

export const isShortGrant = (value: ShortGrant | CaseVerdict): value is ShortGrant => "deadline" in value;

/** True while there is still `marginMs` left before the ending, so a read now is a read before expiry. */
export const beforeEnding = (deadline: number): boolean => Date.now() <= deadline - realExpiry.marginMs;

export const tooSlowForShortGrant = (): CaseVerdict =>
  notRun(
    reason.fixture(
      "short-lived-grant-window",
      "The arrangement took longer than the short grant lifetime, so no read could be made before its ending."
    )
  );

/** Wait on the real clock until `marginMs` past the ending. */
export const waitPastEnding = (deadline: number): Promise<void> => sleepUntil(deadline + realExpiry.marginMs);

/**
 * The product states an access token's ending in whole seconds: the token's `exp` is a NumericDate, an integer. A
 * token issued with a grant that ends at a millisecond instant therefore ends up to one second before its grant. This
 * slack applies only to a bound that came from such an integer-second wire value.
 */
export const WIRE_SECOND_SLACK_MS = 1000;

export const tokenOutlivesGrant = (tokenExpiresAt: number, grantEnding: number): boolean =>
  tokenExpiresAt + WIRE_SECOND_SLACK_MS >= grantEnding;

/**
 * How far the product's clock may be from the suite's. Core does not ask for equal clocks, and RFC 3339 lets a product
 * write whole seconds, so an instant the product recorded is never compared exactly with an instant of the suite. Two
 * instants of the product itself are compared exactly. A case that tells two events apart by the suite's clock keeps
 * them further apart than this (REAL_HOUR).
 */
export const CLOCK_SLACK_MS = 2000;

/**
 * True when a product-recorded instant lies inside the window of the request that produced it: from the moment the
 * request was sent to the moment its response was received, both ends widened by the clock difference allowed.
 */
export const recordedWithinRequest = (
  recorded: number,
  sentAt: number,
  receivedAt: number,
  slack = CLOCK_SLACK_MS
): boolean => Number.isFinite(recorded) && recorded >= sentAt - slack && recorded <= receivedAt + slack;

/**
 * True when `answer` shows a grant ended by the request sent at `sentAt` and answered at `receivedAt`: the answer's own
 * ended_at lies inside that request window and the answer matches the given state with that ending.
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
