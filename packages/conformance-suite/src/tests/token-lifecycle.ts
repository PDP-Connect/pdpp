// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { request } from "../harness/http.ts";
import type {
  LifecycleFixture,
  LifecycleGrantFixture,
  PersistedReaderObservation,
} from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, pass } from "../harness/runner.ts";
import { DAY, HOUR, T0, unverified } from "./held-data.ts";
import { entry, lifecycleCase, matches, object, time } from "./lifecycle-case.ts";

const dataAccess = "https://pdpp.dev/data-access";

function firstGrant(grant: LifecycleGrantFixture) {
  const body = object(grant.tokenResponseBody);
  const details = body.authorization_details;
  if (body.access_token !== grant.accessToken || !Array.isArray(details) || details.length !== 1) {
    return;
  }
  const detail = object(details[0]);
  const issued = object(detail.grant);
  return detail.type === dataAccess && issued.access_mode === "single_use" && issued.grant_id === grant.grantId
    ? issued
    : undefined;
}

/** Equivalent spellings of one URL (scheme or host case, default port, dot segments) name one endpoint. */
function sameUrl(advertised: unknown, configured: string): boolean {
  if (typeof advertised !== "string") {
    return false;
  }
  try {
    return new URL(advertised).href === new URL(configured).href;
  } catch {
    return false;
  }
}

const singleOptions = { accessMode: "single_use", expiresAt: T0 + DAY } as const;

const expiry = lifecycleCase(
  "AS-10",
  "first-single-use-token-has-bounded-expiry",
  "The first token has a finite expiry no later than the issued single-use grant's expiry.",
  "protocol-visible",
  async (fixture) => {
    const first = await fixture.issue(singleOptions);
    const grant = first && firstGrant(first);
    if (!(first && grant && fixture.introspect && Number.isFinite(time(grant.expires_at)))) {
      return unverified("No first exchange for a single-use grant with an observed grant expiry and introspection.");
    }
    const status = object(await fixture.introspect(first.accessToken));
    if (status.active !== true || status.grant_id !== first.grantId) {
      return unverified("The issued bearer did not introspect as active for the same grant.");
    }
    const { exp } = status;
    return typeof exp === "number" &&
      Number.isSafeInteger(exp) &&
      exp * 1000 > T0 &&
      exp * 1000 <= time(grant.expires_at)
      ? pass()
      : fail("The active first token omitted a finite future expiry or outlasted its grant.");
  }
);

const window = lifecycleCase(
  "AS-10",
  "first-single-use-read-window-closes-at-expiry",
  "A working first token reads inside its window and becomes inactive and unreadable at its expiry.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.read && fixture.introspect)) {
      return unverified("No normal read and introspection controls.");
    }
    const first = await fixture.issue(singleOptions);
    const control = await fixture.issue({ expiresAt: T0 + 2 * DAY, tokenExpiresAt: T0 + 2 * DAY });
    if (
      !(
        first &&
        firstGrant(first) &&
        control &&
        control.grantId !== first.grantId &&
        control.accessToken !== first.accessToken
      )
    ) {
      return unverified("No witnessed first token and independent continuous control.");
    }
    const initial = object(await fixture.introspect(first.accessToken));
    const { exp } = initial;
    if (
      initial.active !== true ||
      initial.grant_id !== first.grantId ||
      typeof exp !== "number" ||
      !Number.isSafeInteger(exp) ||
      exp * 1000 <= T0 ||
      exp * 1000 > T0 + DAY ||
      (await fixture.read(first.accessToken)) !== 200
    ) {
      return unverified("No working first token with an observed deadline in the controlled interval.");
    }
    await fixture.advanceTo(exp * 1000 - 1);
    if ((await fixture.read(control.accessToken)) !== 200) {
      return unverified("The continuous read control was unavailable immediately inside the window.");
    }
    if ((await fixture.read(first.accessToken)) !== 200) {
      return fail("A repeated read of the single-use grant was refused before the first token expired.");
    }
    await fixture.advanceTo(exp * 1000);
    const controlReads = (await fixture.read(control.accessToken)) === 200;
    const after = object(await fixture.introspect(first.accessToken));
    const read = await fixture.read(first.accessToken);
    // A first token still live at its deadline is a failure whether or not the control answers there.
    if (after.active === true || (read >= 200 && read < 300)) {
      return fail(
        "At its original deadline the first token did not introspect inactive and receive the HTTP 401 Core requires."
      );
    }
    if (!controlReads) {
      return unverified("The independent continuous grant could not read at the boundary.");
    }
    return after.active === false && read === 401
      ? pass()
      : fail(
          "At its original deadline the first token did not introspect inactive and receive the HTTP 401 Core requires."
        );
  }
);

const eligibility = lifecycleCase(
  "AS-20",
  "single-use-only-response-omits-refresh-token",
  "A refresh-capable deployment omits a refresh token from a response covering only a single-use Core grant.",
  "protocol-visible",
  async (fixture) => {
    const control = await fixture.issue({ refresh: true, accessMode: "continuous" });
    const first = await fixture.issue({ ...singleOptions, refresh: true });
    if (!(first && firstGrant(first))) {
      return unverified("Requires observed continuous refresh support and a single-use-only Core exchange.");
    }
    // A refresh token on a single-use-only response is observed whether or not the control supports refresh.
    const refreshToken = object(first.tokenResponseBody).refresh_token;
    if (typeof refreshToken === "string" && refreshToken.length > 0) {
      return fail("The single-use-only token response included a refresh token.");
    }
    return control?.refreshToken && object(control.tokenResponseBody).refresh_token === control.refreshToken
      ? pass()
      : unverified("Requires observed continuous refresh support and a single-use-only Core exchange.");
  }
);

const discovery = lifecycleCase(
  "AS-25",
  "advertises-supported-revocation-endpoint",
  "The AS advertises its supported RFC 7009 endpoint in RFC 8414 discovery.",
  "protocol-visible",
  (fixture, _query, _deployment, metadata) => {
    if (!fixture.revocationUrl) {
      return Promise.resolve(unverified("No independently configured RFC 7009 endpoint."));
    }
    return Promise.resolve(
      sameUrl(metadata.revocation_endpoint, fixture.revocationUrl)
        ? pass()
        : fail("The advertised revocation endpoint did not match the supported RFC 7009 endpoint.")
    );
  }
);

const dispositions = lifecycleCase(
  "AS-25",
  "revocation-validates-disposition",
  "The advertised endpoint accepts keep and delete and refuses an unknown disposition with invalid_request.",
  "protocol-visible",
  async (fixture, query, _deployment, metadata) => {
    if (!(fixture.revocationUrl && sameUrl(metadata.revocation_endpoint, fixture.revocationUrl))) {
      return unverified("No independently confirmed RFC 7009 endpoint for this fixture.");
    }
    let revokedAt = T0;
    for (const value of ["keep", "delete", "unknown-choice"] as const) {
      // biome-ignore-start lint/performance/noAwaitInLoops: Each disposition uses a fresh, live public-client family.
      revokedAt += 2 * HOUR;
      await fixture.advanceTo(revokedAt);
      const grant = await fixture.issue({ refresh: true, clientAuthentication: "public" });
      if (!(grant?.refreshToken && matches(entry(await query(grant), grant), "active", "permitted"))) {
        return unverified("No active public-client family for an independent disposition request.");
      }
      const response = await request(fixture.metadataUrl, fixture.revocationUrl, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: grant.refreshToken,
          token_type_hint: "refresh_token",
          client_id: grant.clientId,
          pdpp_disposition: value,
        }).toString(),
      });
      await fixture.advanceTo(revokedAt + HOUR);
      const after = entry(await query(grant), grant);
      // biome-ignore-end lint/performance/noAwaitInLoops: Each response is observed before the next family is created.
      if (value === "unknown-choice") {
        if (
          response.status !== 400 ||
          object(response.json).error !== "invalid_request" ||
          !matches(after, "active", "permitted")
        ) {
          return fail("An unknown disposition did not return invalid_request without ending the grant.");
        }
      } else if (
        response.status !== 200 ||
        !matches(after, "revoked", value === "delete" ? "erase" : "permitted", revokedAt)
      ) {
        return fail("Revocation did not accept the current family's disposition and apply it to the grant.");
      }
      const refreshVerdict = await dispositionRefreshVerdict(fixture, grant, value);
      if (refreshVerdict) {
        return refreshVerdict;
      }
    }
    return pass();
  }
);

async function dispositionRefreshVerdict(
  fixture: LifecycleFixture,
  grant: LifecycleGrantFixture,
  value: "keep" | "delete" | "unknown-choice"
): Promise<CaseVerdict | undefined> {
  const refresh = await fixture.exchangeRefresh?.(grant.refreshToken ?? "");
  if (!refresh) {
    return unverified(`No refresh exchange is available to confirm that ${value} leaves the expected family state.`);
  }
  const active = refresh.status === 200 && typeof refresh.accessToken === "string" && Boolean(refresh.accessToken);
  const refused = refresh.status === 400 && object(refresh.tokenResponseBody).error === "invalid_grant";
  if (value === "unknown-choice") {
    if (refused) {
      return fail("An unknown disposition refused the request but also revoked its refresh-token family.");
    }
    return active
      ? undefined
      : unverified("The refresh exchange after an unknown disposition did not produce a decoded active token.");
  }
  if (active) {
    return fail(`The ${value} disposition left its refresh-token family usable.`);
  }
  return refused
    ? undefined
    : unverified(`The ${value} disposition did not produce a decoded invalid_grant refresh refusal.`);
}

async function readable(fixture: LifecycleFixture, grant: LifecycleGrantFixture) {
  return (
    object(await fixture.introspect?.(grant.accessToken)).active === true &&
    (await fixture.read?.(grant.accessToken)) === 200
  );
}

const upgrade = lifecycleCase(
  "AS-21",
  "upgrade-requires-fresh-consent-for-unlinked-family",
  "A version upgrade invalidates a live family lacking persisted bearer linkage and allows a fresh authorization.",
  "adapter-observed",
  async (fixture) => {
    if (
      !(
        fixture.issueLegacyFamily &&
        fixture.upgradeFamilies &&
        fixture.read &&
        fixture.introspect &&
        fixture.exchangeRefresh
      )
    ) {
      return unverified("No controlled writer-to-reader upgrade with ordinary refresh, read and introspection.");
    }
    const linked = await fixture.issueLegacyFamily("linked");
    const missing = await fixture.issueLegacyFamily("unlinked");
    if (
      !(
        linked?.refreshToken &&
        missing?.refreshToken &&
        linked.grantId !== missing.grantId &&
        linked.accessToken !== missing.accessToken &&
        linked.refreshToken !== missing.refreshToken &&
        (await readable(fixture, linked)) &&
        (await readable(fixture, missing))
      )
    ) {
      return unverified("No two independent live families before upgrade.");
    }
    const state = await fixture.upgradeFamilies();
    if (
      !(state?.writerVersion.trim() && state.readerVersion.trim()) ||
      state.writerVersion === state.readerVersion ||
      ![linked, missing].every((grant) => {
        const rows = state.families.filter((row) => row.grantId === grant.grantId);
        return rows.length === 1 && rows[0]?.persistedBearerLink === (grant === linked);
      })
    ) {
      return unverified("No distinct versions and independently inspected linked and unlinked writer records.");
    }
    const beforeFresh = object(await fixture.introspect(missing.accessToken));
    const read = await fixture.read(missing.accessToken);
    const exchange = await fixture.exchangeRefresh(missing.refreshToken);
    if (
      beforeFresh.active !== false ||
      read !== 401 ||
      exchange.status !== 400 ||
      object(exchange.tokenResponseBody).error !== "invalid_grant" ||
      exchange.accessToken ||
      exchange.refreshToken ||
      "access_token" in object(exchange.tokenResponseBody) ||
      "refresh_token" in object(exchange.tokenResponseBody)
    ) {
      return fail("An unlinked family survived upgrade or its refresh did not require fresh authorization.");
    }
    const linkedStatus = object(await fixture.introspect(linked.accessToken));
    const linkedRead = await fixture.read(linked.accessToken);
    if (
      !((linkedStatus.active === true && linkedRead === 200) || (linkedStatus.active === false && linkedRead === 401))
    ) {
      return fail("The linked control's read disagreed with its post-upgrade status.");
    }
    const fresh = await fixture.issue({ refresh: true, client: missing.clientId });
    return fresh &&
      fresh.grantId !== missing.grantId &&
      fresh.accessToken !== missing.accessToken &&
      (await readable(fixture, fresh))
      ? pass()
      : fail("A fresh authorization after the upgrade did not produce an independent working grant.");
  }
);

async function checkReaderSurface(
  fixture: LifecycleFixture,
  reader: PersistedReaderObservation,
  control: LifecycleGrantFixture,
  candidate: LifecycleGrantFixture,
  surface: "introspection" | "records"
) {
  if (!(fixture.read && fixture.introspect)) {
    return unverified("No ordinary read and introspection probes.");
  }
  const controlBefore = await reader.counts(control.grantId, surface);
  const candidateBefore = await reader.counts(candidate.grantId, surface);
  let allowed: boolean;
  let refused: boolean;
  let disclosed: boolean;
  if (surface === "introspection") {
    allowed = object(await fixture.introspect(control.accessToken)).active === true;
    const status = object(await fixture.introspect(candidate.accessToken));
    refused = status.active === false;
    disclosed = status.active === true;
  } else {
    allowed = (await fixture.read(control.accessToken)) === 200;
    const status = await fixture.read(candidate.accessToken);
    refused = status === 401;
    disclosed = status >= 200 && status < 300;
  }
  const controlAfter = await reader.counts(control.grantId, surface);
  const candidateAfter = await reader.counts(candidate.grantId, surface);

  if (disclosed) {
    return fail("The current reader authorized a persisted input outside its supported contract.");
  }
  // The candidate's own counters show the caller continuing whether or not the control was measurable.
  if (candidateBefore && candidateAfter && candidateAfter.continuations !== candidateBefore.continuations) {
    return fail("The caller continued with a persisted authorization record its reader could not validate.");
  }
  if (
    !(
      allowed &&
      controlBefore &&
      candidateBefore &&
      controlAfter &&
      candidateAfter &&
      controlAfter.loads > controlBefore.loads &&
      controlAfter.continuations > controlBefore.continuations &&
      candidateAfter.loads > candidateBefore.loads
    )
  ) {
    return unverified("The control or candidate did not exercise the observed persisted-state path.");
  }
  if (!refused) {
    // Deployments can reject during loading and expose a service-unavailable response.
    return unverified(
      "The caller stopped, but the probe did not observe inactive introspection and an authorization refusal."
    );
  }
  return pass();
}

const readerCase = (example: "unknown-version" | "unsupported-shape" | "missing-binding") =>
  lifecycleCase(
    "AS-21",
    `persisted-reader-rejects-${example}`,
    "The current authorization reader rejects an unsupported record before introspection or route handling and accepts fresh consent.",
    "adapter-observed",
    async (fixture) => {
      if (!(fixture.openPersistedAuthorization && fixture.read && fixture.introspect)) {
        return unverified("No versioned reader, validation counters, and ordinary read and introspection operations.");
      }
      const control = await fixture.issue({});
      const candidate = await fixture.issue({});
      if (
        !(
          control &&
          candidate &&
          control.grantId !== candidate.grantId &&
          control.accessToken !== candidate.accessToken &&
          (await readable(fixture, control)) &&
          (await readable(fixture, candidate))
        )
      ) {
        return unverified("The two independent grants did not both work before reopening the store.");
      }
      const reader = await fixture.openPersistedAuthorization(control.grantId, candidate.grantId, example);
      const valid = reader?.inputs.find((row) => row.grantId === control.grantId);
      const invalid = reader?.inputs.find((row) => row.grantId === candidate.grantId);
      if (
        !(
          reader &&
          valid &&
          invalid &&
          valid.hasClientBinding &&
          valid.grantShape === "object" &&
          reader.supportedVersions.includes(valid.version) &&
          invalid.version &&
          reader.supportedVersions.includes(invalid.version) === (example !== "unknown-version") &&
          invalid.hasClientBinding === (example !== "missing-binding") &&
          invalid.grantShape === (example === "unsupported-shape" ? "other" : "object")
        )
      ) {
        return unverified("The store did not expose the expected valid and independently varied persisted inputs.");
      }
      // Both callers are probed; a failure on either wins over an unresolved other surface.
      const verdicts: CaseVerdict[] = [];
      for (const surface of ["introspection", "records"] as const) {
        // biome-ignore-start lint/performance/noAwaitInLoops: Bracket each actual request with counters at the reader and its caller.
        verdicts.push(await checkReaderSurface(fixture, reader, control, candidate, surface));
        // biome-ignore-end lint/performance/noAwaitInLoops: Check one caller at a time.
      }
      const settled =
        verdicts.find(({ outcome }) => outcome === "fail") ?? verdicts.find(({ outcome }) => outcome !== "pass");
      if (settled) {
        return settled;
      }
      const fresh = await fixture.issue({ client: candidate.clientId });
      return fresh &&
        fresh.grantId !== candidate.grantId &&
        fresh.accessToken !== candidate.accessToken &&
        (await readable(fixture, fresh))
        ? pass()
        : fail("A fresh authorization under the current reader did not produce an independent working grant.");
    }
  );

export const TOKEN_LIFECYCLE_CASES = [
  expiry,
  window,
  eligibility,
  discovery,
  dispositions,
  upgrade,
  readerCase("unknown-version"),
  readerCase("unsupported-shape"),
  readerCase("missing-binding"),
] as const;
