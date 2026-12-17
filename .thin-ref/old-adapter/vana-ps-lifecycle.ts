// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Lifecycle fixtures use a launcher-owned test process, not the main target.
//
// Both lifecycleDeployment.open(time) and tokens.openOwnerLifecycle() open a separate ordinary server.
// The product runs on its real clock: the start instant is ignored and advanceTo names a missing control.
// Owner history is available only for the actual supported read and ending surfaces.
//
// The launcher advertises a second boot file for the isolated process.
// The routes the server does serve for these operations are bound where a case can reach them without moving time:
// the revocation endpoints in the tokens family and the owner routes in the selection fixture. The owner routes
// (`/pdpp/v1/grants`, `/owner/grants/affected`, `/owner/grants/end`, `/owner/grants/erasure`,
// `/owner/decommission`, `/owner/lifecycle/*`) answer in the product's own wire shape; the suite's
// `ownerHistory` is a different JSON projection and the contract forbids rebuilding it from another reply.

import { createHash, randomBytes } from "node:crypto";
import type {
  CapturedRequest,
  DeploymentLifetimes,
  LifecycleDeployment,
  LifecycleOwnerView,
  OwnerLifecycleFixture,
  PdppResponse,
} from "@pdpp/conformance-suite";
import { decidingRun, pdppRequest, ProductAnswer, requestCore, stop } from "@pdpp/conformance-suite";
import { VanaPsAdapter, type VanaPsConfig } from "./vana-ps-adapter.ts";
import {
  endedGrantsInScope,
  keepEndedGrantsOf,
  PS_OWNER_REVIEW_ID,
  vanaOwnerHistory as vanaProgrammaticEndingHistory,
} from "./vana-ps-owner-history-ending.ts";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { rm } from "node:fs/promises";
import { FAKETIME_LIBRARY, launchVanaClockProcess, type VanaClockProcess } from "./vana-ps-clock-process.ts";
import { restoreSystemClock, systemClockControl } from "./vana-ps-system-clock.ts";
import { classifyLifecycleRequest } from "./vana-ps-lifecycle-hold.ts";
import { recoveryProse } from "./vana-ps-recovery-prose.ts";
import { LIFECYCLE_EXPIRY_CLIENT_ID, vanaClientRoster, vanaLifecycleReads } from "./vana-ps-lifecycle-reads.ts";
import { persistedReaderMember } from "./vana-ps-persisted-reader.ts";
import { upgradeFamiliesMembers } from "./vana-ps-upgrade-families.ts";
import { vanaLifecycleSeed, vanaOwnerNarrowing, vanaSourceSentinel } from "./vana-w4-build-a.ts";
import { stageAuthorizationCode, stageSingleUseCode, storeSnapshotMembers } from "./vana-ps-store-restore-hook.ts";
import { isOtherOwnersCredential } from "./vana-ps-second-owner.ts";
import { vanaDatabaseOnlyRestore } from "./vana-ltr20.ts";
import { crashAfterRevocationMembers, crashRestartMember, evidenceWriteFaultMember, historyLossMembers } from "./vana-ps-deployment-events.ts";
import { pendingActionWriteFaultMember } from "./vana-ps-pending-write-fault.ts";
import { childWriteFault } from "./vana-ps-child-write-fault.ts";
import { vanaDeclaredControls } from "./vana-ctlchan.ts";
import { historyStorageMember } from "./vana-ps-history-devices.ts";
import { vanaErasureEvidence } from "./vana-w3-tail2.ts";
import { vanaOwnerHistory } from "./vana-w5-hist.ts";
import { viaServerRoute, WHY } from "./vana-owner-action-path.ts";
import { ACCOUNT_DECOMMISSION_PATH, accountDecommissionReply } from "./vana-account-screens.ts";
import { compareSecurityEndingScreen, endingReviewThroughAccount, noticeOnAccount, pendingShownOnAccount, securityEndingOnAccount } from "./vana-account-owner-screens.ts";
import { closeTimedWindows, openTimedWindow, timedWindowOpen } from "./vana-timed-window.ts";
import { affectedReader, type EndingDeps, endingSoonReader, endThroughAccount } from "./vana-account-end-on-screen.ts";
import { eraseThroughAccount, narrowThroughAccount } from "./vana-account-owner-controls.ts";
import { operatorSecurityEnd } from "./vana-ps-security-ending.ts";
import { runProseReadings } from "./vana-ps-readings.ts";
import { wholeStoreBackup, wholeStoreCopies } from "./vana-ps-whole-store.ts";
import { inspectStoredCredentials, type StoredCredentialInspection } from "./vana-ps-token-storage.ts";
import { accountGrant } from "./vana-account-grant.ts";
import { frontServerWithAccount, inAccountEntry, ownerPageFor } from "./vana-account-routes.ts";
import { refuseKitOwnerSession } from "./vana-account-routes.ts";

const MISSING_BOOT = "A separate, launcher-built Personal Server with its own state and IPC. This launch did not supply the disposable boot.";
const REAL_CLOCK = "The disposable Personal Server runs on the product's real clock; the kit does not move it.";

/**
 * Departure pending: members of the suite's lifecycle fixture this launch leaves unsupplied, because each
 * needs a hook the product does not have (a fault or hold at a chosen moment, a white-box read of internal
 * state) or a step its ordinary routes cannot take. The kit adds no such hook; the tests that need one wait.
 *   advanceTo                                              the disposable product runs on its real clock
 *   restoreAuthoritativeHistory                            puts back history the server itself discarded
 *   wireTrace                                              the server's internal decision and credential records
 *   stageIssuance                                          a second unredeemed exchange for an already-issued
 *                                                          grant: the one code of a grant is redeemed when it is issued
 *   freezeLifecycleReplica, compactLifecycleHistory        the product has neither (LIFECYCLE_ABSENT in vana-ps-deployment-events.ts)
 *   issuePackage                                           a multi-grant package credential (not offered)
 * Supplied (deployment events, vana-ps-deployment-events.ts): crashAfterRetainingRevocation and
 *   restartAfterRevocationCrash (SIGKILL after the product answered, then a plain start), loseHistory (the whole history
 *   store removed while stopped) with restoreAuthoritativeHistory (the product's own reestablish route), and
 *   failNextTerminalEvidenceWrite (the anchor file mounted read-only until the next terminal-event write is answered).
 * Supplied (vana-ps-child-write-fault.ts): failNextChildWrite, observeChildWriteInterruption and servingInstance. The
 *   operator attaches strace to the throwaway server just before the owner's ending request and has the kernel fail
 *   the history-anchor rename of the chosen grant (EIO), and those after it. The witness is the tracer's log plus a
 *   read-only look at the order of the store's disposition rows.
 * Supplied (vana-ps-security-ending.ts): securityRevoke and ownerHistory.securityEnd, the operator's POST /pdpp/security-endings with a
 *   random credential given to this throwaway server alone (never the run's own operator credential).
 * Supplied: restartFromDurableHistory, the launcher's stop and start of the disposable server on its state directory.
 * Supplied: holdLifecycleRequest, the recording proxy in front of the disposable server pauses the named request after
 *   it arrives and before the server sees it (vana-ps-lifecycle-hold.ts).
 * Supplied (operator controls): captureMain and restoreMain (the launcher stops the server, copies or puts back its
 * authorization database and sidecars, and starts it) and stageSingleUseCode (an ordinary authorize and owner approval). The credential
 * storage evidence (capturedLifecycleDuties, Core 1718) is a measurement on a throwaway server of the same boot script:
 * ordinary requests issue credentials, the server is stopped, and its data directory is searched from outside for the
 * issued values and their digests (vana-ps-token-storage.ts, inspectCredentialStorage below).
 * Vana action (a product route the server lacks): owner history readback (no route returns the stored instruction
 * or report ledger in the suite's projection), request-time grant and token lifetimes, a
 * confidential client, and a second owner in one deployment. A read names no grant or client; the members in
 * vana-ps-lifecycle-reads.ts take both from the server's own introspection of the token.
 */

/** The restore paths the product states its mechanism detects (see the deployment's declaration below). */
const DETECTED_RESTORE_PATHS = ["history-loss", "database-only"] as const;

/**
 * The fault the operator can make from outside the server (vana-ps-child-write-fault.ts). It is declared as something the
 * deployment can do, for every case: the suite no longer tells the product which case it is judging. That the fault was
 * made is shown in the case that makes it (AS-44/P1a-partial-multi-grant-action-records-each-grant, through
 * failNextChildWrite and observeChildWriteInterruption), not by this entry.
 */
export const PARTIAL_MULTI_GRANT_FAULT =
  "the operator can make one write of the history anchor fail, from outside the throwaway Personal Server (isolated control)";

/** The disposable real-clock fixture is never borrowed from the main server. */
export function vanaLifecycleDeployment(
  open?: LifecycleDeployment["open"],
  declaredBuild?: LifecycleDeployment["declaredBuild"],
): LifecycleDeployment {
  const readings = runProseReadings();
  const operationSurfaces = [
    "POST /pdpp/v1/grant-lifecycle",
    "POST /pdpp/v1/token/revoke",
    "POST /pdpp/v1/revoke",
    "POST /pdpp/v1/owner/grants/end",
    "POST /pdpp/v1/owner/grants/erasure",
    "POST /pdpp/v1/owner/lifecycle/disable-tokens",
    "POST /pdpp/v1/owner/lifecycle/reestablish",
  ];
  const storageSurfaces = ["authorization history store (pdpp-auth.db)"];
  const failureDomains = [PARTIAL_MULTI_GRANT_FAULT, "Personal Server process", "authorization history store (pdpp-auth.db)"];
  return {
    adapterId: "vana-personal-server",
    operationSurfaces,
    // The one store the authorization server keeps its grants, tokens and lifecycle history in.
    storageSurfaces,
    // The restore paths the product itself states its mechanism detects (Core 1814): docs/pdpp-durability-statement.md,
    // "Paths the mechanism detects" (restoring pdpp-auth.db alone from an older copy while the anchor stays current, a log
    // suffix lost with the anchor intact, a lost or unreadable anchor) and packages/core/src/pdpp/history.ts:379-421
    // (check(): history_behind_anchor, anchor_missing, anchor_unreadable). `database-only` is what captureMain/restoreMain
    // do below. A whole `<storageRoot>` restore (database and anchor together) is listed under "NOT detect" and the kit
    // never performs it, so `backup` and `stale-replica` stay out.
    detectedRestorePaths: DETECTED_RESTORE_PATHS,
    // A reader's verdicts on the product's published prose (recovery review, durability statement), from the JSON file
    // named by PDPP_CONFORMANCE_READINGS, else the kit's recorded conformance/reviews/prose-readings-lifesuite.json. Each
    // reading names its reader and the sha256 of the words it read.
    ...(readings && { proseReadings: readings }),
    capabilities: {
      // The token endpoint serves the authorization-code and refresh grants only (grant_types_supported, and any other
      // grant_type is refused unsupported_grant_type: packages/core/src/pdpp-http/pdpp-auth.ts:500, 1850). Device flow
      // belongs to the control-plane path in server/src/routes/oauth-token.ts, not to the owner's grants.
      "device-code": {
        supported: false,
        source: "packages/core/src/pdpp-http/pdpp-auth.ts:500,1850: the PDPP token endpoint advertises authorization_code and refresh_token only and refuses any other grant_type",
      },
      // Tokens are minted only when an authorization code is redeemed or a refresh token is exchanged; no route delivers
      // a minted token a second time.
      "token-redelivery": {
        supported: false,
        source: "packages/core/src/pdpp-http/pdpp-auth.ts:1761-1851: the token endpoint has no re-delivery branch; a token is minted only on code redemption or refresh",
      },
      // The resource server resolves a token in the same process, and even a replica resolves it with no positive cache
      // (packages/server/src/pdpp/replica-authorization.ts:175), so there is no cached introspection result to age.
      "introspection-cache": {
        supported: false,
        source: "packages/server/src/pdpp/replica-authorization.ts:175: read authority has no positive cache; the co-located RS calls resolveToken directly",
      },
      "signed-blobs": {
        supported: false,
        source: "conformance/vana-personal-server.target.json: PICS item signed-blob-redirect answered false (explicit)",
      },
      // The authorization history is one database with one anchor file on one disk; nothing copies it, and there is no
      // failover. The opt-in replica read path keeps no copy of it: it asks the issuer to introspect on every read.
      "lifecycle-replica": {
        supported: false,
        source: "docs/pdpp-durability-statement.md 'Other limits' and packages/core/src/pdpp/history.ts:379-421: the authorization history is one database plus one anchor file; packages/server/src/pdpp/replica-authorization.ts:175-190: the replica read path keeps no positive cache and no copy of the history, it asks the issuer",
      },
      // The extended access profile (grant packages, Core 1987) is optional, and this server issues one grant per
      // authorization (Core 1333 without a package credential).
      packages: {
        supported: false,
        source: "packages/core/src/pdpp-http/pdpp-auth.ts:1098: v0.1 issues one grant per authorization, a package of several details is refused; docs/pdpp-durability-statement.md 'Other limits': this AS has no package fan-out",
      },
    },
    failureDomains,
    // The run's pinned Personal Server build, compared by the suite to the build the answering server reports.
    ...(declaredBuild ? { declaredBuild } : {}),
    // The same declaration for every case: the suite asks for it without a case id.
    observationFor: () => ({ operationSurfaces, storageSurfaces, failureDomains }),
    open: open ?? (() => {
      throw stop.control("lifecycleDeployment.open", MISSING_BOOT);
    }),
  };
}

/** `tokens.openOwnerLifecycle`: refuses with the missing member named. */
export function openVanaOwnerLifecycle(): never {
  throw stop.control(
    "tokens.openOwnerLifecycle.ownerHistory",
    `${MISSING_BOOT} It also serves no owner-history readback in the suite's projection. The one history route, GET /pdpp/v1/owner/lifecycle/history (packages/core/src/pdpp-http/pdpp-auth.ts:2591), answers only {current, pending_actions, unapplied_actions}; the owner views (/pdpp/v1/grants, /owner/grants/affected) answer in the product's own wire shape (packages/core/src/pdpp/lifecycle.ts:179, ErasureOwnerView). The suite binds each readback to the exact wire reply of a route in its own projection, which the kit may not rebuild from another reply. `
  );
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function list(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

/** A held request ends on the suite's own 30 s request timeout; the window that keeps owner actions on their route never outlasts it by more than this. */
const HELD_REQUEST_LIMIT_MS = 35_000;
const FORM = { "content-type": "application/x-www-form-urlencoded" } as const;
const JSON_BODY = { "content-type": "application/json" } as const;

/** The same fixed PKCE pair the adapter uses, so a failed run replays exactly. It authorizes nothing beyond the throwaway server. */
const PKCE_VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";
const PKCE_CHALLENGE = createHash("sha256").update(PKCE_VERIFIER).digest("base64url");

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
/** The recovery detail's type (Core, grant lifecycle recovery; packages/core/src/pdpp/lifecycle.ts). */
const LIFECYCLE_RECOVERY_TYPE = "https://pdpp.dev/grant-lifecycle";
const DEFAULT_PURPOSE = "https://pdpp.dev/purpose/personal_analytics";

/**
 * The request a reply answered, as the suite records an exchange: the method, the URL on this server and the header
 * names. The reply's own evidence carries the URL already masked for the report, which the suite cannot read back as
 * a request, so a verdict citing it would show no exchange.
 */
/** The authorization code in an approval's redirect URI, if the approval returned one. */
function codeOf(body: unknown): string | null {
  const redirect = object(body).redirect_uri;
  return typeof redirect === "string" ? new URL(redirect).searchParams.get("code") : null;
}

/** The server's answer as the owner's page relayed it: no request of the kit's is behind it, so it carries no exchange. */
type InProcessResponse = Omit<PdppResponse, "evidence"> & { readonly evidence?: undefined };

function sentRequest(baseUrl: string, path: string, reply: PdppResponse) {
  return {
    method: reply.evidence.request.method,
    url: new URL(path, baseUrl).href,
    headerNames: Object.keys(reply.evidence.request.headers),
  };
}

/** The owner's own reply when the server does not serve a review route; the suite decides what that means. */
function answered(member: string, response: PdppResponse): PdppResponse {
  if (response.status === 200) return response;
  throw new ProductAnswer(member, {
    status: response.status,
    body: response.json,
    headers: response.headers,
    request: { method: response.evidence.request.method, url: response.evidence.request.url },
  });
}

const ms = (value: unknown): number | undefined => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : undefined;
};

type RetainedUntil = { readonly kind?: unknown; readonly value?: unknown };

/** The `retained_until` string the owner reported: a date, `event:<text>` or `unknown`. */
function retainedUntilText(value: unknown): string | undefined {
  const { kind, value: text } = object(value) as RetainedUntil;
  if (kind === "unknown") return "unknown";
  if (kind === "event" && typeof text === "string") return `event:${text}`;
  return kind === "date" && typeof text === "string" ? text : undefined;
}

const ERASURE_STAGES = {
  requested: "recorded",
  sent: "sent",
  receipt_reported: "receipt-reported",
  exception_reported: "retained",
  completion_reported: "completed",
} as const;

/** No caller-supplied origin, primary credentials or main-server state enters the fixture. */
/** Per-case cap on wall-clock waiting in advanceTo; a real-time case keeps its total wait under two minutes. */
const MAX_REAL_WAIT_MS = 100_000;

/**
 * The confidential client the launcher registers on a server started with a secret (scripts/vana-target.sh, through
 * the server's own client registry: `pdpp.clients[].clientSecret`).
 */
export const CONFIDENTIAL_CLIENT_ID = "confidential_probe";

/**
 * Set the disposable server's wall clock back by restarting its process on the same state directory with the shim
 * loaded, and read the time it serves from the `Date` header of its own answer. The elapsed clock is the kit's own
 * monotonic clock, which no shim touches. Offsets add up across calls.
 */
function wallClockControl(process: VanaClockProcess): NonNullable<OwnerLifecycleFixture["rsClock"]> {
  let offsetSeconds = 0;
  return {
    // Named on the clock-rollback result: the shim moves the clock inside this throwaway server's process.
    control: "libfaketime preload",
    rewindWallBy: async (milliseconds) => {
      offsetSeconds -= Math.round(milliseconds / 1000);
      await process.restart(undefined, { wallClockOffsetSeconds: offsetSeconds });
    },
    sample: async () => {
      const answer = await fetch(`${process.baseUrl}/.well-known/oauth-authorization-server/pdpp/v1`);
      await answer.arrayBuffer();
      const wallTimeMs = Date.parse(answer.headers.get("date") ?? "");
      return Number.isFinite(wallTimeMs) ? { wallTimeMs, elapsedMs: performance.now() } : null;
    },
  };
}

function fixtureFor(
  process: VanaClockProcess,
  config: VanaPsConfig & { readonly otherClientId?: string },
  lifetimes?: DeploymentLifetimes,
  /** The secret this server was launched with for its confidential client; absent when it holds none. */
  confidentialSecret?: string,
  /**
   * A second, separately provisioned Personal Server with its own owner. A Personal Server serves exactly one owner
   * (packages/server/src/pdpp/bootstrap.ts:301-325), so a grant of a different owner can only be issued on another
   * server. Absent on the second server itself, which has no further owner to offer.
   */
  otherOwner?: () => Promise<OwnerLifecycleFixture>,
  /** The Account session of the owner this server belongs to, when it is not the run's own owner (the second owner's server). */
  ownerSession?: string,
  /**
   * The operator credential this server was launched with, made for it alone. With it the server mounts the operator's
   * security ending (POST /pdpp/security-endings), which is how a grant is ended for a security reason.
   */
  operatorToken?: string,
): OwnerLifecycleFixture {
  const systemClock = systemClockControl(process.baseUrl);
  // A server started with a short access-token lifetime is waited on for that lifetime and the minute the case keeps
  // past it, plus two minutes of slack for the reads on either side; every other fixture keeps the ordinary cap.
  const maxWaitMs = lifetimes?.accessTokenSeconds === undefined
    ? MAX_REAL_WAIT_MS
    : Math.max(MAX_REAL_WAIT_MS, lifetimes.accessTokenSeconds * 1000 + 180_000);
  const stream = config.streams[0];
  if (!stream) throw stop.fixture("disposable-lifecycle-source", "A declared synthetic stream for the separate Personal Server");
  const openedAt = Date.now();
  let waitedMs = 0;
  /** The state directory the whole-directory copies sit beside; known once the server has been restarted for a copy. */
  let copiedState: string | undefined;
  const fixtureReadings = runProseReadings(globalThis.process.env);
  /** client_secret_basic for the confidential client (RFC 6749 2.3.1: both parts form-urlencoded). */
  const basicFor = (clientId: string, secret: string) =>
    `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`).toString("base64")}`;
  /** The Authorization header a request for this client carries, or none for a public client. */
  const authorizationFor = (clientId: string): Record<string, string> =>
    clientId === CONFIDENTIAL_CLIENT_ID && confidentialSecret !== undefined
      ? { authorization: basicFor(clientId, confidentialSecret) }
      : {};
  const accountOrigin = inAccountEntry() ? globalThis.process.env.PDPP_VANA_ACCOUNT_URL : undefined;
  const accountSession = inAccountEntry() ? (ownerSession ?? globalThis.process.env.PDPP_VANA_ACCOUNT_SESSION) : undefined;
  const adapterFor = (clientId: string) => {
    const made = new VanaPsAdapter({
    // In Account entry this server has Account's page in front of it: the adapter opens its grants there.
    ...(accountOrigin && accountSession ? { account: { origin: accountOrigin, sessionCookie: accountSession, personalServerOrigin: process.baseUrl } } : {}),
    baseUrl: process.baseUrl,
    clientId,
    ...(clientId === CONFIDENTIAL_CLIENT_ID && confidentialSecret !== undefined && { clientSecret: confidentialSecret }),
    // Read at each use: a restart gives the server a new boot credential.
    get ownerBootstrapToken() { return process.ownerBootstrapToken; },
    redirectUri: process.redirectUri,
    sourceId: process.sourceId,
    captureTokenExchanges: true,
    capabilities: config.capabilities,
    roles: config.roles,
    streams: [stream],
    targetId: config.targetId,
    targetVersion: config.targetVersion,
    ...(config.purposeCode && { purposeCode: config.purposeCode }),
    });
    const page = inAccountEntry() ? ownerPageFor(process.baseUrl) : undefined;
    if (page) made.attachOwnerPage(page);
    return made;
  };
  const adapter = adapterFor(process.clientId);
  const childWrites = childWriteFault(process);
  // While a child-write fault is attached, minting a token would fail with it: the token minted before is used.
  const ownerBearer = async () => childWrites.heldOwnerToken() ?? (await adapter.ownerToken());
  // The second ordinary client the launcher registers on this server, if the target names one.
  const roster = vanaClientRoster(process.clientId, config.otherClientId, LIFECYCLE_EXPIRY_CLIENT_ID);

  const ownerPost = async (path: string, body: Readonly<Record<string, unknown>>) => {
    const owner = await ownerBearer();
    if (!owner) throw stop.fixture("disposable-lifecycle-owner", "An owner token for the synthetic source of the separate server");
    return await pdppRequest(process.baseUrl, path, {
      method: "POST",
      token: owner,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  };

  // The token the fixture's revokeToken is sending now; the in-request kill holds only that request.
  let revokingToken: string | undefined;
  const ownerGet = async (path: string) => {
    const owner = await ownerBearer();
    if (!owner) throw stop.fixture("disposable-lifecycle-owner", "An owner token for the synthetic source of the separate server");
    return await pdppRequest(process.baseUrl, path, { token: owner });
  };

  // What an ending needs to be pressed on Account's screen: the server's own review of it, and whether a fault is armed for it.
  const endingOnScreen: EndingDeps = {
    baseUrl: process.baseUrl,
    sourceId: process.sourceId,
    affected: affectedReader((path) => ownerGet(path)),
    timed: () => childWrites.heldOwnerToken() !== undefined || timedWindowOpen(process.baseUrl),
    endsSoon: endingSoonReader((path) => ownerGet(path)),
  };

  const parsedOrText = (text: string): unknown => {
    try {
      return JSON.parse(text || "null");
    } catch {
      return text;
    }
  };

  // The instruction the server stored for a grant's deletion request, as the owner's own grant view states it
  // (ErasureOwnerView: instruction_id and requested_at). A screen shows no instruction; the server's record of it is read after.
  const storedInstruction = async (grantId: string): Promise<{ id: string; acceptedAt: number } | undefined> => {
    const reply = await ownerGet("/pdpp/v1/grants");
    if (reply.status !== 200) return undefined;
    const entry = (Array.isArray(object(reply.json).grants) ? (object(reply.json).grants as unknown[]) : []).map(object).find((grant) => grant.grant_id === grantId);
    const erasure = object(object(entry?.lifecycle).erasure);
    const acceptedAt = ms(erasure.requested_at);
    return typeof erasure.instruction_id === "string" && erasure.instruction_id.trim() !== "" && acceptedAt !== undefined ? { id: erasure.instruction_id, acceptedAt } : undefined;
  };

  const detail = {
    type: DATA_ACCESS_TYPE,
    source: { id: process.sourceId },
    purpose_code: config.purposeCode ?? DEFAULT_PURPOSE,
    access_mode: "continuous",
    streams: [{ name: stream.name, fields: [...stream.fields] }],
  } as const;

  // A fixture names its parties by label ("fixture-a"). This server holds one client and one owner, so the first
  // label of each kind is that one party; a second, different label is a party the server cannot provide.
  const labels = { client: new Set<string>(), owner: new Set<string>() };
  const bindLabel = (kind: "client" | "owner", label: string | undefined) => {
    if (label === undefined || (kind === "client" && label === process.clientId) || labels[kind].has(label)) return;
    // A refused second party is not recorded, so the first party keeps working after the refusal.
    if (labels[kind].size > 0)
      throw stop.control("lifecycleDeployment.issue.identity", `A second separately provisioned ${kind} in this fixture`);
    labels[kind].add(label);
  };

  // Recovery is the owner's request made as the client that holds the grant: the primary client or the expiry client.
  const recoveryClient = (member: string, clientId: string) => {
    if (clientId !== LIFECYCLE_EXPIRY_CLIENT_ID) sameClient(member, clientId);
    return clientId;
  };

  const sameClient = (member: string, clientId: string) => {
    if (clientId !== process.clientId)
      throw stop.control(member, "A separately provisioned client in this fixture");
  };

  /**
   * The owner's ordinary authorization request, carried as far as the server takes it: authorize, review,
   * approve, exchange the code. A refusal at any step is the answer returned, unchanged.
   */
  const approvedCode = async (
    details: readonly Readonly<Record<string, unknown>>[],
    clientId: string = process.clientId
  ): Promise<{ readonly code: string } | { readonly refused: PdppResponse | InProcessResponse }> => {
    if (inAccountEntry()) {
      // Account entry: the app pushes this request to Account and the owner approves on Account's page; the code comes back
      // through the app's callback. A request Account's page cannot take, or a server with no page in front of it, is "not run".
      const page = ownerPageFor(process.baseUrl);
      if (!page) throw stop.control("account-entry.owner-page", `Vana Account's owner page in front of the separate server (${process.baseUrl})`);
      const outcome = await accountGrant(
        { page, http: fetch, tokenEndpoint: `${process.baseUrl}/pdpp/v1/token` },
        {
          server: process.baseUrl,
          parameters: {
            client_id: clientId,
            redirect_uri: process.redirectUri,
            code_challenge: PKCE_CHALLENGE,
            code_challenge_method: "S256",
            client_display: { name: "pdpp-conformance-suite" },
            authorization_details: details,
          },
          verifier: PKCE_VERIFIER,
          redeem: false,
        }
      );
      if (outcome.kind === "granted") return { code: outcome.code };
      // The server's refusal of the owner's approval, as Account's approve route relays it, is the answer the app's
      // grant request ended on (for example 502 while the history is not current). No request of the kit's is behind it.
      if (outcome.kind === "answered" && outcome.decision.kind === "answered") {
        // Account's approve route reports any 5xx of the server as 502 transport_unavailable, which hides that the server
        // answered. The server's own reply to that approval is in the recording proxy in front of it (Account calls the
        // server's published origin), so the refusal is read there, as the server sent it. Nothing is built here.
        const session = /\/api\/pdpp-consent\/([^/?]+)\/approve/u.exec(outcome.decision.request?.url ?? "")?.[1];
        const served = session === undefined
          ? undefined
          : process.proxy.exchanges().findLast((exchange) => exchange.method === "POST" && exchange.path === `/pdpp/v1/authorize/${session}/approve`);
        const text = served?.status !== undefined && served.responseBody ? served.responseBody.toString() : outcome.decision.body;
        const status = served?.status !== undefined && served.responseBody ? served.status : outcome.decision.status;
        const bytes = new TextEncoder().encode(text);
        return {
          refused: {
            status,
            body: bytes,
            headers: new Headers(),
            json: (() => {
              try {
                return JSON.parse(text) as unknown;
              } catch {
                return undefined;
              }
            })(),
            text,
          },
        };
      }
      // Account's typed refusal of the pushed request is what the app was told: the request ended there.
      if (outcome.kind === "unreachable" && outcome.pushRefusal) {
        const body = JSON.stringify(outcome.pushRefusal.errorCode ? { error: outcome.pushRefusal.errorCode } : {});
        return {
          refused: {
            status: outcome.pushRefusal.status,
            body: new TextEncoder().encode(body),
            headers: new Headers(),
            json: JSON.parse(body) as unknown,
            text: body,
          },
        };
      }
      throw stop.control(
        "account-entry.grant",
        outcome.kind === "unreachable"
          ? outcome.reason
          : outcome.kind === "answered"
            ? `Account did not give the app a code: the page's decision ended as ${JSON.stringify(outcome.decision).slice(0, 300)}`
            : `Account did not give the app a code (${outcome.kind})`
      );
    }
    const owner = await ownerBearer();
    if (!owner) throw stop.fixture("disposable-lifecycle-owner", "An owner token for the synthetic source of the separate server");
    const opened = await pdppRequest(process.baseUrl, "/pdpp/v1/authorize", {
      method: "POST",
      token: owner,
      headers: JSON_BODY,
      body: JSON.stringify({
        client_id: clientId,
        redirect_uri: process.redirectUri,
        code_challenge: PKCE_CHALLENGE,
        code_challenge_method: "S256",
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: details,
      }),
    });
    const sessionId = object(opened.json).session_id;
    if (opened.status !== 201 || typeof sessionId !== "string") return { refused: opened };
    const session = encodeURIComponent(sessionId);

    const reviewed = await pdppRequest(process.baseUrl, `/pdpp/v1/authorize/${session}/review`, { token: owner });
    if (reviewed.status !== 200) return { refused: reviewed };
    const review = object(reviewed.json);
    const digest = object(review.review ?? review.recovery).review_digest;

    const approved = await pdppRequest(process.baseUrl, `/pdpp/v1/authorize/${session}/approve`, {
      method: "POST",
      token: owner,
      headers: JSON_BODY,
      body: JSON.stringify(typeof digest === "string" ? { review_digest: digest } : {}),
    });
    const code = codeOf(approved.json);
    return approved.status === 200 && code ? { code } : { refused: approved };
  };

  /** The code exchange at the token endpoint, as the named public client, with the request's redirect URI and verifier. */
  const redeemCode = async (code: string, clientId: string) =>
    await pdppRequest(process.baseUrl, "/pdpp/v1/token", {
      method: "POST",
      headers: FORM,
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: process.redirectUri,
        code_verifier: PKCE_VERIFIER,
      }).toString(),
    });

  /** What the recovery cases read after an approval: the approving client redeems the code, a second approval is redeemed by another client. */
  const afterRecoveryApproval = async (
    code: string,
    answer: { readonly status: number; readonly body: unknown; readonly request: CapturedRequest },
    details: readonly Readonly<Record<string, unknown>>[]
  ) => {
    // The server keeps one stored row as both the approval artifact and the retained consent evidence: the
    // approval inserts it (packages/core/src/pdpp/lifecycle.ts, approveRecovery) and its only reader is the code
    // redemption (packages/core/src/pdpp/lifecycle-store.ts, consumeRecoveryCode). So that row is observed from
    // outside through the token route, and there is no second, independent retained capture.
    // (a) The approving client redeems the code; the token response names the stored grant set.
    const redeemed = await redeemCode(code, process.clientId);
    const element = list(object(redeemed.json).authorization_details).find(
      (entry) => entry.type === LIFECYCLE_RECOVERY_TYPE
    );
    const grantIds = Array.isArray(element?.grant_ids) && element.grant_ids.every((id) => typeof id === "string")
      ? (element.grant_ids as string[])
      : undefined;
    // (b) A fresh code from a second approval of the same request, redeemed as another registered public client
    // with the same redirect URI and verifier. A fresh code because a redemption with the wrong client also
    // uses the code up (consumeRecoveryCode marks it redeemed before it compares the client), so a refusal of
    // the code the approving client already redeemed would show single use, not the client binding.
    const second = await approvedCode(details, process.clientId);
    const foreign = "code" in second ? await redeemCode(second.code, LIFECYCLE_EXPIRY_CLIENT_ID) : undefined;
    return {
      ...answer,
      oneStoredRow: true as const,
      redemption: { status: redeemed.status, body: redeemed.json, request: sentRequest(process.baseUrl, "/pdpp/v1/token", redeemed) },
      ...(redeemed.status === 200 && grantIds && { approved: { clientId: process.clientId, grantIds } }),
      ...(foreign && {
        foreignRedemption: {
          clientId: LIFECYCLE_EXPIRY_CLIENT_ID,
          status: foreign.status,
          body: foreign.json,
          request: sentRequest(process.baseUrl, "/pdpp/v1/token", foreign),
        },
      }),
  };
  };

  // The grants a recovery review lists, as the recovery cases read them.
  const recoveryRows = (recovery: Readonly<Record<string, unknown>>) =>
    list(recovery.grants).flatMap((grant) => {
      const client = object(grant.client).client_id;
      return typeof grant.grant_id === "string" && typeof client === "string" && typeof grant.source_id === "string" &&
        typeof grant.issued_at === "string"
        ? [{
            grantId: grant.grant_id,
            clientId: client,
            sourceId: grant.source_id,
            purpose: String(grant.purpose_description ?? grant.purpose_code),
            issuedAt: grant.issued_at,
          }]
        : [];
    });

  // One line per staged recovery request beside the run's page captures: its shape and where Account's page took it.
  const noteStaged = (details: readonly Readonly<Record<string, unknown>>[], ended: string) => {
    const dir = globalThis.process.env.PDPP_VANA_PAGE_DIR;
    if (!dir) return;
    try {
      appendFileSync(join(dir, "recovery-staged.jsonl"), `${JSON.stringify({ details, ended: ended.slice(0, 200) })}\n`);
    } catch {
      // A diagnostic line is never worth a request.
    }
  };

  // Account entry: the app pushes the recovery request to Account and the owner reviews and approves it on Account's page.
  // What the app learns is Account's: its pushed-request answer, the page's review, and the callback the page sends the
  // browser to. A request Account never takes up, or a signed-out owner (Account's page is the owner's sign-in), is "not run".
  const stageAtAccount = async (
    ownerId: string | null,
    details: readonly Readonly<Record<string, unknown>>[]
  ) => {
    if (ownerId !== null) bindLabel("owner", ownerId);
    const page = ownerPageFor(process.baseUrl);
    if (!page) throw stop.control("account-entry.owner-page", `Vana Account's owner page in front of the separate server (${process.baseUrl})`);
    const accountBase = accountOrigin ?? "";
    const pushed = { method: "POST", url: `${accountBase}/api/pdpp/par`, headerNames: ["content-type"] } as const;
    const parameters = {
      client_id: process.clientId,
      redirect_uri: process.redirectUri,
      code_challenge: PKCE_CHALLENGE,
      code_challenge_method: "S256",
      client_display: { name: "pdpp-conformance-suite" },
      authorization_details: details,
      state: "vana-recovery-state",
    };
    if (ownerId === null) {
      // No owner session: a browser without Account's session cookie opens the pushed request. Account's own answer to that
      // visit is the staged answer; no review is read and none can be approved.
      const visit = await page.visitSignedOut(parameters);
      if (visit.kind === "visited")
        return {
          status: visit.status,
          body: visit.location ? { location: visit.location } : undefined,
          request: { method: "GET", url: visit.url, headerNames: [] } as const,
        };
      if (visit.pushRefusal)
        return { status: visit.pushRefusal.status, body: visit.pushRefusal.errorCode ? { error: visit.pushRefusal.errorCode } : undefined, request: pushed };
      throw stop.control("account-entry.grant", `Account did not take the recovery request up (${visit.reason})`);
    }
    const opened = await page.open(parameters, undefined, true);
    noteStaged(details, opened.kind === "review" ? "review" : opened.pushRefusal ? `push ${opened.pushRefusal.status}` : opened.returned ? `returned ${opened.returned.replace(/code=[^&]*/u, "code=…")}` : opened.reason);
    if (opened.kind !== "review") {
      if (opened.pushRefusal) {
        const { status, errorCode } = opened.pushRefusal;
        return { status, body: errorCode ? { error: errorCode } : undefined, request: pushed };
      }
      if (opened.returned) {
        const error = new URL(opened.returned).searchParams.get("error");
        return {
          status: 302,
          body: error ? { error } : { callback_without_error: true },
          request: { method: "GET", url: opened.returned, headerNames: [] } as const,
        };
      }
      throw stop.control("account-entry.grant", `Account did not take the recovery request up (${opened.reason})`);
    }
    const { review } = opened;
    const recovery = object(object(review.envelope).recovery);
    const base = { status: 201, body: undefined, request: pushed };
    // What the page tells the owner, and the server's own record of each source's name (read with the server's boot
    // credential, as its owner route accepts it), so the case compares the words on the page with what the server holds.
    const recorded = await pdppRequest(process.baseUrl, "/pdpp/v1/owner/sources", { token: process.ownerBootstrapToken });
    const reading = review.recoveryReading
      ? {
          page: {
            screen: {
              status: 200,
              body: review.recoveryReading,
              request: { method: "GET", url: `${accountBase}/pdpp/authorize`, headerNames: [] } as const,
            },
            sources: { status: recorded.status, body: recorded.json, request: sentRequest(process.baseUrl, "/pdpp/v1/owner/sources", recorded) },
          },
        }
      : {};
    return {
      ...base,
      review: {
        ...reading,
        grants: recoveryRows(recovery),
        exchange: {
          request: { method: "GET", url: `${accountBase}/api/pdpp-recovery/${encodeURIComponent(review.session)}/review`, headerNames: [] } as const,
          status: 200,
          body: review.envelope,
        },
        ...recoveryProse(recovery.statement),
      },
      approve: async () => {
        const decision = await review.decide("approve");
        if (decision.kind !== "redirect")
          return {
            status: decision.kind === "answered" ? decision.status : 0,
            body: decision.kind === "answered" ? decision.body : undefined,
            request: pushed,
          };
        const code = new URL(decision.location).searchParams.get("code");
        const answer = { status: 200, body: { redirect: decision.location }, request: { method: "GET", url: decision.location, headerNames: [] } as const };
        if (!code) return { ...answer, status: 302 };
        return await afterRecoveryApproval(code, answer, details);
      },
    };
  };

  const authorizeResponse = async (
    details: readonly Readonly<Record<string, unknown>>[],
    clientId: string = process.clientId
  ): Promise<PdppResponse | InProcessResponse> => {
    const approved = await approvedCode(details, clientId);
    return "code" in approved ? await redeemCode(approved.code, clientId) : approved.refused;
  };

  const authorize = async (details: readonly Readonly<Record<string, unknown>>[], clientId?: string): Promise<{
    readonly status: number;
    readonly body: unknown;
    readonly request?: CapturedRequest;
  }> => {
    const response = await authorizeResponse(details, clientId);
    return { status: response.status, body: response.json, ...(response.evidence && { request: response.evidence.request }) };
  };

  /** Account entry only: the decommission review through Account's screen and route; undefined in the default setup. */
  const accountDecommission = (): { url: string; read: () => Promise<PdppResponse> } | undefined => {
    if (!inAccountEntry()) return undefined;
    const accountOrigin = (globalThis.process.env.PDPP_VANA_ACCOUNT_URL ?? "").replace(/\/$/u, "");
    return {
      url: `${accountOrigin}${ACCOUNT_DECOMMISSION_PATH}`,
      read: () => {
        const sessionCookie = ownerSession ?? globalThis.process.env.PDPP_VANA_ACCOUNT_SESSION;
        if (!(accountOrigin && sessionCookie)) {
          throw stop.control("account-entry.owner-page", "Vana Account's origin and the owner's session to read the decommission review");
        }
        return accountDecommissionReply({
          accountOrigin,
          sessionCookie,
          page: ownerPageFor(process.baseUrl),
          sourceId: process.sourceId,
          personalServerOrigin: new URL(process.baseUrl).origin,
          served: () => ownerGet("/pdpp/v1/owner/decommission"),
          ownerToken: ownerBearer,
        });
      },
    };
  };

  /**
   * Account entry: the owner's durability and "pending" notice is what Account's grants screen shows, not the server's JSON.
   * A screen with no durability statement is declared absent; the case then fails on what the owner is shown.
   */
  const ownerNoticeOnAccount = <E extends ReturnType<typeof vanaErasureEvidence>>(evidence: E): E => {
    if (!inAccountEntry()) return evidence;
    return {
      ...evidence,
      durabilityNotice: async () => {
        const notice = await noticeOnAccount(process.baseUrl, process.sourceId);
        const ownerSurfacesRead = [`${(globalThis.process.env.PDPP_VANA_ACCOUNT_URL ?? "").replace(/\/$/u, "")}/apps`] as const;
        return notice.durability.length > 0
          ? { ownerSurfacesRead, prose: notice.durability, ...(notice.pending.length > 0 && { pending: notice.pending }) }
          : { absent: true as const, ownerSurfacesRead };
      },
    };
  };

  /** One grant's row of the owner's review, read from the routes the owner's own app reads. */
  const ownerRows = async (
    action: "disconnect" | "narrow" | "erasure" | "ending",
    grantIds: readonly string[]
  ): Promise<LifecycleOwnerView["grants"]> => {
    const query = new URLSearchParams({ action: action === "narrow" ? "narrowing" : "revoke" });
    for (const id of grantIds) query.append("grant_id", id);
    const listing = answered("ownerReview", await ownerGet("/pdpp/v1/grants"));
    const affectedReply = await ownerGet(`/pdpp/v1/owner/grants/affected?${query.toString()}`);
    // While the history is not current the product refuses to list the affected set (503 temporarily_unavailable,
    // "name each grant and its disposition instead": packages/core/src/pdpp-http/pdpp-auth.ts, GET /owner/grants/affected).
    // The affected set only supplies the choices of a row. The listing alone carries the pending stage, so a 503 here
    // leaves the row without choices and is not an error of the review.
    const affected =
      affectedReply.status === 503 && object(affectedReply.json).error === "temporarily_unavailable"
        ? affectedReply
        : answered("ownerReview", affectedReply);
    const history = object(object(listing.json).history);
    const pending = new Set(
      list(history.pending_actions).flatMap((entry) => list(entry.grants).map((grant) => grant.grant_id))
    );
    const options = new Map(list(object(affected.json).grants).map((grant) => [grant.grant_id, grant]));
    // Account entry: a request the server calls pending is pending to the owner only when Account's screen shows it so.
    // The grants the server calls pending are looked for on the screen; one it does not show is returned with no stage, and
    // the case's own check says the request was not shown as pending.
    const serverPending = grantIds.filter((id) => {
      const row = list(object(listing.json).grants).find((candidate) => candidate.grant_id === id);
      return pending.has(id) || object(object(row).lifecycle).evidence === "pending";
    });
    const shownPending =
      inAccountEntry() && serverPending.length > 0
        ? await pendingShownOnAccount(process.baseUrl, process.sourceId, serverPending)
        : undefined;
    const pendingStage = (id: string): "pending" | undefined => (shownPending === undefined || shownPending.has(id) ? "pending" : undefined);
    return grantIds.flatMap((grantId) => {
      const grant = list(object(listing.json).grants).find((row) => row.grant_id === grantId);
      // While the history is lost the listing has no grant rows; the owner's accepted action is shown under
      // history.pending_actions, which is where the pending stage of the grant comes from.
      if (!grant) {
        if (!pending.has(grantId)) return [];
        const shown = pendingStage(grantId);
        return [{ grantId, choices: [], ...(shown && { stage: shown }) }];
      }
      const lifecycle = object(grant.lifecycle);
      const erasure = object(lifecycle.erasure);
      const stages = object(erasure.stages);
      const exceptions = list(stages.exceptions);
      const latest = typeof erasure.latest_stage === "string"
        ? ERASURE_STAGES[erasure.latest_stage as keyof typeof ERASURE_STAGES]
        : undefined;
      const disposition = lifecycle.disposition;
      // Why the grant ended, when it did (OwnerGrantLifecycleView.ending, packages/core/src/pdpp/lifecycle.ts:1525-1565).
      const ending = object(lifecycle.ending);
      const stage = pending.has(grantId) || lifecycle.evidence === "pending"
        ? pendingStage(grantId)
        : latest ?? (disposition === "keep" ? "recorded" : disposition === "offered" ? "offered" : undefined);
      const entry = options.get(grantId);
      const locked = entry?.disposition_locked;
      const choices = typeof locked === "string"
        ? [locked]
        : Object.keys(object(entry?.options)).filter((choice) => choice === "keep" || choice === "delete");
      const receipt = ms(object(stages.receipt_reported).reported_at);
      const deletionDate = ms(erasure.deletion_due_by);
      const retained = exceptions.flatMap((exception) => {
        const retainedUntil = retainedUntilText(exception.retained_until);
        const reportedAt = ms(exception.reported_at);
        return retainedUntil === undefined || reportedAt === undefined
          ? []
          : [{
              retainedUntil,
              reportedAt,
              ...(typeof exception.retention_basis === "string" && { basis: exception.retention_basis }),
              ...(typeof exception.retention_scope === "string" && { scope: exception.retention_scope }),
            }];
      });
      const latestRetained = retained.at(-1);
      // The affected set says per grant whether the action ends it or records a disposition for it (`effect`).
      const effect = entry?.effect === "end" || entry?.effect === "record" ? entry.effect : undefined;
      return [{
        grantId,
        choices,
        ...(effect && { effect }),
        // The owner is shown the operator's own words for a security ending (Account's row gives them), the code otherwise.
        ...(typeof ending.reason === "string" && ending.reason.trim() !== "" && {
          reason: ending.reason === "security" && typeof ending.detail === "string" && ending.detail.trim() !== "" ? ending.detail : ending.reason,
        }),
        ...((disposition === "keep" || disposition === "delete") && { selected: disposition }),
        ...(stage && { stage }),
        ...(receipt !== undefined && { receipt }),
        ...(deletionDate !== undefined && { deletionDate }),
        ...(latestRetained && { retainedUntil: latestRetained.retainedUntil, retainedHistory: retained }),
      }];
    });
  };

  /** The decommission review: each grant's disposition stage and the warning for an undelivered deletion. */
  const decommissionRows = async (grantIds: readonly string[]): Promise<LifecycleOwnerView["grants"]> => {
    // Account entry: the owner reads the review on Account's screen, so the rows are Account's reply, read after the page
    // was found to show what the server holds (vana-account-screens.ts).
    const accountView = accountDecommission();
    const view = answered("ownerReview", accountView ? await accountView.read() : await ownerGet("/pdpp/v1/owner/decommission"));
    return list(object(view.json).grants).flatMap((row) => {
      const grantId = row.grant_id;
      if (typeof grantId !== "string" || !grantIds.includes(grantId)) return [];
      const stage = typeof row.stage === "string" ? row.stage.replaceAll("_", "-") : undefined;
      return [{
        grantId,
        choices: Object.keys(object(row.options)).filter((choice) => choice === "keep" || choice === "delete"),
        ...((row.disposition === "keep" || row.disposition === "delete") && { selected: row.disposition }),
        ...(stage && { stage: stage as NonNullable<LifecycleOwnerView["grants"][number]["stage"]> }),
        ...(typeof row.warning === "string" && { deliveryWarning: row.warning }),
      }];
    });
  };

  const seedOnce = vanaLifecycleSeed({ baseUrl: () => process.baseUrl, ownerBootstrapToken: () => process.ownerBootstrapToken, http: fetch, sourceId: process.sourceId, stream: stream.name });
  // The product's declared way to complete a recovery (packages/core/src/pdpp-http/pdpp-auth.ts:2622), as the owner
  // calls it as the whole-server owner: every grant still active is ended with the disposition "keep". This is the separate server only, so the
  // product's own product-data write and ended grants are its behaviour under observation; the measured server never
  // receives this request. The route takes the whole-server owner, which on this server is the boot credential the
  // owner token mint also takes (a source-scoped owner token is refused there).
  const reestablishHistory = async () => {
    const reply = await viaServerRoute(
      { action: "operator", route: "POST /pdpp/v1/owner/lifecycle/reestablish", site: "vana-ps-lifecycle.reestablishHistory", why: WHY.operator },
      () =>
        pdppRequest(process.baseUrl, "/pdpp/v1/owner/lifecycle/reestablish", {
          method: "POST",
          token: process.ownerBootstrapToken,
          headers: JSON_BODY,
          body: JSON.stringify({ disposition: "keep" }),
        })
    );
    return { status: reply.status, body: reply.json, request: reply.evidence?.request };
  };
  // The owner's ordinary approval, stopping before the code exchange (vana-ps-store-restore-hook.ts).
  const staging = {
    baseUrl: process.baseUrl,
    clientId: process.clientId,
    redirectUri: process.redirectUri,
    // Read at each use: the adapter mints from the current boot credential, so a restart cannot leave a stale one.
    ownerToken: () => adapter.ownerToken(),
    detail,
    pkce: { verifier: PKCE_VERIFIER, challenge: PKCE_CHALLENGE },
    // D1a: a second redemption after the database-only restore is judged after the owner's
    // declared recovery, the same reestablishHistory the sibling restore cases use.
    reestablish: reestablishHistory,
  };
  // Requested boot inputs are not evidence. Share only a value witnessed on an actual
  // issuance in this fixture and remove it if a subsequent issuance does not corroborate it.
  const observedLifetimes: { accessTokenSeconds?: number } = {};
  const expectedAccessLifetime = lifetimes?.accessTokenSeconds;
  /**
   * A grant of a different owner: the owner's ordinary grant flow on the second server. The kit observes, before it
   * returns the grant, that the second server's own owner reads it active, that this server does not know it, and
   * that the two owners are different subjects. Each of those reads is the product's own introspection answer.
   */
  const issueForOtherOwner = async (
    options: Parameters<OwnerLifecycleFixture["issue"]>[0]
  ): Promise<Awaited<ReturnType<OwnerLifecycleFixture["issue"]>>> => {
    const other = await otherOwner!();
    const { ownerId: _label, client: _client, ...rest } = options;
    const grant = await other.issue(rest);
    if (!grant) return null;
    const theirs = object(await other.introspect?.(grant.accessToken));
    const here = object((await adapter.coLocatedIntrospect(grant.accessToken))?.json);
    const ownerHere = await adapter.ownerToken();
    const ownerSubjectHere = ownerHere ? object((await adapter.coLocatedIntrospect(ownerHere))?.json).subject_id : undefined;
    if (!isOtherOwnersCredential({ theirs, here, ownerSubjectHere, grantId: grant.grantId })) {
      throw stop.fixture(
        "recovery-independent-owner-client-contrasts",
        "A grant the second server's own owner reads as active, that this server's owner reads as unknown, held by a different subject"
      );
    }
    return grant;
  };

  const fixture: OwnerLifecycleFixture = {
    ...(expectedAccessLifetime !== undefined && { lifetimes: observedLifetimes }),
    metadataUrl: `${process.baseUrl}/.well-known/oauth-authorization-server/pdpp/v1`,
    registeredRedirectUri: process.redirectUri,
    ordinaryDetail: detail,
    // The product's own answer to a request for a package: one authorization naming two grant details, made through the
    // same authorize route as an ordinary grant. The decoded reply is what the suite reads; nothing is declared here.
    packageRequestReply: async () => {
      const reply = await authorizeResponse([detail, detail]);
      return { url: `${process.baseUrl}/pdpp/v1/authorize`, status: reply.status, body: reply.json };
    },
    now: Date.now,
    // The product runs on its real clock and is never moved. A case whose instants start after this fixture opened
    // (a real-time case, T0 = its own start) waits in wall-clock time until the instant, capped per case. Any other
    // instant (a fixed virtual date earlier than the open) is still refused as a control gap, as before.
    advanceTo: async (at: number) => {
      const wait = at - Date.now();
      if (at < openedAt || waitedMs + Math.max(wait, 0) > maxWaitMs)
        throw stop.control("lifecycleDeployment.open.advanceTo", REAL_CLOCK);
      if (wait <= 0) return;
      waitedMs += wait;
      await new Promise((resolve) => setTimeout(resolve, wait));
    },
    // The copies a whole-directory restore takes sit beside the state directory and are removed with the server.
    close: async () => {
      closeTimedWindows(process.baseUrl);
      try {
        await process.close();
      } finally {
        if (copiedState) await rm(wholeStoreCopies(copiedState), { recursive: true, force: true });
      }
    },
    // The operator's copy and restore of the whole data directory, database and anchor together (Core 1814: a path the
    // deployment does not declare detected), made on this disposable server only.
    wholeStore: wholeStoreBackup({
      restart: (whileStopped) =>
        process.restart(async (stateDir) => {
          copiedState = stateDir;
          await whileStopped?.(stateDir);
        }),
    }),
    detectedRestorePaths: DETECTED_RESTORE_PATHS,
    ...(fixtureReadings && { proseReadings: fixtureReadings }),
    // The launcher's own stop and start of the disposable server on its state directory (vana-ps-clock-process.ts).
    restartFromDurableHistory: async () => {
      // The fault is for the interrupted request only: the tracer is gone before the server stops and starts again.
      await childWrites.detach();
      await process.restart();
    },
    ...childWrites.members,
    // The server's wall clock is set back from outside, on this throwaway process only (libfaketime loaded into it by
    // the launcher), so the case sees a real clock discontinuity in the product's own time. The offer exists only
    // where the shim is installed.
    ...(existsSync(FAKETIME_LIBRARY) && { rsClock: wallClockControl(process) }),
    // The machine's own system clock, set back from outside the product, only on a throwaway machine the operator marked
    // (vana-ps-system-clock.ts). The fixture's close puts it forward again.
    ...(systemClock && { systemClock }),
    // One stored grant given a record this build does not support while the server is stopped (vana-ps-persisted-reader.ts).
    openPersistedAuthorization: persistedReaderMember(process),
    // The case's own lifecycle request goes through the proxy the server's published origin names; the proxy
    // pauses it after it arrives and before the server sees it, then forwards it unchanged.
    holdLifecycleRequest: async (operation) => {
      const hold = process.proxy.hold((request) => classifyLifecycleRequest(request) === operation);
      // The held request ends on the client's own request timeout; until it is released the owner's actions stay on their route.
      const closeWindow = openTimedWindow(Date.now() + HELD_REQUEST_LIMIT_MS, process.baseUrl);
      void hold.started.then((started) => {
        if (!started) closeWindow();
      }, closeWindow);
      return {
        started: hold.started,
        release: async () => {
          // The window stays open until the release has finished: the held request is still in flight until then.
          try {
            return await hold.release();
          } finally {
            closeWindow();
          }
        },
      };
    },
    issue: async (options) => {
      delete observedLifetimes.accessTokenSeconds;
      if (options.clientAuthentication === "confidential" && confidentialSecret === undefined)
        throw stop.control("lifecycleDeployment.issue.identity", "A separately provisioned confidential client in this fixture");
      const issuingClient = options.clientAuthentication === "confidential"
        ? CONFIDENTIAL_CLIENT_ID
        : roster.clientFor(options.client);
      if (issuingClient === undefined)
        throw stop.control("lifecycleDeployment.issue.identity", "A second separately provisioned client in this fixture");
      if (otherOwner !== undefined && options.ownerId !== undefined && labels.owner.size > 0 && !labels.owner.has(options.ownerId)) {
        return await issueForOtherOwner(options);
      }
      bindLabel("owner", options.ownerId);
      if (options.refresh === false && options.accessMode !== "single_use")
        throw stop.control("lifecycleDeployment.issue.refresh", "A continuous client configuration that does not issue refresh tokens");

      const requestedExpiresAt = options.expiresAt;
      // Single-use observations (AS-10) report the server's ordinary lifetimes. Requests with a token deadline
      // retain the exact-match gate below: the kit cannot configure access-token lifetime independently.
      const observesServerLifetimes = options.accessMode === "single_use" && options.tokenExpiresAt === undefined;
      // The expiry client's lifetime is operator configuration fixed at boot, so the requested ending is a lower bound
      // and the ending the grant answers is the deadline. No boot is restarted: a grant lifetime is per registered
      // client, and no other client's lifetime changes here.
      const onExpiryClient = issuingClient === LIFECYCLE_EXPIRY_CLIENT_ID;
      const requestedAt = Date.now();
      await seedOnce();
      const issuer = issuingClient === process.clientId ? adapter : adapterFor(issuingClient);
      const issued = await issuer.issueGrant({
        streams: [{ name: stream.name, fields: options.fields ?? stream.fields }],
        ...(options.accessMode && { accessMode: options.accessMode }),
        ...(options.retentionDays !== undefined && {
          retention: { maxDuration: `P${options.retentionDays}D`, onExpiry: "delete" },
        }),
      });
      const answeredAt = Date.now();
      if (!issued) return null;

      const token = object(issued.tokenResponseBody);
      const details: unknown[] = Array.isArray(token.authorization_details) ? token.authorization_details : [];
      const approval = object(details[0]).grant;
      const grant = object(approval);
      const expires = grant.expires_at;
      const streams: unknown[] = Array.isArray(grant.streams) ? grant.streams : [];
      const fields = object(streams.find((entry) => object(entry).name === stream.name)).fields;
      const inspection = object((await adapter.coLocatedIntrospect(issued.accessToken))?.json);
      // An app with no registered lifetime and no default lifetime (`pdpp.defaultGrantLifetimeSeconds` null) has a grant
      // with no `expires_at`: the product's own answer is that this grant has no end. That is observed
      // (the approved grant has no ending and the token still reports its own), so the grant's end is infinite. A
      // request that names a grant ending, and the expiry client, still need the product to answer one.
      const grantHasNoEnd = expires === undefined && !onExpiryClient && requestedExpiresAt === undefined;
      const expiresAt = typeof expires === "string" ? Date.parse(expires) : grantHasNoEnd ? Number.POSITIVE_INFINITY : NaN;
      if ((!Number.isFinite(expiresAt) && !grantHasNoEnd) ||
        inspection.active !== true || typeof inspection.exp !== "number" || !Number.isFinite(inspection.exp))
        throw stop.fixture("disposable-lifecycle-expiry", "Independently observed grant and token expiry on the disposable server");
      // A single-use response carries no refresh token (Core AS item 20); the case reads the observed body itself.
      if (options.refresh === true && options.accessMode !== "single_use" && typeof token.refresh_token !== "string")
        throw stop.fixture("disposable-lifecycle-refresh", "The observed response did not issue a refresh token for this fixture");

      if (onExpiryClient && expiresAt <= requestedAt) throw stop.control(
        "lifecycleDeployment.issue.lifetimes",
        `The expiry client's grant ended ${new Date(expiresAt).toISOString()}, which is not after its issuance at ${new Date(requestedAt).toISOString()}.`,
      );
      if (
        (requestedExpiresAt !== undefined && !observesServerLifetimes && !onExpiryClient && requestedExpiresAt !== expiresAt) ||
        (options.tokenExpiresAt !== undefined && options.tokenExpiresAt !== inspection.exp * 1000)
      ) throw stop.control(
        "lifecycleDeployment.issue.lifetimes",
        `Independent grant and token lifetime controls. The server sets one grant lifetime and one access-token lifetime in its own configuration (grant ends ${expires}, token ends ${new Date(inspection.exp * 1000).toISOString()}); the request asked for other times.`
      );

      // The token endpoint's own reply to the code exchange, as the suite recorded it.
      const issuanceCapture = issuer.tokenExchangeOf(issued.accessToken);
      const issuedBody = object(issuanceCapture?.json);
      const issuedSeconds =
        issuanceCapture?.status === 200 && issuedBody.access_token === issued.accessToken &&
        typeof issuedBody.expires_in === "number" && Number.isSafeInteger(issuedBody.expires_in)
          ? issuedBody.expires_in
          : undefined;
      const inspectedSeconds =
        Number.isSafeInteger(inspection.exp) && typeof inspection.iat === "number" &&
        Number.isSafeInteger(inspection.iat)
          ? inspection.exp - inspection.iat
          : undefined;
      if (
        expectedAccessLifetime !== undefined && expectedAccessLifetime > 0 &&
        (issuedSeconds !== undefined || inspectedSeconds !== undefined) &&
        (issuedSeconds === undefined || issuedSeconds === expectedAccessLifetime) &&
        (inspectedSeconds === undefined || inspectedSeconds === expectedAccessLifetime)
      ) {
        observedLifetimes.accessTokenSeconds = expectedAccessLifetime;
      }
      roster.bind(issued.accessToken, issuingClient);
      roster.bind(typeof token.refresh_token === "string" ? token.refresh_token : undefined, issuingClient);
      return {
        accessToken: issued.accessToken,
        clientId: issuingClient,
        expiresAt,
        grantId: issued.grantId,
        // A confidential client's lifecycle query authenticates the client as the token endpoint does.
        ...(issuingClient === CONFIDENTIAL_CLIENT_ID && {
          lifecycleAuthentication: async () => ({ headers: authorizationFor(CONFIDENTIAL_CLIENT_ID) }),
        }),
        issuedGrant: approval,
        tokenExpiresAt: inspection.exp * 1000,
        tokenResponseBody: issued.tokenResponseBody,
        ...(issued.tokenRequest && { tokenRequest: issued.tokenRequest }),
        ...(Array.isArray(fields) && fields.every((field) => typeof field === "string") && { fields }),
        ...(typeof token.refresh_token === "string" && { refreshToken: token.refresh_token }),
        ...(issuanceCapture && { issuanceCapture }),
      };
    },
    introspect: async (token) => (await adapter.coLocatedIntrospect(token))?.json,
    // The ordinary refresh grant at the token endpoint. The throwaway server's one client is public.
    exchangeRefresh: async (token) => {
      const reply = await pdppRequest(process.baseUrl, "/pdpp/v1/token", {
        method: "POST",
        headers: { ...FORM, ...authorizationFor(roster.clientOf(token)) },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token, client_id: roster.clientOf(token) }).toString(),
      });
      const body = object(reply.json);
      // The rotated credentials belong to the same client as the refresh token that produced them.
      roster.bind(typeof body.access_token === "string" ? body.access_token : undefined, roster.clientOf(token));
      roster.bind(typeof body.refresh_token === "string" ? body.refresh_token : undefined, roster.clientOf(token));
      return {
        request: reply.evidence.request,
        status: reply.status,
        tokenResponseBody: reply.json,
        ...(typeof body.access_token === "string" && { accessToken: body.access_token }),
        ...(typeof body.refresh_token === "string" && { refreshToken: body.refresh_token }),
      };
    },
    // The owner's route for disabling a client's tokens for lifecycle use. It names a client and grants, not one
    // token, so it disables every token of the grant the presented token belongs to.
    disableToken: async (token) => {
      const inspection = object((await adapter.coLocatedIntrospect(token))?.json);
      const grantId = inspection.grant_id;
      const clientId = inspection.client_id;
      if (inspection.active !== true || typeof grantId !== "string" || typeof clientId !== "string")
        throw stop.fixture("disposable-lifecycle-token", "An active client token whose grant and client the server reports");
      const result = await viaServerRoute(
        { action: "operator", route: "POST /pdpp/v1/owner/lifecycle/disable-tokens", site: "vana-ps-lifecycle.disableToken", grants: 1, why: WHY.operator },
        () => ownerPost("/pdpp/v1/owner/lifecycle/disable-tokens", { client_id: clientId, grant_ids: [grantId] })
      );
      if (result.status !== 200)
        throw stop.fixture("disposable-lifecycle-disable", `The server's disable route answered ${result.status}`);
    },
    // Staged recovery as the owner does it: the recovery request, then the owner's review and approval.
    recoveryProbe: {
      inventory: async (ownerId, clientId) => {
        bindLabel("owner", ownerId);
        sameClient("lifecycleDeployment.open.recoveryProbe.inventory", clientId);
        const listing = answered("recoveryProbe.inventory", await ownerGet(`/pdpp/v1/grants?client_id=${encodeURIComponent(clientId)}`));
        return list(object(listing.json).grants).flatMap((grant) => typeof grant.grant_id === "string" ? [grant.grant_id] : []);
      },
      stage: async (clientId, ownerId, details) => {
        sameClient("lifecycleDeployment.open.recoveryProbe.stage", clientId);
        if (inAccountEntry()) return await stageAtAccount(ownerId, details);
        if (ownerId !== null) bindLabel("owner", ownerId);
        const owner = ownerId === null ? undefined : await adapter.ownerToken();
        if (ownerId !== null && !owner) throw stop.fixture("disposable-lifecycle-owner", "An owner token for the synthetic source of the separate server");
        const opened = await pdppRequest(process.baseUrl, "/pdpp/v1/authorize", {
          method: "POST",
          ...(owner && { token: owner }),
          headers: JSON_BODY,
          body: JSON.stringify({
            client_id: process.clientId,
            redirect_uri: process.redirectUri,
            code_challenge: PKCE_CHALLENGE,
            code_challenge_method: "S256",
            client_display: { name: "pdpp-conformance-suite" },
            authorization_details: details,
          }),
        });
        const base = { status: opened.status, body: opened.json, request: sentRequest(process.baseUrl, "/pdpp/v1/authorize", opened) };
        const sessionId = object(opened.json).session_id;
        if (opened.status !== 201 || typeof sessionId !== "string" || !owner) return base;
        const session = encodeURIComponent(sessionId);
        const reviewPath = `/pdpp/v1/authorize/${session}/review`;
        // The owner's review screen is what the recovery cases read their verdict from, so its read is the exchange they rest on.
        const reviewed = await decidingRun(() => pdppRequest(process.baseUrl, reviewPath, { token: owner }));
        if (reviewed.status !== 200) return { status: reviewed.status, body: reviewed.json, request: sentRequest(process.baseUrl, reviewPath, reviewed) };
        const recovery = object(object(reviewed.json).recovery);
        const rows = recoveryRows(recovery);
        return {
          ...base,
          // The review screen states its operations in prose only, so no structured operations are reported. The
          // statement is returned as served (packages/core/src/pdpp/lifecycle.ts, `recovery.statement`) for a reader.
          // The owner's read of the review page, so a verdict about what the page shows cites that read.
          review: {
            grants: rows,
            exchange: { request: reviewed.evidence.request, status: reviewed.status, body: reviewed.json },
            ...recoveryProse(recovery.statement),
          },
          approve: async () => {
            const approvePath = `/pdpp/v1/authorize/${session}/approve`;
            const approved = await pdppRequest(process.baseUrl, approvePath, {
              method: "POST",
              token: owner,
              headers: JSON_BODY,
              body: JSON.stringify(typeof recovery.review_digest === "string" ? { review_digest: recovery.review_digest } : {}),
            });
            const answer = { status: approved.status, body: approved.json, request: sentRequest(process.baseUrl, approvePath, approved) };
            const code = codeOf(approved.json);
            if (approved.status !== 200 || !code) return answer;
            return await afterRecoveryApproval(code, answer, details);
          },
        };
      },
    },
    // The owner's own read of the history route (packages/core/src/pdpp-http/pdpp-auth.ts:2591): after a restore it
    // names why the history is not current, which ties a fail-closed 503 to the restore (durability statement, "What the AS does on a detected path").
    readRestoreHistory: async () => {
      const reply = await ownerGet("/pdpp/v1/owner/lifecycle/history");
      return { status: reply.status, body: reply.json, request: reply.evidence?.request };
    },
    reestablishHistory,
    // The owner's ordinary request for a new grant, carried as far as the server takes it; the answer it ended on.
    issueAttempt: async () => {
      const reply = await authorizeResponse([detail]);
      return { status: reply.status, body: reply.json, request: reply.evidence?.request };
    },
    ownerEnd: async (grants, dispositions) => {
      // An armed child-write fault is attached to the server's process just before this one request is sent.
      await childWrites.beforeOwnerEnd(grants, () => adapter.ownerToken());
      // Account entry: the owner presses the ending on Account's screen when the screen has the control for exactly this.
      const onScreen = await endThroughAccount(endingOnScreen, { grantIds: grants }, dispositions as Readonly<Record<string, string>>, "vana-ps-lifecycle.ownerEnd");
      if ("screen" in onScreen) return { acknowledged: onScreen.screen.acknowledged, status: onScreen.screen.status };
      const result = await viaServerRoute(
        { action: grants.length === 1 ? "end-grant" : "end-grants", route: "POST /pdpp/v1/owner/grants/end", site: "vana-ps-lifecycle.ownerEnd", grants: grants.length, why: onScreen.route },
        () => ownerPost("/pdpp/v1/owner/grants/end", { action: "revoke", grant_ids: grants, dispositions })
      );
      return { acknowledged: result.status === 200 && object(object(result.json).result).complete === true, status: result.status };
    },
    ownerErase: async (grantId, timing) => {
      // Account entry: "Ask the app to delete it" (an ended grant, now) and "Delete when access ends" (an active grant, at the
      // end) are pressed on Account's screen. "Now" for an active grant ends it with a reason (an erasure request) no Account
      // control gives, so it stays on the route, labelled; so does everything the screen cannot press.
      const pressed = await eraseThroughAccount(endingOnScreen, grantId, timing, `vana-ps-lifecycle.ownerErase(${timing})`);
      if ("screen" in pressed) {
        const answer = pressed.screen.sent;
        const instruction = pressed.screen.acknowledged ? await storedInstruction(grantId) : undefined;
        return {
          acknowledged: pressed.screen.acknowledged,
          // Account's own answer to the screen's request (the server's reply is not what the page received).
          reply: { status: pressed.screen.status, retryAfter: null, body: answer === null ? undefined : (parsedOrText(answer.body) as unknown) },
          ...(instruction !== undefined && { instruction }),
        };
      }
      const result = await viaServerRoute(
        { action: "erase", route: "POST /pdpp/v1/owner/grants/erasure", site: `vana-ps-lifecycle.ownerErase(${timing})`, grants: 1, why: pressed.route, ...(pressed.grantState !== undefined && { grantState: pressed.grantState }), ...(pressed.state !== undefined && { state: pressed.state }) },
        () => ownerPost("/pdpp/v1/owner/grants/erasure", { grant_id: grantId, advance: timing === "at-end" })
      );
      const acknowledged = result.status === 200 && object(object(result.json).result).complete === true;
      // The owner's own reply names the instruction it recorded (packages/core/src/pdpp/lifecycle.ts:1385, the stored
      // instruction id and its acceptance time). It is reported only as the reply stated it.
      const erasure = object(object(result.json).erasure);
      const acceptedAt = ms(erasure.requested_at);
      // Quoted only with a nonempty instruction id and a valid acceptance time. It is the owner's reply to this one
      // request, not independent proof of durable history.
      return {
        acknowledged,
        // The product's reply as served, so a verdict can tell its not-complete answer from any other refusal.
        reply: { status: result.status, retryAfter: result.headers.get("retry-after"), body: result.json },
        ...(acknowledged && typeof erasure.instruction_id === "string" && erasure.instruction_id.trim() !== "" && acceptedAt !== undefined && {
          instruction: { id: erasure.instruction_id, acceptedAt },
        }),
      };
    },
    // RFC 7009 on the server's ordinary client route. A token issued to the confidential client is revoked with that
    // client's authentication; every other token is revoked by its public client.
    revokeToken: async (token, hint, options) => {
      const revoking = roster.clientOf(token);
      if (options?.clientAuthentication === "confidential" && !(revoking === CONFIDENTIAL_CLIENT_ID && confidentialSecret !== undefined))
        throw stop.control("lifecycleDeployment.revokeToken.clientAuthentication", "A separately provisioned confidential client in this fixture");
      const form = new URLSearchParams({ token, token_type_hint: hint, client_id: roster.clientOf(token) });
      if (options?.disposition !== undefined) form.set("pdpp_disposition", options.disposition);
      if (options?.reportedAt !== undefined) form.set("reported_at", new Date(options.reportedAt).toISOString());
      revokingToken = token;
      try {
        return (await pdppRequest(process.baseUrl, "/pdpp/v1/token/revoke", {
          method: "POST", headers: { ...FORM, ...authorizationFor(revoking) }, body: form.toString(),
        })).status;
      } catch {
        return null; // no response arrived
      } finally {
        revokingToken = undefined;
      }
    },
    revocationUrl: `${process.baseUrl}/pdpp/v1/token/revoke`,
    // The server's own health route (packages/server/src/routes/health.ts), where it reports the build it runs.
    healthUrl: `${process.baseUrl}/health`,
    // The ordinary records read. The server keeps no positive introspection cache, so there is no `cached` lifetime to
    // observe (the RS and AS share one clock; the clock control is the fixture's `rsClock`).
    // departure pending: holdNextPositive needs a hold on the resource-to-authorization path, which the server does not have.
    introspectionProbe: {
      read: async (token, surface) => {
        if (surface !== "records")
          throw stop.control("lifecycleDeployment.introspectionProbe.read.signed-blob", "The server serves no signed-blob redirect");
        const readPath = `/v1/streams/${encodeURIComponent(stream.name)}/records`;
        const reply = await requestCore(process.baseUrl, readPath, {
          token,
          query: { limit: "1" },
        });
        return { status: reply.status, request: sentRequest(process.baseUrl, `${readPath}?limit=1`, reply), authorized: reply.status === 200 };
      },
    },
    // The ordinary resource-server read, pinned to Core 0.1; a success must confirm that version.
    read: async (accessToken, clientId) => {
      if (clientId !== undefined) sameClient("lifecycleDeployment.read.client", clientId);
      return (await requestCore(process.baseUrl, `/v1/streams/${encodeURIComponent(stream.name)}/records`, {
        token: accessToken,
        query: { limit: "1" },
      })).status;
    },
    erasureEvidence: ownerNoticeOnAccount(
      vanaErasureEvidence(
        ownerGet,
        vanaSourceSentinel({ baseUrl: () => process.baseUrl, ownerBootstrapToken: () => process.ownerBootstrapToken, http: fetch, sourceId: process.sourceId, stream: stream.name }),
      ),
    ),
    // The records read as a recipient and as an observation of the server's decision (see vana-ps-lifecycle-reads.ts).
    ...vanaLifecycleReads({
      baseUrl: process.baseUrl,
      introspect: async (token) => (await adapter.coLocatedIntrospect(token))?.json,
      stream: stream.name,
    }),
    authorizeDetails: authorize,
    // Lifecycle recovery as the owner does it: the recovery detail, the owner's review and approval, the code exchange.
    recover: async (clientId, grants, options) => {
      const holder = recoveryClient("lifecycleDeployment.recover.client", clientId);
      return await authorize([
        { type: LIFECYCLE_RECOVERY_TYPE, grant_ids: [...grants] },
        ...(options?.mixed ? [detail] : []),
      ], holder);
    },
    // The same recovery, with the token endpoint's own reply to the exchange as the suite recorded it.
    recoverWithCapture: async (clientId, grants) => {
      const holder = recoveryClient("lifecycleDeployment.recover.client", clientId);
      const reply = await authorizeResponse([{ type: LIFECYCLE_RECOVERY_TYPE, grant_ids: [...grants] }], holder);
      // A reply the owner's page relayed has no token-route exchange of the kit's to capture.
      return reply.evidence ? (reply as PdppResponse) : null;
    },
    // The operator ends the grant for a security reason (POST /pdpp/security-endings, vana-ps-security-ending.ts).
    ...(operatorToken && {
      securityRevoke: async (grantId: string, reason: string) => {
        const ended = await operatorSecurityEnd(process.baseUrl, operatorToken)(grantId, reason);
        if (ended.status !== 200) throw stop.control("lifecycleDeployment.securityRevoke", `The operator's security ending was refused with status ${ended.status}`);
      },
    }),
    // The owner's own review screens: the affected set and the grant list, or the decommission list.
    ownerReview: async (action, grantIds) => {
      if (action === "security") {
        // The owner's review of a security ending is the grant list (the ending and its text) and the affected set (the
        // choice), as for any ended grant; Account entry also requires Account's screen to show the same.
        const rows = await ownerRows("ending", grantIds);
        await securityShownOnAccount(grantIds);
        return { grants: rows };
      }
      return { grants: action === "decommission" ? await decommissionRows(grantIds) : await ownerRows(action, grantIds) };
    },
    // Operator controls: stop, put back the database copy taken while stopped, start (vana-ps-store-restore-hook.ts).
    ...storeSnapshotMembers(process),
    ...crashAfterRevocationMembers(process, () => revokingToken),
    ...crashRestartMember(process),
    ...historyLossMembers(process, reestablishHistory),
    ...evidenceWriteFaultMember(process),
    ...pendingActionWriteFaultMember(process),
    ...historyStorageMember(process),
    stageSingleUseCode: stageSingleUseCode(staging),
    stageAuthorizationCode: stageAuthorizationCode(staging),
  };
  /**
   * Account entry: a security-ended grant is shown on Account's grants screen with the operator's reason and the choice of
   * keep or delete, and what it shows matches what the server holds. A screen that differs ends the case as "not run"
   * naming the difference; outside the Account entry the server's own routes are the owner's display.
   */
  const securityShownOnAccount = async (grantIds: readonly string[]): Promise<void> => {
    if (!inAccountEntry()) return;
    const listing = answered("ownerReview", await ownerGet("/pdpp/v1/grants"));
    for (const grantId of grantIds) {
      const row = list(object(listing.json).grants).find((candidate) => candidate.grant_id === grantId);
      const ending = object(object(object(row).lifecycle).ending);
      if (ending.reason !== "security") continue;
      const affected = answered("ownerReview", await ownerGet(`/pdpp/v1/owner/grants/affected?${new URLSearchParams({ action: "revoke", grant_id: grantId }).toString()}`));
      const screen = await securityEndingOnAccount(process.baseUrl, process.sourceId, grantId);
      const found = compareSecurityEndingScreen(screen, grantId, typeof ending.detail === "string" ? ending.detail : "", affected.json);
      if (found.length > 0) throw stop.control("account-screen.security-ending", `Account's grants screen differs from what the server holds for the security ending: ${found.join("; ")}`);
    }
  };
  // The owner-history readback (vana-w5-hist.ts) and the owner's programmatic ending route (vana-ps-owner-history-ending.ts).
  // Each field keeps the module that computed it: the ending surfaces are listed together (programmatic, then the
  // interactive review and ending), the read, erasure view and stops are vana-w5-hist.ts's, and the endpoint captures merge.
  const history = vanaOwnerHistory({
    baseUrl: process.baseUrl,
    stream: stream.name,
    clientId: process.clientId,
    ...(config.otherClientId !== undefined && { otherClientId: config.otherClientId }),
    ...(fixture.disableToken && { disableToken: fixture.disableToken }),
    introspect: async (token) => await adapter.coLocatedIntrospect(token),
    ownerGet,
    ownerPost,
    ...(operatorToken && { securityEnd: operatorSecurityEnd(process.baseUrl, operatorToken) }),
    // Account entry: the owner's display of a security ending is Account's screen, which must show what this reply holds.
    securityShown: async (listing) => {
      await securityShownOnAccount(
        list(object(listing.json).grants)
          .filter((row) => object(object(row.lifecycle).ending).reason === "security")
          .map((row) => String(row.grant_id))
      );
    },
    ...(accountDecommission() && { accountDecommission: accountDecommission() as NonNullable<ReturnType<typeof accountDecommission>> }),
  });
  const programmatic = vanaProgrammaticEndingHistory({
    baseUrl: process.baseUrl,
    ownerToken: () => adapter.ownerToken(),
    stream: stream.name,
    // Decommission confirm acts on the whole server: the server asks the owner's own proof there, which the boot credential is.
    wholeServerOwnerToken: () => process.ownerBootstrapToken,
    // Account entry: Account's own ending route is one more interface of the deployment, reached with the owner's session.
    ...(accountOrigin &&
      accountSession && {
        account: {
          origin: accountOrigin.replace(/\/$/u, ""),
          sessionCookie: accountSession,
          personalServerOrigin: new URL(process.baseUrl).origin,
        },
      }),
  });
  // The grant's own client revokes its credential with no disposition (RFC 7009 on /pdp/v1/token/revoke). Revoking a refresh
  // token ends the grant (packages/core/src/pdpp/tokens.ts:740-840, endGrantInTx reason client_revocation): an ending the
  // owner did not ask for. The request is the grant's own client's, so the reply is the product's.
  const unrequestedEnd = async (grant: { readonly accessToken: string; readonly refreshToken?: string }) => {
    const token = grant.refreshToken ?? grant.accessToken;
    const revoking = roster.clientOf(token);
    const form = new URLSearchParams({
      token,
      token_type_hint: grant.refreshToken ? "refresh_token" : "access_token",
      client_id: revoking,
    });
    return await pdppRequest(process.baseUrl, "/pdpp/v1/token/revoke", {
      method: "POST", headers: { ...FORM, ...authorizationFor(revoking) }, body: form.toString(),
    });
  };
  const ownerHistory = {
    ...history,
    unrequestedEnd,
    databaseOnlyRestore: vanaDatabaseOnlyRestore({ ownerGet, process }),
    // The owner's own read of whether history is current (GET /pdpp/v1/owner/lifecycle/history).
    ...(programmatic.historyCurrency && { historyCurrency: programmatic.historyCurrency }),
    // The ending-interface inventory is the programmatic module's (the server serves none): it lists every surface below.
    captures: {
      ...history.captures,
      ...(programmatic.captures?.endingInventory && { endingInventory: programmatic.captures.endingInventory }),
      ownerLifecycleView: [
        ...(history.captures?.ownerLifecycleView ?? []),
        ...(programmatic.captures?.ownerLifecycleView ?? []),
      ],
      endpoints: { ...programmatic.captures?.endpoints, ...history.captures?.endpoints },
    },
    // Account entry: the interactive review is read on Account's end-access choice (vana-account-owner-screens.ts).
    // The interactive surface carries the id the inventory lists it under.
    endingSurfaces: [
      ...programmatic.endingSurfaces,
      ...history.endingSurfaces.map((surface) =>
        surface.kind === "interactive"
          ? {
              ...surface,
              id: PS_OWNER_REVIEW_ID,
              // A client-wide ending also names grants that already ended (see keepEndedGrantsOf).
              submit: keepEndedGrantsOf(endedGrantsInScope(process.baseUrl, () => adapter.ownerToken()))(surface.submit),
              ...(surface.review && {
                review: endingReviewThroughAccount({ baseUrl: process.baseUrl, sourceId: process.sourceId }, surface.review),
              }),
            }
          : surface
      ),
    ],
  };
  return {
    ...fixture,
    ownerHistory,
    ...vanaOwnerNarrowing({
      fields: stream.fields,
      ownerPost,
      onScreen: (grantId, disposition) => narrowThroughAccount(endingOnScreen, grantId, disposition, "vana-w4-build-a.ownerNarrow"),
      issue: (o) => fixture.issue(o),
    }),
    ...vanaDeclaredControls(process, fixture),
    ...upgradeFamiliesMembers(process, (o) => fixture.issue(o)),
  };
}

/** The second owner the Account launcher signed in (scripts/vana-account.sh): their wallet key and Account session, or none. */
function secondOwnerFromEnv(env: NodeJS.ProcessEnv): { readonly key: string; readonly session: string } | undefined {
  const key = env.PDPP_VANA_OWNER2_KEY;
  const session = env.PDPP_VANA_ACCOUNT_SESSION2;
  return key && session ? { key, session } : undefined;
}

export function vanaClockFixtures(
  bootPath: string,
  config: VanaPsConfig & { readonly otherClientId?: string },
  launch: typeof launchVanaClockProcess = launchVanaClockProcess,
) {
  const active = new Set<Promise<VanaClockProcess>>();
  let closed = false;
  // Pass the requested lifetime to this disposable launch; it does not become measured until issuance.
  const open = async (_time?: number, lifetimes?: DeploymentLifetimes): Promise<OwnerLifecycleFixture> => {
    if (closed) throw new Error("The Vana lifecycle fixture launcher is closed");
    const accessTokenSeconds = lifetimes?.accessTokenSeconds;
    // A fresh secret for this server's confidential client, known to this run and its server alone.
    const confidentialSecret = randomBytes(24).toString("hex");
    // The operator credential of this throwaway server alone; the run's own is never handed to it.
    const operatorToken = randomBytes(24).toString("hex");
    // Account entry: the server takes the run's owner wallet, so Account's page signs for its owner (frontServerWithAccount).
    const ownerKey = inAccountEntry() ? globalThis.process.env.PDPP_VANA_OWNER_KEY : undefined;
    const starting = launch(bootPath, undefined, {
      confidentialClientSecret: confidentialSecret,
      operatorToken,
      ...(accessTokenSeconds !== undefined && { accessTokenSeconds }),
      ...(ownerKey ? { ownerKey, accountEntry: true } : {}),
    });
    active.add(starting);
    // The second owner's server, started the first time a case asks for a different owner and stopped with this one.
    let second: Promise<OwnerLifecycleFixture> | undefined;
    const otherOwner = (): Promise<OwnerLifecycleFixture> => {
      second ??= (async () => {
        const secret = randomBytes(24).toString("hex");
        // Account entry: the second owner is a second person signed in to Account (their own wallet and session, written
        // by the Account launcher as a sign-in leaves them), and their Personal Server is a copy that names Account, so
        // their grant is opened the way the first owner's is: the app pushes at Account and Account's page opens it.
        const owner2 = inAccountEntry() ? secondOwnerFromEnv(globalThis.process.env) : undefined;
        if (inAccountEntry() && !owner2) {
          throw stop.fixture(
            "recovery-independent-owner-client-contrasts",
            "A second owner signed in to Account (the Account launcher gave this run no second owner wallet and session)"
          );
        }
        const launching = launch(bootPath, undefined, {
          confidentialClientSecret: secret,
          ...(owner2 ? { ownerKey: owner2.key, accountEntry: true } : {}),
        });
        active.add(launching);
        const proc = await launching;
        let front2: Awaited<ReturnType<typeof frontServerWithAccount>>;
        try {
          front2 = owner2
            ? await frontServerWithAccount(proc.baseUrl, "lifecycle-second-owner", {
                ...globalThis.process.env,
                PDPP_VANA_ACCOUNT_SESSION: owner2.session,
                PDPP_VANA_OWNER_KEY: owner2.key,
              })
            : undefined;
        } catch (error) {
          await proc.close();
          active.delete(launching);
          throw error;
        }
        return {
          ...fixtureFor(proc, config, undefined, secret, undefined, owner2?.session),
          close: async () => {
            try {
              await front2?.release();
            } finally {
              await proc.close();
              active.delete(launching);
            }
          },
        };
      })();
      return second;
    };
    try {
      const process = await starting;
      const front = ownerKey ? await frontServerWithAccount(process.baseUrl, "lifecycle") : undefined;
      const fixture = fixtureFor(process, config, accessTokenSeconds === undefined ? undefined : { accessTokenSeconds }, confidentialSecret, otherOwner, undefined, operatorToken);
      return {
        ...fixture,
        close: async () => {
          try {
            await (await second?.catch(() => undefined))?.close();
          } finally {
            try {
              await front?.release();
              await process.close();
            } finally {
              active.delete(starting);
              await restoreSystemClock();
            }
          }
        },
      };
    } catch (error) {
      try {
        const process = await starting.catch(() => undefined);
        await process?.close();
      } finally {
        active.delete(starting);
      }
      throw error;
    }
  };
  /**
   * How a throwaway server of this build keeps the credentials it issued (Core 1718), read once per run. Ordinary
   * requests issue the credentials (a public grant and a confidential grant, each with a refresh exchange), the server
   * is stopped, and its data directory is searched from outside for the issued values and their digests
   * (vana-ps-token-storage.ts). The server is the one the lifecycle cases already use: the same boot script, so the same
   * build and configuration as the other throwaway servers of this run.
   */
  let storage: Promise<StoredCredentialInspection | undefined> | undefined;
  const inspectCredentialStorage = (): Promise<StoredCredentialInspection | undefined> => {
    storage ??= (async () => {
      if (closed) return undefined;
      const secret = randomBytes(24).toString("hex");
      // Account entry: the credentials are issued the way an app gets them, through Account's page, so this server has the
      // run's owner wallet and Account in front of it, as the lifecycle servers of `open` do.
      const ownerKey = inAccountEntry() ? globalThis.process.env.PDPP_VANA_OWNER_KEY : undefined;
      const starting = launch(bootPath, undefined, {
        confidentialClientSecret: secret,
        ...(ownerKey ? { ownerKey, accountEntry: true } : {}),
      });
      active.add(starting);
      let front: Awaited<ReturnType<typeof frontServerWithAccount>>;
      try {
        const process = await starting;
        front = ownerKey ? await frontServerWithAccount(process.baseUrl, "credential-storage") : undefined;
        const fixture = fixtureFor(process, config, undefined, secret);
        const credentials: string[] = [];
        for (const clientAuthentication of ["public", "confidential"] as const) {
          const grant = await fixture.issue({ clientAuthentication, refresh: true });
          if (!grant?.refreshToken) return undefined;
          credentials.push(grant.accessToken, grant.refreshToken);
          const rotated = await fixture.exchangeRefresh?.(grant.refreshToken);
          if (rotated?.status !== 200 || !rotated.accessToken || !rotated.refreshToken) return undefined;
          credentials.push(rotated.accessToken, rotated.refreshToken);
        }
        let inspection: StoredCredentialInspection | undefined;
        await process.restart(async (stateDir) => {
          inspection = await inspectStoredCredentials(stateDir, credentials);
        });
        return inspection;
      } catch {
        return undefined;
      } finally {
        try {
          await front?.release();
        } finally {
          try {
            await (await starting.catch(() => undefined))?.close();
          } finally {
            active.delete(starting);
          }
        }
      }
    })();
    return storage;
  };
  return {
    open,
    inspectCredentialStorage,
    openOwner: (options?: { readonly lifetimes?: DeploymentLifetimes }) => open(undefined, options?.lifetimes),
    close: async () => {
      closed = true;
      await Promise.all([...active].map(async (proc) => (await proc.catch(() => undefined))?.close()));
      active.clear();
    },
  };
}
