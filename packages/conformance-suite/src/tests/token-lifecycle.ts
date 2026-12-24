// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { capturedExchanges, isNonDecision, request } from "../harness/http.ts";
import type {
  LifecycleFixture,
  LifecycleGrantFixture,
  PersistedReaderObservation,
} from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { disruptiveCase, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { DAY, T0 } from "./held-data.ts";
import type { LifecycleClient, WireObject } from "./lifecycle-case.ts";
import { endedByAssessment } from "./lifecycle-clock.ts";
import { MARGIN_MS, missingLifetime, sleepUntil, usableLifetime } from "./real-lifetime.ts";
import {
  deploymentCase,
  entry,
  issuedExchange,
  lifecycleCase,
  lifecycleEndpoint,
  matches,
  object,
  recorded,
  time,
} from "./lifecycle-case.ts";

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

// The end asked for is a day after the product's own clock: a product on the real clock refuses an owner-chosen end in
// the past. A stand-in with no clock of its own starts at T0.
const fixtureNow = (fixture: LifecycleFixture): number => fixture.now?.() ?? T0;
const singleOptions = (fixture: LifecycleFixture) => ({ accessMode: "single_use" as const, expiresAt: fixtureNow(fixture) + DAY });

function lifecycleDecision(response: Awaited<ReturnType<typeof request>>, grant: LifecycleGrantFixture) {
  if (response.status !== 200) {
    return;
  }
  const answer = entry(response, grant);
  return ["active", "window_closed", "expired", "revoked"].includes(String(answer.read_state)) &&
    ["permitted", "erase"].includes(String(answer.held_data)) &&
    Number.isFinite(time(answer.assessed_at))
    ? answer
    : undefined;
}

const expiry = deploymentCase(
  "AS-10",
  "first-single-use-token-has-bounded-expiry",
  "The first token has a finite expiry no later than the issued single-use grant's expiry.",
  "protocol-visible",
  async (fixture) => {
    const first = await fixture.issue(singleOptions(fixture));
    const grant = first && firstGrant(first);
    if (!(first && grant && fixture.introspect && Number.isFinite(time(grant.expires_at)))) {
      return notRun(
        reason.fixture(
          "single-use-issuance-and-expiry",
          "No first exchange for a single-use grant with an observed grant expiry and introspection."
        )
      );
    }
    const { value: introspected, exchanges: introspection } = await decidingRun(() =>
      recorded(fixture, async () => fixture.introspect?.(first.accessToken))
    );
    const status = object(introspected);
    if (status.active !== true || status.grant_id !== first.grantId) {
      return inconclusive("The issued bearer did not introspect as active for the same grant.");
    }
    // The deciding expiry is the product's own introspection answer: `exp`. The fixture's tokenExpiresAt is what the
    // adapter says it asked for, so it never decides. An answer with no `exp` leaves nothing the product said to judge.
    const wireExpiresAt = status.exp;
    if (wireExpiresAt === undefined) {
      return notRun(
        reason.fixture(
          "introspection-exp",
          "An introspection answer for the first token that carries `exp`. The active answer carried none, and the issued token's deadline is otherwise known only from the adapter."
        ),
        introspection
      );
    }
    if (!Number.isSafeInteger(wireExpiresAt)) {
      return fail("The positive introspection expiry was not a Unix timestamp.", introspection);
    }
    const expiresAt = Number(wireExpiresAt) * 1000;
    // Not in the past: against the product's own `iat` when it reports one, else the deployment's opening time.
    const issuedAt = Number.isSafeInteger(status.iat) ? Number(status.iat) * 1000 : fixtureNow(fixture);
    return expiresAt > issuedAt && expiresAt <= time(grant.expires_at)
      ? pass(introspection)
      : fail("The active first token had a non-future expiry or outlasted its grant.", introspection);
  }
);

/**
 * The first token's lifetime, in seconds, that the kit starts the real-clock deployment with (the launcher's
 * PDPP_CLOCK_ACCESS_TOKEN_SECONDS, read by the product as config.pdpp.accessTokenTtlSeconds). The same value the
 * recovery case uses (lifecycle-recovery.ts RECOVERY_TOKEN_SECONDS), so the wait is two minutes, not the hour.
 */
const WINDOW_TOKEN_SECONDS = 120;

const window = lifecycleCase(
  "AS-10",
  "first-single-use-read-window-closes-at-expiry",
  "A working first token reads inside its window and becomes inactive and unreadable at its expiry.",
  "protocol-visible",
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep ordered issuance, inside-window, and expiry observations together so verdict precedence stays clear.
  async (fixture) => {
    if (!(fixture.readObservation && fixture.introspect)) {
      return notRun(
        reason.fixture("read-introspection-controls", "No decoded normal-read observation and introspection control.")
      );
    }
    const startedAt = Date.now();
    const first = await fixture.issue({ accessMode: "single_use" });
    const issuedAt = Date.now();
    if (!(first && firstGrant(first))) {
      return notRun(
        reason.fixture("single-use-first-token", "No witnessed first token for a single-use grant.")
      );
    }
    // The kit shares the access-token lifetime only once an issuance has witnessed it, so the gate follows the issuance.
    const seconds = fixture.lifetimes?.accessTokenSeconds;
    if (!usableLifetime(seconds)) {
      return missingLifetime(
        "accessTokenSeconds",
        "the first access token must end within a few seconds of issuance so the case can wait past it."
      );
    }
    const lifetimeMs = seconds * 1000;
    const initial = object(await fixture.introspect(first.accessToken));
    const initialRead = await fixture.readObservation(first.accessToken);
    if (
      initial.active !== true ||
      initial.grant_id !== first.grantId ||
      !initialRead.decodedDecision ||
      initialRead.status !== 200
    ) {
      return notRun(
        reason.fixture(
          "working-first-token",
          "No working first token that introspects active and reads inside its window."
        )
      );
    }
    if (typeof initial.exp === "number" && initial.exp * 1000 > issuedAt + lifetimeMs + 1000) {
      return inconclusive("The first token's introspection exp lies beyond the declared access-token lifetime.");
    }
    const insideStatus = object(await fixture.introspect(first.accessToken));
    const insideRead = await fixture.readObservation(first.accessToken);
    if (Date.now() > startedAt + lifetimeMs - MARGIN_MS) {
      return inconclusive("The in-window reads ended too close to the earliest token expiry to be judged inside it.");
    }
    if (insideStatus.active === false || (insideRead.decodedDecision && insideRead.status === 401)) {
      return fail("A repeated read of the single-use grant was refused before the first token expired.");
    }
    if (insideStatus.active !== true || !insideRead.decodedDecision || insideRead.status !== 200) {
      return inconclusive("The token or read endpoint did not return a decoded decision inside the window.");
    }
    await sleepUntil(issuedAt + lifetimeMs + MARGIN_MS);
    // The continuous control is issued after the wait, so its own short lifetime cannot have ended.
    const control = await fixture.issue({ accessMode: "continuous" });
    if (!(control && control.grantId !== first.grantId && control.accessToken !== first.accessToken)) {
      return notRun(reason.fixture("independent-continuous-control", "No independent continuous grant after the wait."));
    }
    const controlStatus = object(await fixture.introspect(control.accessToken));
    const controlRead = await fixture.readObservation(control.accessToken);
    const { value: afterBody, exchanges: afterIntrospection } = await recorded(fixture, async () =>
      fixture.introspect?.(first.accessToken)
    );
    const after = object(afterBody);
    let expiredRead: Awaited<ReturnType<NonNullable<LifecycleFixture["readObservation"]>>> | undefined;
    try {
      expiredRead = await fixture.readObservation(first.accessToken);
    } catch {
      // The introspection decision is independent evidence and takes precedence below.
    }
    // A first token still live at its deadline is a failure whether or not the control answers there.
    if (after.active === true) {
      return fail(
        "At its original deadline the first token did not introspect inactive and receive the HTTP 401 Core requires."
      );
    }
    if (!expiredRead?.decodedDecision) {
      return inconclusive("The first-token read did not decode an authorization decision at its deadline.");
    }
    const read = expiredRead.status;
    if (read === 403) {
      return fail(
        "At its original deadline the first token was refused with HTTP 403 instead of the required HTTP 401."
      );
    }
    if (read >= 200 && read < 300) {
      return fail(
        "At its original deadline the first token did not introspect inactive and receive the HTTP 401 Core requires."
      );
    }
    if (controlStatus.active !== true || !controlRead.decodedDecision || controlRead.status !== 200) {
      return inconclusive("The independent continuous grant could not read at the boundary.");
    }
    return after.active === false && read === 401
      ? pass([
          ...afterIntrospection,
          ...capturedExchanges({ status: expiredRead.status, request: expiredRead.request }),
        ])
      : inconclusive("The expired token did not produce both inactive introspection and HTTP 401.");
  },
  { lifetimes: { accessTokenSeconds: WINDOW_TOKEN_SECONDS } }
);

const eligibility = deploymentCase(
  "AS-20",
  "single-use-only-response-omits-refresh-token",
  "A refresh-capable deployment omits a refresh token from a response covering only a single-use Core grant.",
  "protocol-visible",
  async (fixture) => {
    const control = await fixture.issue({ refresh: true, accessMode: "continuous" });
    const first = await fixture.issue({ ...singleOptions(fixture), refresh: true });
    if (!(first && firstGrant(first))) {
      return notRun(
        reason.fixture(
          "continuous-refresh-and-single-use-exchange",
          "Requires observed continuous refresh support and a single-use-only Core exchange."
        )
      );
    }
    // A refresh token on a single-use-only response is observed whether or not the control supports refresh.
    const refreshToken = object(first.tokenResponseBody).refresh_token;
    if (typeof refreshToken === "string" && refreshToken.length > 0) {
      return fail("The single-use-only token response included a refresh token.");
    }
    return control?.refreshToken && object(control.tokenResponseBody).refresh_token === control.refreshToken
      ? pass([...issuedExchange(first), ...issuedExchange(control)])
      : notRun(
          reason.fixture(
            "continuous-refresh-and-single-use-exchange",
            "Requires observed continuous refresh support and a single-use-only Core exchange."
          )
        );
  }
);

const discovery = deploymentCase(
  "AS-25",
  "advertises-supported-revocation-endpoint",
  "The AS advertises its supported RFC 7009 endpoint in RFC 8414 discovery.",
  "protocol-visible",
  async (fixture) => {
    if (!fixture.revocationUrl) {
      return notRun(reason.fixture("rfc7009-endpoint", "No independently configured RFC 7009 endpoint."));
    }
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    if (metadata.status === 404 || metadata.status === 410) {
      return fail("RFC 8414 metadata did not expose the supported RFC 7009 endpoint.", [metadata.evidence]);
    }
    if (metadata.status !== 200) {
      return inconclusive("RFC 8414 metadata was unavailable or undecodable.", [metadata.evidence]);
    }
    return sameUrl(object(metadata.json).revocation_endpoint, fixture.revocationUrl)
      ? pass([metadata.evidence])
      : fail("The advertised revocation endpoint did not match the supported RFC 7009 endpoint.", [metadata.evidence]);
  }
);

const lifecycleDiscovery = deploymentCase(
  "AS-39",
  "advertises-valid-lifecycle-endpoint",
  "Decoded OAuth discovery advertises a usable lifecycle endpoint.",
  "protocol-visible",
  async (fixture) => {
    const response = await request(fixture.metadataUrl, fixture.metadataUrl);
    const metadata = object(response.json);
    if (response.status !== 200 || !Array.isArray(metadata.authorization_details_types_supported)) {
      return inconclusive("A decoded OAuth metadata document for the lifecycle discovery duty.", [response.evidence]);
    }
    return lifecycleEndpoint(metadata.pdpp_grant_lifecycle_endpoint)
      ? pass([response.evidence])
      : fail("Decoded OAuth metadata did not advertise a well-formed lifecycle endpoint.", [response.evidence]);
  }
);

const dispositions = lifecycleCase(
  "AS-25",
  "revocation-validates-disposition",
  "The advertised endpoint accepts keep and delete and refuses an unknown disposition with invalid_request.",
  "protocol-visible",
  async (fixture, query, _deployment, metadata) => {
    if (!(fixture.revocationUrl && sameUrl(metadata.revocation_endpoint, fixture.revocationUrl))) {
      return notRun(
        reason.fixture("rfc7009-endpoint", "No independently confirmed RFC 7009 endpoint for this fixture.")
      );
    }
    const verdicts: CaseVerdict[] = [];
    for (const value of ["keep", "delete", "unknown-choice"] as const) {
      // biome-ignore-start lint/performance/noAwaitInLoops: Each disposition uses a fresh, live public-client family.
      verdicts.push(await dispositionTrial(fixture, query, value));
      // biome-ignore-end lint/performance/noAwaitInLoops: Each response is observed before the next family is created.
    }
    return (
      verdicts.find(({ outcome }) => outcome === "fail") ??
      verdicts.find(({ outcome }) => outcome !== "pass") ??
      pass(verdicts.flatMap((verdict) => (verdict.outcome === "pass" ? (verdict.evidence ?? []) : [])))
    );
  }
);

async function dispositionTrial(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  value: "keep" | "delete" | "unknown-choice"
): Promise<CaseVerdict> {
  try {
    const pair = await dispositionPair(fixture, query);
    if (!pair) {
      return notRun(
        reason.fixture(
          "active-same-age-grants",
          "No active candidate and same-age control for an independent disposition request."
        )
      );
    }
    const { grant, control } = pair;
    let response: Awaited<ReturnType<typeof request>>;
    try {
      response = await request(fixture.metadataUrl, fixture.revocationUrl ?? "", {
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
    } catch {
      return inconclusive("The revocation request did not produce an HTTP decision.");
    }
    if (value === "unknown-choice" && response.status === 200) {
      return fail("An unknown disposition was accepted instead of returning invalid_request.");
    }
    let afterResponse: WireObject | undefined;
    let stateExchange: Evidence | undefined;
    try {
      const observation = await query(grant);
      stateExchange = observation.evidence;
      afterResponse = lifecycleDecision(observation, grant);
    } catch {
      return inconclusive("The post-revocation state query did not produce a decoded decision.");
    }
    const observedFailure = dispositionFailure(value, response, afterResponse);
    if (observedFailure) {
      return observedFailure;
    }
    if (!dispositionResponseDecoded(value, response)) {
      return inconclusive("The revocation response did not produce a decoded decision.");
    }
    const controlResponse = await query(control);
    const controlRefresh = await fixture.exchangeRefresh?.(control.refreshToken);
    if (
      !(matches(entry(controlResponse, control), "active", "permitted") && controlRefresh) ||
      controlRefresh.status !== 200 ||
      !controlRefresh.accessToken
    ) {
      return inconclusive("The same-age control did not remain active after the disposition trial.");
    }
    if (
      !(
        afterResponse &&
        dispositionStateMatches(value, afterResponse)
      )
    ) {
      return inconclusive("The disposition state query did not produce the expected decoded result.");
    }
    const refreshVerdict = await dispositionRefreshVerdict(fixture, grant, value);
    if (refreshVerdict?.outcome === "fail") {
      return refreshVerdict;
    }
    if (refreshVerdict?.outcome !== undefined) {
      return inconclusive("The disposition response or its independent family-state observation was unavailable.");
    }
    // The revocation answer and the lifecycle query after it decide the disposition.
    return pass(stateExchange ? [response.evidence, stateExchange] : [response.evidence]);
  } catch {
    return notRun(
      reason.fixture(
        "disposition-trial-observations",
        "The disposition trial did not produce all required independent observations."
      )
    );
  }
}

type RefreshableGrant = LifecycleGrantFixture & { readonly refreshToken: string };

async function dispositionPair(
  fixture: LifecycleFixture,
  query: LifecycleClient
): Promise<{ readonly grant: RefreshableGrant; readonly control: RefreshableGrant } | undefined> {
  const grant = await fixture.issue({ refresh: true, clientAuthentication: "public" });
  const control = await fixture.issue({ refresh: true, clientAuthentication: "public" });
  if (!(grant?.refreshToken && control?.refreshToken && grant.grantId !== control.grantId)) {
    return;
  }
  const grantResponse = await query(grant);
  const controlResponse = await query(control);
  if (
    matches(entry(grantResponse, grant), "active", "permitted") &&
    matches(entry(controlResponse, control), "active", "permitted")
  ) {
    return {
      grant: { ...grant, refreshToken: grant.refreshToken },
      control: { ...control, refreshToken: control.refreshToken },
    };
  }
  return undefined;
}

function dispositionReadState(value: "keep" | "delete" | "unknown-choice") {
  return value === "unknown-choice" ? "active" : "revoked";
}

function dispositionHeldData(value: "keep" | "delete" | "unknown-choice") {
  return value === "delete" ? "erase" : "permitted";
}

/** The state a disposition leaves: an unknown choice leaves the grant active with no ending; otherwise the product's own ended_at is judged against its assessed_at. */
function dispositionStateMatches(value: "keep" | "delete" | "unknown-choice", answer: WireObject): boolean {
  return value === "unknown-choice"
    ? matches(answer, dispositionReadState(value), dispositionHeldData(value))
    : endedByAssessment(answer, dispositionReadState(value), dispositionHeldData(value));
}

function dispositionFailure(
  value: "keep" | "delete" | "unknown-choice",
  response: Awaited<ReturnType<typeof request>>,
  after: WireObject | undefined
): CaseVerdict | undefined {
  const stateMatches = after && dispositionStateMatches(value, after);
  if (value === "unknown-choice" && response.status === 200) {
    return fail("An unknown disposition was accepted instead of returning invalid_request.");
  }
  if (value === "unknown-choice" && response.status === 400 && object(response.json).error === "invalid_request") {
    return after && !stateMatches
      ? fail("A refused unknown disposition changed the grant's observed state.")
      : undefined;
  }
  if (value !== "unknown-choice" && response.status === 200 && after && !stateMatches) {
    return fail("Revocation returned success without applying the requested disposition to the grant.");
  }
  return undefined;
}

function dispositionResponseDecoded(
  value: "keep" | "delete" | "unknown-choice",
  response: Awaited<ReturnType<typeof request>>
): boolean {
  return value === "unknown-choice"
    ? response.status === 400 && object(response.json).error === "invalid_request"
    : response.status === 200;
}

async function dispositionRefreshVerdict(
  fixture: LifecycleFixture,
  grant: LifecycleGrantFixture,
  value: "keep" | "delete" | "unknown-choice"
): Promise<CaseVerdict | undefined> {
  const refresh = await fixture.exchangeRefresh?.(grant.refreshToken ?? "");
  if (!refresh) {
    return notRun(
      reason.fixture(
        "disposition-refresh-control",
        `No refresh exchange is available to confirm that ${value} leaves the expected family state.`
      )
    );
  }
  const active = refresh.status === 200 && typeof refresh.accessToken === "string" && Boolean(refresh.accessToken);
  const refused = refresh.status === 400 && object(refresh.tokenResponseBody).error === "invalid_grant";
  if (value === "unknown-choice") {
    if (refused) {
      return fail("An unknown disposition refused the request but also revoked its refresh-token family.");
    }
    return active
      ? undefined
      : inconclusive("The refresh exchange after an unknown disposition did not produce a decoded active token.");
  }
  if (active) {
    return fail(`The ${value} disposition left its refresh-token family usable.`);
  }
  return refused
    ? undefined
    : inconclusive(`The ${value} disposition did not produce a decoded invalid_grant refresh refusal.`);
}

async function readable(fixture: LifecycleFixture, grant: LifecycleGrantFixture) {
  return (
    object(await fixture.introspect?.(grant.accessToken)).active === true &&
    (await fixture.read?.(grant.accessToken)) === 200
  );
}

const upgrade = disruptiveCase(lifecycleCase(
  "AS-21",
  "upgrade-requires-fresh-consent-for-unlinked-family",
  "A version upgrade invalidates a live family lacking persisted bearer linkage and allows a fresh authorization.",
  "adapter-observed",
  async (fixture, query) => {
    if (
      !(
        fixture.issueLegacyFamily &&
        fixture.upgradeFamilies &&
        fixture.readObservation &&
        fixture.introspect &&
        fixture.exchangeRefresh
      )
    ) {
      return notRun(
        reason.fixture(
          "writer-reader-upgrade-controls",
          "No controlled writer-to-reader upgrade with ordinary refresh, read and introspection."
        )
      );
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
      return notRun(reason.fixture("two-live-token-families", "No two independent live families before upgrade."));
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
      return notRun(
        reason.fixture(
          "independent-writer-records",
          "No distinct versions and independently inspected linked and unlinked writer records."
        )
      );
    }
    const unlinkedVerdict = await unlinkedFamilyVerdict(fixture, missing);
    if (unlinkedVerdict.outcome !== "pass") {
      return unlinkedVerdict;
    }
    const linkedVerdict = await linkedFamilyVerdict(fixture, linked);
    if (linkedVerdict) {
      return linkedVerdict;
    }
    const fresh = await freshAfterUpgradeVerdict(fixture, missing);
    if (fresh.outcome !== "pass") {
      return fresh;
    }
    if (await unlinkedRevocationRecordsDelete(fixture, query, missing)) {
      return fail("A refresh token of an unlinked family was accepted as current client authentication for a delete.");
    }
    return pass([...(unlinkedVerdict.evidence ?? []), ...(fresh.evidence ?? [])]);
  }
));

/**
 * Revocation arm (Core 1477, AS item 21; Core 2781): a family the upgrade left without bearer linkage is state the AS
 * cannot validate, so its refresh token is not current client authentication. Revoking with it and
 * `pdpp_disposition=delete` may end the grant, but an `erase` answer afterwards shows the AS recorded the owner's delete
 * from it. Only that positive observation decides; an absent or undecodable answer leaves the case as the arms above
 * decided it.
 */
async function unlinkedRevocationRecordsDelete(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  missing: LifecycleGrantFixture
): Promise<boolean> {
  if (!(fixture.revokeToken && missing.refreshToken)) {
    return false;
  }
  try {
    await fixture.revokeToken(missing.refreshToken, "refresh_token", { disposition: "delete" });
    return entry(await query(missing), missing).held_data === "erase";
  } catch {
    return false;
  }
}

async function unlinkedFamilyVerdict(fixture: LifecycleFixture, missing: LifecycleGrantFixture): Promise<CaseVerdict> {
  let status: WireObject = {};
  let introspection: readonly Evidence[] = [];
  try {
    const observed = await recorded(fixture, async () => fixture.introspect?.(missing.accessToken));
    status = object(observed.value);
    introspection = observed.exchanges;
  } catch {
    // The status query remains unresolved; keep checking the independent read and refresh observations.
  }
  if (status.active === true) {
    return fail("An unlinked family survived upgrade or its refresh did not require fresh authorization.");
  }
  let read: Awaited<ReturnType<NonNullable<LifecycleFixture["readObservation"]>>> | undefined;
  try {
    read = await fixture.readObservation?.(missing.accessToken);
  } catch {
    // The read remains unresolved; an independent refresh response may still prove a violation.
  }
  let exchange: Awaited<ReturnType<NonNullable<LifecycleFixture["exchangeRefresh"]>>> | undefined;
  try {
    exchange = await fixture.exchangeRefresh?.(missing.refreshToken ?? "");
  } catch {
    // The refresh response remains unresolved.
  }
  if (
    (read?.decodedDecision && read.status >= 200 && read.status < 300) ||
    (exchange?.status === 200 && exchange.accessToken)
  ) {
    return fail("An unlinked family survived upgrade or its refresh did not require fresh authorization.");
  }
  if (read?.decodedDecision && read.status === 403) {
    return fail("The upgraded family was refused with HTTP 403 instead of the required HTTP 401.");
  }
  const refreshRefused =
    exchange?.status === 400 &&
    object(exchange.tokenResponseBody).error === "invalid_grant" &&
    !exchange.accessToken &&
    !exchange.refreshToken &&
    !("access_token" in object(exchange.tokenResponseBody)) &&
    !("refresh_token" in object(exchange.tokenResponseBody));
  return status.active === false && read?.decodedDecision && read.status === 401 && refreshRefused
    ? pass([
        ...introspection,
        ...capturedExchanges(
          { status: read.status, request: read.request },
          { status: exchange?.status ?? 0, body: exchange?.tokenResponseBody, request: exchange?.request }
        ),
      ])
    : inconclusive(
        "Upgrade revocation was not confirmed by inactive introspection, a refused read, and invalid_grant."
      );
}

async function linkedFamilyVerdict(
  fixture: LifecycleFixture,
  linked: LifecycleGrantFixture
): Promise<CaseVerdict | undefined> {
  let status: WireObject = {};
  let read: Awaited<ReturnType<NonNullable<LifecycleFixture["readObservation"]>>> | undefined;
  try {
    status = object(await fixture.introspect?.(linked.accessToken));
  } catch {
    // The linked control status remains unresolved; inspect its independent read result.
  }
  try {
    read = await fixture.readObservation?.(linked.accessToken);
  } catch {
    // The linked control read remains unresolved.
  }
  if (
    read?.decodedDecision &&
    ((status.active === true && read.status !== 200) || (status.active === false && read.status !== 401))
  ) {
    return fail("The linked control's read disagreed with its post-upgrade status.");
  }
  if ((status.active !== true && status.active !== false) || !read?.decodedDecision || isNonDecision(read.status)) {
    return inconclusive("The linked control did not produce a decoded post-upgrade status.");
  }
  return undefined;
}

async function freshAfterUpgradeVerdict(
  fixture: LifecycleFixture,
  missing: LifecycleGrantFixture
): Promise<CaseVerdict> {
  const fresh = await fixture.issue({ refresh: true, client: missing.clientId });
  if (!fresh) {
    return inconclusive("Fresh authorization after the upgrade produced no decoded issuance decision.");
  }
  if (fresh.grantId === missing.grantId || fresh.accessToken === missing.accessToken) {
    return fail("A fresh authorization after the upgrade reused the unsupported persisted grant.");
  }
  let status: WireObject = {};
  let introspection: readonly Evidence[] = [];
  let read: Awaited<ReturnType<NonNullable<LifecycleFixture["readObservation"]>>> | undefined;
  try {
    const observed = await recorded(fixture, async () => fixture.introspect?.(fresh.accessToken));
    status = object(observed.value);
    introspection = observed.exchanges;
  } catch {
    // The fresh token status remains unresolved; inspect the independent read result.
  }
  try {
    read = await fixture.readObservation?.(fresh.accessToken);
  } catch {
    // The fresh token read remains unresolved.
  }
  if (status.active === false && read?.decodedDecision && read.status === 401) {
    return fail("Fresh authorization after the upgrade did not produce an active working grant.");
  }
  return status.active === true && status.grant_id === fresh.grantId && read?.decodedDecision && read.status === 200
    ? pass([...introspection, ...capturedExchanges({ status: read.status, request: read.request })])
    : inconclusive("Fresh authorization after the upgrade did not produce an observed working grant.");
}

async function checkReaderSurface(
  fixture: LifecycleFixture,
  reader: PersistedReaderObservation,
  control: LifecycleGrantFixture,
  candidate: LifecycleGrantFixture,
  surface: "introspection" | "records"
) {
  if (!(fixture.introspect && (surface === "introspection" || fixture.readObservation))) {
    return notRun(reason.fixture("read-introspection-controls", "No decoded read and introspection probes."));
  }
  const { counts } = reader;
  let controlBefore: Awaited<ReturnType<NonNullable<typeof counts>>> | undefined;
  let candidateBefore: Awaited<ReturnType<NonNullable<typeof counts>>> | undefined;
  if (counts) {
    try {
      controlBefore = await counts(control.grantId, surface);
      candidateBefore = await counts(candidate.grantId, surface);
    } catch {
      return counterFailureVerdict(fixture, candidate, surface);
    }
  }
  const decision = await readerDecision(fixture, control, candidate, surface);
  if ("outcome" in decision) {
    return decision;
  }
  const { allowed, refused } = decision;
  if (!counts) {
    // No reader counters: the control grant, which differs from the candidate only in the persisted input, is the
    // evidence that the path was exercised. A candidate that was served already failed in `readerDecision`.
    if (!allowed) {
      return notRun(
        reason.fixture(
          "persisted-state-control-path",
          "The control grant, which differs from the candidate only in the persisted input, was not served on this surface."
        )
      );
    }
    return refused
      ? pass()
      : inconclusive(
          "The control was served, but the probe did not observe inactive introspection and an authorization refusal for the candidate."
        );
  }
  const controlAfter = await counts(control.grantId, surface);
  const candidateAfter = await counts(candidate.grantId, surface);
  if (!(controlBefore && candidateBefore && controlAfter && candidateAfter)) {
    return inconclusive("The persisted-state counters did not produce an observation.");
  }
  // The candidate's own counters show the caller continuing whether or not the control was measurable.
  if (candidateAfter.continuations !== candidateBefore.continuations) {
    return fail("The caller continued with a persisted authorization record its reader could not validate.");
  }
  if (
    !(
      allowed &&
      controlAfter.loads > controlBefore.loads &&
      controlAfter.continuations > controlBefore.continuations &&
      candidateAfter.loads > candidateBefore.loads
    )
  ) {
    return notRun(
      reason.fixture(
        "persisted-state-control-path",
        "The control or candidate did not exercise the observed persisted-state path."
      )
    );
  }
  return refused
    ? pass()
    : inconclusive(
        "The caller stopped, but the probe did not observe inactive introspection and an authorization refusal."
      );
}

async function readerDecision(
  fixture: LifecycleFixture,
  control: LifecycleGrantFixture,
  candidate: LifecycleGrantFixture,
  surface: "introspection" | "records"
): Promise<{ readonly allowed: boolean; readonly refused: boolean } | CaseVerdict> {
  const controlStatus = object(await fixture.introspect?.(control.accessToken));
  const candidateStatus = object(await fixture.introspect?.(candidate.accessToken));
  if (candidateStatus.active === true) {
    return fail("The current reader authorized a persisted input outside its supported contract.");
  }
  let allowed = controlStatus.active === true;
  let refused = candidateStatus.active === false;
  if (surface === "records") {
    const controlRead = await fixture.readObservation?.(control.accessToken);
    const candidateRead = await fixture.readObservation?.(candidate.accessToken);
    if (candidateRead?.decodedDecision && candidateRead.status >= 200 && candidateRead.status < 300) {
      return fail("The current reader authorized a persisted input outside its supported contract.");
    }
    allowed &&= Boolean(controlRead?.decodedDecision && controlRead.status === 200);
    refused &&= Boolean(candidateRead?.decodedDecision && candidateRead.status === 401);
  }
  return { allowed, refused };
}

async function counterFailureVerdict(
  fixture: LifecycleFixture,
  candidate: LifecycleGrantFixture,
  surface: "introspection" | "records"
): Promise<CaseVerdict> {
  let violation = false;
  try {
    if (object(await fixture.introspect?.(candidate.accessToken)).active === true) {
      violation = true;
    }
  } catch {
    // Keep checking the candidate's record surface when introspection is unavailable.
  }
  if (surface === "records") {
    try {
      const read = await fixture.readObservation?.(candidate.accessToken);
      if (read?.decodedDecision && !isNonDecision(read.status) && read.status >= 200 && read.status < 300) {
        violation = true;
      }
    } catch {
      // The missing counter and read remain unavailable evidence.
    }
  }
  return violation
    ? fail("The current reader authorized a persisted input outside its supported contract.")
    : inconclusive("The persisted-state counters did not produce an observation.");
}

function expectedPersistedInputs(
  reader: PersistedReaderObservation | null,
  control: LifecycleGrantFixture,
  candidate: LifecycleGrantFixture,
  example: "unknown-version" | "unsupported-shape" | "missing-binding"
) {
  const valid = reader?.inputs.find((row) => row.grantId === control.grantId);
  const invalid = reader?.inputs.find((row) => row.grantId === candidate.grantId);
  return Boolean(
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
  );
}

async function checkReaderSurfaces(
  fixture: LifecycleFixture,
  reader: PersistedReaderObservation,
  control: LifecycleGrantFixture,
  candidate: LifecycleGrantFixture
): Promise<CaseVerdict | undefined> {
  const verdicts: CaseVerdict[] = [];
  for (const surface of ["introspection", "records"] as const) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: Probe each actual caller at its matching reader counters.
      verdicts.push(await checkReaderSurface(fixture, reader, control, candidate, surface));
    } catch {
      verdicts.push(inconclusive(`The ${surface} persisted-state probe did not produce a decision.`));
    }
  }
  return verdicts.find(({ outcome }) => outcome === "fail") ?? verdicts.find(({ outcome }) => outcome !== "pass");
}

const readerCase = (example: "unknown-version" | "unsupported-shape" | "missing-binding") =>
  disruptiveCase(lifecycleCase(
    "AS-21",
    `persisted-reader-rejects-${example}`,
    "The current authorization reader rejects an unsupported record before introspection or route handling and accepts fresh consent.",
    "adapter-observed",
    async (fixture) => {
      if (!(fixture.openPersistedAuthorization && fixture.read && fixture.introspect)) {
        return notRun(
          reason.fixture(
            "versioned-reader-and-observers",
            "No versioned reader, validation counters, and ordinary read and introspection operations."
          )
        );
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
        return notRun(
          reason.fixture(
            "two-live-token-families",
            "The two independent grants did not both work before reopening the store."
          )
        );
      }
      const reader = await fixture.openPersistedAuthorization(control.grantId, candidate.grantId, example);
      if (!(reader && expectedPersistedInputs(reader, control, candidate, example))) {
        return notRun(
          reason.fixture(
            "independent-persisted-reader-inputs",
            "The store did not expose the expected valid and independently varied persisted inputs."
          )
        );
      }
      // Both callers are probed; a failure on either wins over an unresolved other surface.
      // The probes of the reopened store, and the fresh authorization after them, are the exchanges the verdict rests on.
      const settled = await decidingRun(() => checkReaderSurfaces(fixture, reader, control, candidate));
      if (settled) {
        return settled;
      }
      const fresh = await decidingRun(() => fixture.issue({ client: candidate.clientId }));
      if (!fresh) {
        return inconclusive("Fresh authorization under the current reader produced no decoded issuance decision.");
      }
      if (fresh.grantId === candidate.grantId || fresh.accessToken === candidate.accessToken) {
        return fail("Fresh authorization under the current reader reused the unsupported persisted grant.");
      }
      return (await decidingRun(() => readable(fixture, fresh)))
        ? pass()
        : inconclusive("Fresh authorization under the current reader did not produce an observed working grant.");
    }
  ));

export const TOKEN_LIFECYCLE_CASES = [
  expiry,
  window,
  eligibility,
  discovery,
  lifecycleDiscovery,
  dispositions,
  upgrade,
  readerCase("unknown-version"),
  readerCase("unsupported-shape"),
  readerCase("missing-binding"),
] as const;
