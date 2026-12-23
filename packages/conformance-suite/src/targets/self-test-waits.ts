// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The real-time waits of the bundled self-test, shortened. The self-test's subjects are the suite's own stand-ins, which
// answer on loopback in microseconds and state their lifetimes themselves, so the lifetimes and margins a real product
// needs buy nothing here. Each setting below is one the suite already exposes for a stand-in with short lifetimes (the
// unit tests set the same values). No case changes: each still waits past the ending its subject answered, and a run
// against a real product keeps the defaults.

import type { DeploymentLifetimes, LifecycleDeployment } from "../harness/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../harness/standins/lifecycle-deployment.ts";
import { realExpiry } from "../tests/lifecycle-real-expiry.ts";
import { cacheLapse } from "../tests/resource-family-separated.ts";

/** Seconds the resource stand-in caches a positive introspection answer under the short waits (a real product may cache up to 60). */
export const SHORT_CACHE_SECONDS = 1;
/** Seconds the stand-in's short grants last for the cases that read `PDPP_CONFORMANCE_SHORT_GRANT_SECONDS`. */
const SHORT_GRANT_SECONDS = "4";

/**
 * Set the suite's wait settings for the self-test: grants that end 3.2 s ahead with a 0.6 s margin, a cache wait that
 * clears the stand-in's 1 s cache, and 4 s grants for the token-family expiry case. A value already set in the environment wins.
 */
export function useShortSelfTestWaits(): void {
  realExpiry.lifetimeMs = 3200;
  realExpiry.marginMs = 600;
  cacheLapse.seconds = SHORT_CACHE_SECONDS + 0.5;
  process.env.PDPP_CONFORMANCE_SHORT_GRANT_SECONDS ??= SHORT_GRANT_SECONDS;
}

/** Seconds of the short real lifetimes below. The suite will not wait on a shorter one (twice its 2 s margin). */
const SHORT_LIFETIME_SECONDS = 4;

/**
 * The cases that wait a real lifetime out and cannot be decided on the lifecycle stand-in's moved clock. The stand-in
 * starts for each of these, and no other case, with the short lifetime it needs; the rest of the run keeps the virtual clock.
 */
const REAL_TIME_LIFETIMES: Readonly<Record<string, DeploymentLifetimes>> = {
  "AS-10/first-single-use-read-window-closes-at-expiry": { accessTokenSeconds: SHORT_LIFETIME_SECONDS },
  "RS-3/D1a-positive-cache-never-outlives-token-exp": { accessTokenSeconds: SHORT_LIFETIME_SECONDS },
  "RS-3/D1a-positive-cache-expires-by-sixty-seconds": { positiveCacheSeconds: SHORT_LIFETIME_SECONDS },
};

/**
 * The deployments this module built. Membership is the only thing that makes a deployment the self-test's own, and no
 * export adds an object to it, so a deployment a product adapter supplies can never be in it.
 */
const OWN_DEPLOYMENTS = new WeakSet<object>();

/** The self-test's lifecycle stand-in, recorded as the suite's own. */
export function createSelfTestLifecycleDeployment(): LifecycleDeployment {
  const deployment = createLifecycleDeployment();
  OWN_DEPLOYMENTS.add(deployment);
  return deployment;
}

/**
 * The short real lifetimes to start `deployment` with for one case: only for a deployment built by
 * `createSelfTestLifecycleDeployment`, and only for the cases above. Any other deployment gets none.
 */
export function selfTestLifetimesFor(deployment: object, caseId: string): DeploymentLifetimes | undefined {
  return OWN_DEPLOYMENTS.has(deployment) ? REAL_TIME_LIFETIMES[caseId] : undefined;
}
