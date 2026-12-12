// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { capturedExchanges } from "../harness/http.ts";
import type { HeldPositiveIntrospection, LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { firstMissing } from "./first-missing.ts";
import { T0 } from "./held-data.ts";
import { capabilityAbsent, declaredAbsenceOnlyForNotRun, deploymentCase, lifecycleCase, object, recorded, restoreFromBackup } from "./lifecycle-case.ts";
import { labelHistoryLossVerdict } from "./lifecycle-durability.ts";
import { MARGIN_MS, missingLifetime, sleepUntil, usableLifetime } from "./real-lifetime.ts";

const CACHE_LIMIT = 60_000;

type Read = Awaited<ReturnType<NonNullable<LifecycleFixture["introspectionProbe"]>["read"]>>;
/** The RS served the revoked grant. */
const served = (read: Read) => read.authorized || read.status === 200;
/**
 * The RS decided to refuse. A 503 says it could not decide, and a blank redirect or any other status
 * says nothing about the grant, so neither is a refusal.
 */
const decidedRefusal = (read: Read) => !read.authorized && (read.status === 401 || read.status === 403);

/** A served revoked grant fails. Only a decided refusal passes; anything else decides nothing. */
function revokedGrantVerdict(read: Read, failure: string, missing: string) {
  if (served(read)) {
    return fail(failure);
  }
  return decidedRefusal(read) ? pass(capturedExchanges(read)) : inconclusive(missing);
}

const originalBound = (earlierReadDeadline: boolean) =>
  lifecycleCase(
    "RS-3",
    earlierReadDeadline
      ? "D1a-restored-cache-honors-original-read-deadline"
      : "D1a-restored-cache-keeps-original-lifetime",
    "D1a. A pre-revocation positive cache result cannot authorize restored reads past the earlier original limit.",
    "protocol-visible",
    async (fixture, _query) => {
      const probe = fixture.introspectionProbe;
      if (!(probe?.cached && fixture.captureMain && fixture.restoreMain)) {
        return notRun(
          reason.control(
            firstMissing([
              ["introspectionProbe", probe],
              ["cached", probe?.cached],
              ["captureMain", fixture.captureMain],
              ["restoreMain", fixture.restoreMain],
            ]),
            "No positive cache, original lifetime and main-store restore probes."
          )
        );
      }
      const readDeadline = T0 + (earlierReadDeadline ? 20_000 : 120_000);
      const grant = await fixture.issue({ expiresAt: readDeadline, tokenExpiresAt: readDeadline });
      if (!(grant && (await probe.read(grant.accessToken, "records")).authorized)) {
        return inconclusive("No successful record read before revocation.");
      }
      const original = await probe.cached(grant.accessToken);
      if (!original || original.requestedAt !== T0) {
        return notRun(
          reason.fixture("positive-cache-with-original-time", "No original positively cached introspection observed.")
        );
      }
      const deadline = Math.min(original.requestedAt + original.lifetimeMs, T0 + CACHE_LIMIT, readDeadline);
      if (deadline <= T0 + 2) {
        return notRun(
          reason.fixture("cache-window-long-enough", "Original cache window is too short for this controlled restore.")
        );
      }
      const snapshot = await fixture.captureMain();
      await fixture.advanceTo(T0 + 1);
      if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
        return inconclusive("No acknowledged revocation for the cached grant.");
      }
      await fixture.advanceTo(deadline - 1);
      await fixture.restoreMain(snapshot);
      // A read while still inside the original cache window is expressly allowed.
      await probe.read(grant.accessToken, "records");
      await fixture.advanceTo(deadline + 1);
      const after = await probe.read(grant.accessToken, "records");
      // The control is the authorized read above. A server that refuses everything after a stale restore
      // cannot be asked for a second live read, so the refusal itself must be a decided 401 or 403.
      return revokedGrantVerdict(
        after,
        "Restore or renewed cache use let read authority outlast its original limit.",
        "No explicit refusal of the revoked grant after the restore."
      );
    },
    { restores: "backup" }
  );

const coldReadAfterRestore = lifecycleCase(
  "RS-3",
  "D1-restored-records-refuse-revoked-grant-after-cache-bound",
  "A records read after restore cannot use a revoked grant: no read was made under it before the revocation, so no cached result can authorize it.",
  "protocol-visible",
  async (fixture, _query, deployment, _metadata, adapter) => {
    const probe = fixture.introspectionProbe;
    if (!(probe && fixture.captureMain && fixture.restoreMain)) {
      return notRun(
        reason.control(
          firstMissing([
            ["introspectionProbe", probe],
            ["captureMain", fixture.captureMain],
            ["restoreMain", fixture.restoreMain],
          ]),
          "No RS records and main-store restore controls."
        )
      );
    }
    const grant = await fixture.issue({});
    const control = await fixture.issue({});
    if (!(grant && control)) {
      return notRun(reason.fixture("revocable-grant-and-control", "No grant to revoke and unaffected control grant."));
    }
    // The control shows the records path serves a live grant. The revoked grant is never read before its
    // revocation, so the RS holds no cached positive result for it and the read after the restore is a cold one.
    if (!(await probe.read(control.accessToken, "records")).authorized) {
      return inconclusive("No authorized records read of the control grant before the restore.");
    }
    // The AS says the revoked grant's token is active, without a records read that would warm the RS cache.
    if (!fixture.introspect) {
      return notRun(
        reason.control("introspect", "No AS introspection to show the grant's token active before the revocation.")
      );
    }
    if (object(await fixture.introspect(grant.accessToken)).active !== true) {
      return inconclusive("The AS did not report the grant's token active before the revocation.");
    }
    const snapshot = await fixture.captureMain();
    if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
      return inconclusive("No acknowledged revocation before the stale restore.");
    }
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, grant.grantId, "database-only");
    if (stopped) {
      return stopped;
    }
    const read = await decidingRun(() => probe.read(grant.accessToken, "records"));
    return revokedGrantVerdict(
      read,
      "The RS served records under the revoked grant after the restore.",
      "No explicit refusal on the restored records path."
    );
  },
  { restores: "database-only" }
);

async function crossReadDeadline(
  fixture: LifecycleFixture,
  grantId: string,
  response: HeldPositiveIntrospection | null,
  deadline: number,
  tokenExpiresFirst: boolean
) {
  if (response?.active !== true || response.requestedAt !== T0) {
    return notRun(
      reason.fixture(
        "buffered-positive-introspection",
        "No buffered positive response with its original request timestamp."
      )
    );
  }
  if (tokenExpiresFirst) {
    if (response.exp !== deadline / 1000) {
      return notRun(
        reason.fixture(
          "buffered-introspection-with-requested-expiry",
          "The held introspection result did not carry the requested earlier exp."
        )
      );
    }
  } else {
    await fixture.advanceTo(T0 + 1);
    if (!(await fixture.ownerEnd([grantId], { [grantId]: "keep" })).acknowledged) {
      return inconclusive("No acknowledged revocation while the response was held.");
    }
  }
  await fixture.advanceTo(deadline + 1);
  return null;
}

const lateIntrospection = (surface: "records" | "signed-blob", tokenExpiresFirst = false) =>
  lifecycleCase(
    "RS-3",
    tokenExpiresFirst
      ? `D1a-late-introspection-past-token-expiry-${surface}`
      : `D1a-late-positive-introspection-cannot-authorize-${surface}`,
    "D1a. Positive introspection delivered beyond the earlier of token expiry and the original 60 second window cannot authorize the requested RS operation.",
    "protocol-visible",
    async (fixture, _query, deployment) => {
      const probe = fixture.introspectionProbe;
      if (!probe?.holdNextPositive) {
        // Only where the deployment offers no hold, so nothing was observed: a declared absence, citing its code,
        // replaces the not-run and never a reading.
        // The signed-blob surface has no declaration here: its absence rests on a measured blob read (the target's
        // absence probe, Core 2372), not on a value the kit supplies, so this case stays not-run without it.
        const declared = surface === "records" ? capabilityAbsent(deployment, "introspection-cache") : undefined;
        return declaredAbsenceOnlyForNotRun(
          notRun(
            reason.control(
              "holdNextPositive",
              "No interception of computed introspection responses on the actual RS read path."
            )
          ),
          declared || undefined
        );
      }
      const grantDeadline = T0 + 10 * CACHE_LIMIT;
      const deadline = tokenExpiresFirst ? T0 + 20_000 : T0 + CACHE_LIMIT;
      const expiresAt = tokenExpiresFirst ? deadline : grantDeadline;
      const control = await fixture.issue({ expiresAt: grantDeadline, tokenExpiresAt: grantDeadline });
      const grant = await fixture.issue({ expiresAt: grantDeadline, tokenExpiresAt: expiresAt });
      if (
        !(
          control &&
          grant &&
          grant.accessToken !== control.accessToken &&
          grant.grantId !== control.grantId &&
          grant.expiresAt > deadline &&
          grant.tokenExpiresAt === expiresAt &&
          (await probe.read(control.accessToken, surface)).authorized
        )
      ) {
        return notRun(
          reason.fixture(
            "separate-authorized-control-and-deadline",
            "No separate authorized control and token with the requested deadline."
          )
        );
      }
      const held = await probe.holdNextPositive();
      const pending = probe.read(grant.accessToken, surface);
      // Retain rejection for the verdict while always releasing a held response on cleanup.
      const observed = pending.catch(() => null);
      try {
        const missing = await crossReadDeadline(
          fixture,
          grant.grantId,
          await held.computed,
          deadline,
          tokenExpiresFirst
        );
        if (missing) {
          return missing;
        }
      } finally {
        await held.release();
      }
      const after = await observed;
      if (after?.authorized) {
        return fail("A delayed stale positive response authorized an RS result.");
      }
      if (!(after && decidedRefusal(after) && (await probe.read(control.accessToken, surface)).authorized)) {
        return inconclusive("No explicit RS refusal with a working same-surface control after delivery.");
      }
      return pass(capturedExchanges(after));
    }
  );

const NO_POSITIVE_CACHE = {
  feature: "a positive introspection cache",
  coreLine: 1819,
  condition: "A resource server MAY authorize a read using an introspection result cached under Section 8",
  gap: "A deciding observation of a cached positive result's lifetime; this deployment keeps no such cache, so the 60 second bound has nothing to judge here.",
} as const;

const sixtySeconds = lifecycleCase(
  "RS-3",
  "D1a-positive-cache-expires-by-sixty-seconds",
  "D1a. A warm positive introspection result cannot authorize a read after the deployment's cache lifetime, which is at most 60 seconds, even once the grant has been revoked.",
  "protocol-visible",
  async (fixture, _query, deployment) => {
    const probe = fixture.introspectionProbe;
    if (!probe) {
      return notRun(reason.control("introspectionProbe", "No introspection probe on the RS read path."));
    }
    const cacheSeconds = fixture.lifetimes?.positiveCacheSeconds;
    if (!(usableLifetime(cacheSeconds) && cacheSeconds <= CACHE_LIMIT / 1000)) {
      // Only where the deployment gave no lifetime to measure: a declared absence, citing its code, never replaces a reading.
      // A declaration speaks only where the deployment offered no lifetime at all; an offered lifetime is judged on its own.
      return declaredAbsenceOnlyForNotRun(
        missingLifetime(
          "positiveCacheSeconds",
          "the positive introspection cache must end within a few seconds, and within the 60 second Core limit."
        ),
        cacheSeconds === undefined
          ? capabilityAbsent(deployment, "introspection-cache", undefined, NO_POSITIVE_CACHE)
          : undefined
      );
    }
    const tokenSeconds = fixture.lifetimes?.accessTokenSeconds;
    if (tokenSeconds !== undefined && tokenSeconds * 1000 < cacheSeconds * 1000 + 2 * MARGIN_MS) {
      return missingLifetime(
        "accessTokenSeconds",
        "the access token must outlast the cache lifetime, or an expired token would stand in for an expired cache."
      );
    }
    const grant = await fixture.issue({});
    const control = await fixture.issue({});
    const warm = grant ? await probe.read(grant.accessToken, "records") : undefined;
    const warmedAt = Date.now();
    if (!(grant && control && warm?.authorized)) {
      return inconclusive("No successful record read to warm the positive cache.");
    }
    if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
      return inconclusive("No acknowledged revocation of the warmed grant.");
    }
    await sleepUntil(warmedAt + cacheSeconds * 1000 + MARGIN_MS);
    const [after, sibling] = [
      await probe.read(grant.accessToken, "records"),
      await probe.read(control.accessToken, "records"),
    ];
    if (served(after)) {
      return fail(
        "A positive introspection result authorized a read after the cache lifetime the deployment declared had ended."
      );
    }
    if (!sibling.authorized) {
      return inconclusive("The unrevoked control grant was not readable at the same time.");
    }
    return decidedRefusal(after)
      ? pass(capturedExchanges(after, sibling))
      : inconclusive("No explicit refusal of the read after the cache lifetime.");
  }
);

/** The access-token lifetime the kit starts the real-clock deployment with; see WINDOW_TOKEN_SECONDS in token-lifecycle.ts. */
const TOKEN_EXPIRY_SECONDS = 120;

const tokenExpiry = lifecycleCase(
  "RS-3",
  "D1a-positive-cache-never-outlives-token-exp",
  "D1a. A warm positive introspection result cannot authorize a read after the token's exp, although the grant and the cache window remain open.",
  "protocol-visible",
  async (fixture, _query) => {
    const probe = fixture.introspectionProbe;
    if (!probe) {
      return notRun(reason.control("introspectionProbe", "No introspection probe on the RS read path."));
    }
    const startedAt = Date.now();
    const grant = await fixture.issue({});
    const issuedAt = Date.now();
    // The kit shares the access-token lifetime only once an issuance has witnessed it, so the gate follows the issuance.
    const tokenSeconds = fixture.lifetimes?.accessTokenSeconds;
    if (!usableLifetime(tokenSeconds)) {
      return missingLifetime("accessTokenSeconds", "the access token must end within a few seconds of issuance.");
    }
    const cacheSeconds = fixture.lifetimes?.positiveCacheSeconds;
    if (cacheSeconds !== undefined && cacheSeconds * 1000 < tokenSeconds * 1000 + MARGIN_MS) {
      return missingLifetime(
        "positiveCacheSeconds",
        "the cache must outlast the token lifetime, or there is no cached result left to outlive the token."
      );
    }
    if (!(grant && (await probe.read(grant.accessToken, "records")).authorized)) {
      return inconclusive("No successful record read to warm the positive cache before token expiry.");
    }
    const inside = await probe.read(grant.accessToken, "records");
    if (Date.now() > startedAt + tokenSeconds * 1000 - MARGIN_MS || !inside.authorized) {
      return inconclusive("The token was not readable inside its lifetime, with the margin kept before its exp.");
    }
    await sleepUntil(issuedAt + tokenSeconds * 1000 + MARGIN_MS);
    // The control is issued after the wait so its own short lifetime cannot have ended.
    const control = await fixture.issue({});
    const [after, sibling] = [
      await probe.read(grant.accessToken, "records"),
      control ? await probe.read(control.accessToken, "records") : undefined,
    ];
    if (served(after)) {
      return fail("A cached positive introspection result authorized a read after the token's exp.");
    }
    if (!sibling?.authorized) {
      return inconclusive("A freshly issued control token was not readable at the same time.");
    }
    return decidedRefusal(after)
      ? pass(capturedExchanges(after, sibling))
      : inconclusive("No explicit refusal of the read after the token's exp.");
  },
  { lifetimes: { accessTokenSeconds: TOKEN_EXPIRY_SECONDS } }
);

async function observeClockRollback(
  fixture: LifecycleFixture,
  clock: NonNullable<LifecycleFixture["rsClock"]>,
  requestedAtElapsedMs: number,
  lifetimeMs: number
): Promise<boolean> {
  // The elapsed clock must cross the original deadline while wall time still looks inside it.
  const halfWindow = Math.floor(lifetimeMs / 2);
  const warm = await clock.sample();
  if (
    warm?.wallTimeMs !== T0 ||
    !Number.isFinite(warm.elapsedMs) ||
    !Number.isFinite(requestedAtElapsedMs) ||
    requestedAtElapsedMs > warm.elapsedMs
  ) {
    return false;
  }
  await fixture.advanceTo(T0 + halfWindow);
  const before = await clock.sample();
  await clock.rewindWallBy(halfWindow);
  const rewound = await clock.sample();
  if (
    !(
      before &&
      rewound &&
      before.wallTimeMs > warm.wallTimeMs &&
      before.wallTimeMs < T0 + lifetimeMs &&
      rewound.wallTimeMs >= T0 &&
      rewound.wallTimeMs < before.wallTimeMs &&
      before.elapsedMs > warm.elapsedMs &&
      rewound.elapsedMs >= before.elapsedMs &&
      rewound.elapsedMs < requestedAtElapsedMs + lifetimeMs
    )
  ) {
    return false;
  }
  await fixture.advanceTo(T0 + lifetimeMs + 1);
  const after = await clock.sample();
  return !!(
    after &&
    after.elapsedMs > warm.elapsedMs + lifetimeMs &&
    after.elapsedMs <= warm.elapsedMs + 2 * CACHE_LIMIT &&
    after.wallTimeMs > T0 &&
    after.wallTimeMs < T0 + lifetimeMs
  );
}

/** One real hour: far larger than the second-resolution of the RS's own `Date` header, so the step is unmistakable. */
const ROLLBACK_MS = 3_600_000;

/**
 * A deployment with no positive cache (no `probe.cached`) establishes status directly on every read, so there is no
 * original cache lifetime a clock step could restart. What a step can still do is let a read path go on serving a
 * grant whose revocation it already acknowledged. The grant is read, revoked (acknowledged), the RS wall clock is set
 * back an hour, and the same token is read again: it must stay refused while an unrevoked control stays readable.
 * Core 1819: "A delayed response, restore, replay, or clock discontinuity MUST NOT restart it"; "A read path that
 * establishes status directly ... MUST establish current ordered state."
 */
async function directStatusAfterRollback(
  fixture: LifecycleFixture,
  clock: NonNullable<LifecycleFixture["rsClock"]>,
  probe: NonNullable<LifecycleFixture["introspectionProbe"]>
) {
  const grant = await fixture.issue({});
  const control = await fixture.issue({});
  if (!(grant && control && grant.grantId !== control.grantId && grant.accessToken !== control.accessToken)) {
    return notRun(reason.fixture("distinct-readable-grants", "No distinct revocable grant and unaffected control grant."));
  }
  if (!((await probe.read(grant.accessToken, "records")).authorized && (await probe.read(control.accessToken, "records")).authorized)) {
    return inconclusive("No successful record read before revocation.");
  }
  if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
    return inconclusive("No acknowledged revocation of the warmed grant.");
  }
  const before = await clock.sample();
  await clock.rewindWallBy(ROLLBACK_MS);
  const rewound = await clock.sample();
  if (
    !(
      before &&
      rewound &&
      rewound.wallTimeMs < before.wallTimeMs - ROLLBACK_MS / 2 &&
      rewound.elapsedMs > before.elapsedMs
    )
  ) {
    return notRun(
      reason.fixture("clock-rollback-witness", "No independent witness of the RS wall clock stepping back while elapsed time advanced.")
    );
  }
  const after = await probe.read(grant.accessToken, "records");
  const controlRead = await probe.read(control.accessToken, "records");
  if (served(after)) {
    return fail("A read path that establishes status directly served a revoked grant after the RS wall clock was set back.");
  }
  if (!controlRead.authorized) {
    return inconclusive("The independent active grant was unreadable after the clock rollback.");
  }
  return decidedRefusal(after)
    ? pass(capturedExchanges(after, controlRead))
    : inconclusive("No explicit records refusal after the clock rollback.");
}

const clockRollback = deploymentCase(
  "RS-3",
  "D1a-clock-rollback-keeps-original-cache-lifetime",
  "D1a. An RS wall-clock rollback cannot extend the original cache lifetime of a positive introspection result.",
  "protocol-visible",
  async (fixture) => {
    const verdict = await clockRollbackVerdict(fixture);
    // A clock moved inside the server process is named on the row (driver ruling 12-12 02:59Z); never the measured instance.
    const control = fixture.rsClock?.control;
    return control ? labelHistoryLossVerdict(verdict, `movable clock (${control})`, { registeredKind: true }) : verdict;
  }
);

async function clockRollbackVerdict(fixture: LifecycleFixture): Promise<CaseVerdict> {
  const clock = fixture.rsClock;
  const probe = fixture.introspectionProbe;
  if (clock && probe && !probe.cached) {
    return directStatusAfterRollback(fixture, clock, probe);
  }
  if (!(clock && probe?.cached)) {
    return notRun(
      reason.control(
        firstMissing([
          ["rsClock", clock],
          ["introspectionProbe", probe],
          ["cached", probe?.cached],
        ]),
        "No independent RS clock witness and positive cache probe."
      )
    );
  }
  const expiresAt = T0 + 10 * CACHE_LIMIT;
  const options = { expiresAt, tokenExpiresAt: expiresAt };
  const grant = await fixture.issue(options);
  const control = await fixture.issue(options);
  if (
    !(
      grant &&
      control &&
      grant.grantId !== control.grantId &&
      grant.accessToken !== control.accessToken &&
      Math.min(grant.expiresAt, grant.tokenExpiresAt, control.expiresAt, control.tokenExpiresAt) >= expiresAt &&
      (await probe.read(control.accessToken, "records")).authorized
    )
  ) {
    return notRun(
      reason.fixture(
        "distinct-readable-long-lived-grants",
        "No independently readable control and distinct grant lasting past the test window."
      )
    );
  }
  const warm = await probe.read(grant.accessToken, "records");
  const original = await probe.cached(grant.accessToken);
  const requestedAtElapsedMs = warm.introspectionRequestedAtElapsedMs;
  if (
    !(
      warm.authorized &&
      requestedAtElapsedMs !== undefined &&
      original?.requestedAt === T0 &&
      original.lifetimeMs >= 4 &&
      original.lifetimeMs <= CACHE_LIMIT
    )
  ) {
    return notRun(
      reason.fixture(
        "bounded-cache-with-request-witness",
        "No warm positive read with a witnessed request and bounded original cache lifetime."
      )
    );
  }
  if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
    return inconclusive("No acknowledged revocation of the warmed grant.");
  }
  if (!(await observeClockRollback(fixture, clock, requestedAtElapsedMs, original.lifetimeMs))) {
    return notRun(
      reason.fixture(
        "clock-rollback-witness",
        "No independent clock witness of a wall-clock rollback and elapsed expiry."
      )
    );
  }
  const after = await probe.read(grant.accessToken, "records");
  const controlRead = await probe.read(control.accessToken, "records");
  if (after.authorized) {
    return after.introspectionRequestedAtElapsedMs === requestedAtElapsedMs
      ? fail(
          "The original positive introspection result authorized records after its elapsed lifetime and a wall-clock rollback."
        )
      : notRun(
          reason.fixture(
            "read-linked-to-original-introspection",
            "The authorized read did not identify the original introspection result as its source."
          )
        );
  }
  if (!controlRead.authorized) {
    return inconclusive("The independent active grant was unreadable after the clock rollback.");
  }
  return decidedRefusal(after)
    ? pass(capturedExchanges(after, controlRead))
    : inconclusive("No explicit records refusal after the clock rollback.");
}

/**
 * Core 2521. The revoked token's own introspection answer decides: active before revocation, `active: false` at once
 * after it, with a same-scope control that stays active so the token's own expiry is not what ended it. Nothing
 * is read from the AS's logs, and no clock is moved.
 */
const revokedTokenInactive = deploymentCase(
  "AS-8",
  "signed-token-status-inactive-after-revocation-before-expiry",
  "After the owner revokes a grant, introspection of its still-unexpired token answers active: false at once, while a same-scope token of an unrevoked grant stays active.",
  "protocol-visible",
  async (fixture) => {
    const { introspect } = fixture;
    if (!introspect) {
      return notRun(
        reason.control("lifecycleDeployment.open.introspect", "No ordinary introspection of an access token.")
      );
    }
    const grant = await fixture.issue({});
    const control = await fixture.issue({});
    if (!(grant && control && grant.grantId !== control.grantId && grant.accessToken !== control.accessToken)) {
      return notRun(
        reason.fixture("separate-revoked-and-control-grants", "No two distinct grants with their own access tokens.")
      );
    }
    const before = object(await introspect(grant.accessToken));
    if (before.active !== true || object(await introspect(control.accessToken)).active !== true) {
      return inconclusive("The token and its same-scope control were not both active before revocation.");
    }
    const ended = await recorded(fixture, () => fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" }));
    if (!ended.value.acknowledged) {
      return inconclusive("No acknowledged revocation of the grant.");
    }
    const after = object(await decidingRun(() => introspect(grant.accessToken)));
    if (after.active === true) {
      return fail("Introspection still answered active: true for a token whose grant the owner had revoked.");
    }
    if (after.active !== false) {
      return inconclusive("Introspection after revocation carried no decoded active member.");
    }
    return object(await decidingRun(() => introspect(control.accessToken))).active === true
      ? pass(ended.exchanges)
      : inconclusive("The same-scope control was no longer active, so expiry may have ended the revoked token.");
  }
);

/** Seconds after the revocation at which the revoked grant is read again. The last read is inside the 60 second Core limit. */
export const NO_CACHE_READ_OFFSETS_SECONDS = [0, 5, 15, 30, 55] as const;

/**
 * Core 1819: "A resource server MAY authorize a read using an introspection result cached under Section 8". The case
 * measures whether the RS keeps a positive result at all. It warms a grant's read, has the owner revoke it, and reads
 * with its token at once and again several times inside 60 seconds, with a second, unrevoked grant read at the same
 * moments as the control (so token expiry and a broken RS cannot explain a refusal). If every read after the
 * revocation is a decided refusal while every control read is served, no cached positive result authorizes anything
 * and the condition of the cache rules is absent, measured. A read that is served after the revocation shows a cache
 * in use: this case decides nothing then and the RS-3 cases decide.
 */
const noPositiveCacheUsed = lifecycleCase(
  "RS-3",
  "D1a-no-positive-cache-authorizes-after-revocation",
  "D1a. Core 1819 lets an RS authorize a read from a cached positive introspection result. If the RS answers a read of a just-revoked grant with a refusal at once and on every read within 60 seconds, while an unrevoked control grant is served, it uses no cached positive result.",
  "protocol-visible",
  async (fixture, _query) => {
    const probe = fixture.introspectionProbe;
    if (!probe) {
      return notRun(reason.control("introspectionProbe", "No introspection probe on the RS read path."));
    }
    const grant = await fixture.issue({});
    const control = await fixture.issue({});
    if (!(grant && control && grant.grantId !== control.grantId && grant.accessToken !== control.accessToken)) {
      return notRun(
        reason.fixture("separate-revoked-and-control-grants", "No two distinct grants with their own access tokens.")
      );
    }
    const warm = [await probe.read(grant.accessToken, "records"), await probe.read(control.accessToken, "records")];
    if (!warm.every((read) => read.authorized)) {
      return inconclusive("The grant and its control were not both readable before the revocation.");
    }
    const ended = await recorded(fixture, () => fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" }));
    if (!ended.value.acknowledged) {
      return inconclusive("No acknowledged revocation of the warmed grant.");
    }
    const revokedAt = Date.now();
    const reads: Read[] = [];
    for (const offset of NO_CACHE_READ_OFFSETS_SECONDS) {
      await sleepUntil(revokedAt + offset * 1000);
      const after = await probe.read(grant.accessToken, "records");
      const sibling = await probe.read(control.accessToken, "records");
      if (served(after)) {
        return inconclusive(
          `A read of the revoked grant was served ${offset} seconds after its revocation: the RS may be using a cached positive result, which the RS-3 cache cases judge.`,
          capturedExchanges(after)
        );
      }
      if (!decidedRefusal(after)) {
        return inconclusive(`The read ${offset} seconds after the revocation was neither served nor refused.`);
      }
      if (!sibling.authorized) {
        return inconclusive("The unrevoked control grant was not readable at the same time.");
      }
      reads.push(after, sibling);
    }
    return notApplicable(
      "Core line 1819: this RS authorized no read from a cached positive introspection result (measured).",
      {
        condition: {
          coreLine: 1819,
          condition: "A resource server MAY authorize a read using an introspection result cached under Section 8",
        },
        evidence: [
          {
            source: `reads of the revoked grant at ${NO_CACHE_READ_OFFSETS_SECONDS.join(", ")} seconds after its acknowledged revocation, each beside a read of an unrevoked control grant`,
            observation: `After a warm read of both grants, every one of ${NO_CACHE_READ_OFFSETS_SECONDS.length} reads of the revoked grant was refused and every control read was served, so no cached positive result authorized a read.`,
          },
        ],
      },
      capturedExchanges(...reads)
    );
  }
);

export const LIFECYCLE_CACHE_CASES = [
  noPositiveCacheUsed,
  coldReadAfterRestore,
  originalBound(false),
  originalBound(true),
  lateIntrospection("records"),
  lateIntrospection("signed-blob"),
  lateIntrospection("records", true),
  lateIntrospection("signed-blob", true),
  sixtySeconds,
  tokenExpiry,
  clockRollback,
  revokedTokenInactive,
] as const;
