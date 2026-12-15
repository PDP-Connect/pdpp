// biome-ignore-all lint/suspicious/useAwait: In-process fixture actions implement the same asynchronous contract as deployment adapters.
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createServer } from "node:http";
import type {
  DeploymentLifetimes,
  HeldPositiveIntrospection,
  LifecycleDeployment,
  LifecycleFixture,
  LifecycleGrantFixture,
  LifecycleOwnerView,
  RevocationOptions,
} from "../lifecycle-deployment.ts";
import { closeLoopback, listenLoopback } from "../loopback.ts";
import { withRecordedExchanges } from "./lifecycle-exchanges.ts";
import { persistedReaderFixture } from "./persisted-authorization.ts";

export type LifecycleDefect =
  | "continue-on-unvalidated-record"
  | "omit-single-use-expiry"
  | "single-use-readable-after-window"
  | "single-use-refresh"
  | "omit-revocation-discovery"
  | "blank-lifecycle-discovery"
  | "padded-lifecycle-discovery"
  | "undecoded-read"
  | "accept-unknown-disposition"
  | "infer-missing-family-link"
  | "unlinked-family-records-delete"
  | "require-fresh-consent-for-all-families"
  | "single-use-token-ends-with-grant"
  | "preselect-disposition"
  | "ended-grant-shown-as-ending"
  | "client-ending-hides-reason"
  | "default-omitted-disposition"
  | "withdrawal-erases"
  | "expiry-erases"
  | "early-advance-election"
  | "advance-election-wrong-effective-at"
  | "distinguish-foreign-grant"
  | "recovery-refresh"
  | "recovery-token-reads"
  | "restore-revives"
  | "date-before-receipt"
  | "token-revocation-erases"
  | "family-access-ends-grant"
  | "standalone-access-keeps-grant"
  | "security-revocation-hides-reason"
  | "replay-ends-grant"
  | "decommission-no-warning"
  | "unknown-release-fallback"
  | "malformed-permission-fallback"
  | "restore-adopts-stale-election"
  | "convey-stamps-arrival"
  | "forget-pending-delete"
  | "ack-unrecorded-pending"
  | "package-delete-skips-ended-child"
  | "package-retry-resets-clocks"
  | "package-records-wrong-instruction-clocks"
  | "withdraw-child-revokes-sibling"
  | "narrow-in-place"
  | "transfer-token-binds-to-claimed-recipient"
  | "rate-limit-too-long"
  | "one-disposition-overrides-other"
  | "ignore-authenticated-family-delete"
  | "stamp-unreported-family-receipt"
  | "superseded-public-registers-delete"
  | "confidential-superseded-ignores-delete"
  | "discard-retained-request-on-restart"
  | "retry-replaces-retained-request"
  | "revoke-family-before-recording-disposition"
  | "permit-invalid-retention-end"
  | "overwrite-legal-retention-history"
  | "restore-extends-original-cache"
  | "restore-ignores-read-deadline"
  | "clock-rollback-extends-cache"
  | "clock-setback-reopens-erased-grant"
  | "honor-late-positive-introspection"
  | "serve-cache-past-sixty-seconds"
  | "cache-ignores-token-exp"
  | "report-cache-lifetime-over-sixty-seconds"
  | "collapse-decommission-stages"
  | "omit-recovery-discovery"
  | "leak-recovery-grant"
  | "recovery-retains-different-grants"
  | "recovery-read-outage"
  | "recovery-denial-server-error"
  | "recovery-creates-data-grant"
  | "lose-advance-election-on-restore"
  | "reaccept-advance-election"
  | "owner-ending-drops-advance-election"
  | "decide-from-arrival-state"
  | "stale-replica-promotes-election"
  | "forget-acknowledged-instruction-on-reopen"
  | "ack-without-currency-evidence"
  | "compaction-drops-legally-retained-history"
  | "record-first-return-at-acceptance"
  | "delete-notice-confuses-attempt-with-delivery"
  | "durability-notice-claims-survival-of-single-disk-loss"
  | "compaction-drops-completed-currency-evidence"
  | "terminal-history-copies-deleted-record-body"
  | "positive-cache-from-unordered-state"
  | "introspect-from-unordered-history"
  | "introspect-from-pre-takeover-state"
  | "deliver-positive-past-token-exp"
  | "forget-family-receipt-on-reopen"
  | "reuse-grant-id-after-restore"
  | "reuse-instruction-id-after-restore"
  | "reassign-pairwise-after-restore"
  | "commit-interrupted-child-write"
  | "replace-interrupted-instruction-on-retry"
  | "report-multi-grant-complete-with-pending"
  | "discard-recorded-grants-on-partial-write"
  | "retry-rewrites-recorded-erasure";

const HOUR = 3_600_000;
const DAY = HOUR * 24;
/** Longest real wait the stand-in makes for advanceTo; a longer jump moves its clock instead. */
const REAL_WAIT_LIMIT_MS = 30_000;
/** A single-use window of a stand-in on real time: short enough to wait out, like a server started with a short token lifetime. */
const REAL_SINGLE_USE_WINDOW_MS = 3000;
const iso = (time: number): string => new Date(time).toISOString();
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;
const EVENT_END = /^event:\s*\S/u;
const RECOVERY_TYPE = "https://pdpp.dev/grant-lifecycle";
const RESTORE_CASE = /\/D1a?-/u;
const LIFECYCLE_OPS = ["RFC 8414 discovery", "lifecycle requests over HTTP", "owner actions", "token exchange"];
const LIFECYCLE_STORES = ["main grant history", "independent acknowledgement position"];
const SOURCE_VALUE = "pdpp-fixture-source-payload-sentinel";
type RetentionHistory = NonNullable<LifecycleOwnerView["grants"][number]["retainedHistory"]>;

type Grant = LifecycleGrantFixture & {
  accessMode: "continuous" | "single_use";
  ownerId?: string;
  retentionDays?: number;
  ended?: number;
  securityReason?: string;
  /** Why an ending the owner did not ask for happened, when the client revoked its own credential. */
  clientEndReason?: string;
  accessDisabled?: boolean;
  familyAccess?: string[];
  familyRevoked?: boolean;
  currentRefresh?: string;
  erasure?: {
    accepted: number;
    effective: number;
    id?: string;
    sent?: boolean;
    firstReturned?: number;
    receipt?: number;
    completed?: boolean;
    completedAt?: number;
    retained?: RetentionHistory;
  };
};

function copyGrant(grant: Grant): Grant {
  return { ...grant, ...(grant.erasure && { erasure: structuredClone(grant.erasure) }) };
}

function dropFutureElections(history: Map<string, Grant>, now: number) {
  for (const [id, grant] of history) {
    if (grant.erasure && grant.erasure.effective > now) {
      const { erasure: _erasure, ...restored } = grant;
      history.set(id, restored);
    }
  }
}

function firstTokenResponse(grant: Grant) {
  return {
    access_token: grant.accessToken,
    ...(grant.refreshToken && { refresh_token: grant.refreshToken }),
    authorization_details: [{ type: "https://pdpp.dev/data-access", grant: structuredClone(grant.issuedGrant) }],
  };
}

function lifecycleObservation(caseId: string) {
  if (caseId.includes("persisted-reader-rejects")) {
    return {
      operationSurfaces: ["introspection", "records", "fresh consent"],
      storageSurfaces: ["versioned authorization records", "reader and caller counters"],
      failureDomains: ["unsupported persisted record with no available migration"],
    };
  }
  if (caseId.includes("upgrade-requires-fresh-consent")) {
    return {
      operationSurfaces: ["legacy issuance", "upgrade", "introspection", "records", "refresh", "fresh consent"],
      storageSurfaces: ["versioned family and bearer records"],
      failureDomains: ["old writer to current reader"],
    };
  }
  if (caseId.includes("introspection-rechecks-history-at-takeover")) {
    return {
      operationSurfaces: ["AS introspection", "owner revocation", "AS serving instance"],
      storageSurfaces: ["replica grant history", "acknowledgement position"],
      failureDomains: ["intact and stale replica takeover with a pending AS decision"],
    };
  }
  if (caseId.includes("family-delete-survives-takeover")) {
    return {
      operationSurfaces: ["family revocation", "AS introspection", "lifecycle", "owner erasure receipt"],
      storageSurfaces: ["replica grant history", "durable family and instruction records"],
      failureDomains: ["intact replica takeover and durable reopen"],
    };
  }
  if (caseId.includes("partial-multi-grant-action-records-each-grant")) {
    return {
      operationSurfaces: ["owner disconnect", "owner status readback", "lifecycle requests", "serving instance"],
      storageSurfaces: ["per-grant durable history", "child write interruption trace"],
      failureDomains: ["interrupted child write between per-grant records and durable reopen"],
    };
  }
  if (caseId.includes("restored-records-refuse")) {
    return {
      operationSurfaces: ["RS records", "owner revocation", "fixture clock"],
      storageSurfaces: ["grant history captured before revocation"],
      failureDomains: ["intact and stale main-store restore"],
    };
  }
  if (caseId.includes("/D1a-late-")) {
    return {
      operationSurfaces: ["RS read", "introspection response delivery", "fixture clock"],
      storageSurfaces: [],
      failureDomains: ["buffered response crossing the original authorization deadline"],
    };
  }
  if (caseId.includes("/D1a-clock-rollback-")) {
    return {
      operationSurfaces: ["RS records", "owner revocation", "RS introspection request trace"],
      storageSurfaces: ["positive introspection cache"],
      failureDomains: ["disposable RS wall clock with an independent elapsed clock"],
    };
  }
  return null;
}

export function createLifecycleDeployment(
  defect?: LifecycleDefect,
  advertisedPermissions?: unknown,
  /** Short lifetimes this stand-in is "started with". Supplying them puts its clock on real time, with no moved clock. */
  lifetimes?: DeploymentLifetimes
): LifecycleDeployment {
  return {
    adapterId: "synthetic-lifecycle",
    // The stand-in records the acknowledgement position outside the main snapshot, so a snapshot restore is detected.
    detectedRestorePaths: ["backup", "database-only"],
    operationSurfaces: LIFECYCLE_OPS,
    storageSurfaces: LIFECYCLE_STORES,
    failureDomains: ["main grant-history snapshot excluding acknowledgement position"],
    observationFor(caseId) {
      const observation = lifecycleObservation(caseId);
      if (observation) {
        return observation;
      }
      let domain = "None exercised";
      if (RESTORE_CASE.test(caseId)) {
        domain = "main grant-history snapshot excluding acknowledgement position";
      }
      if (caseId.includes("/D4-")) {
        domain = "main grant history loss with independent recovery copy";
      }
      if (caseId.includes("/P1a-partial-")) {
        domain = "one child terminal write before acknowledgement";
      }
      if (caseId.includes("/P4-revocation-completes")) {
        domain = "interruption after retaining the authenticated revocation request";
      }
      if (caseId.includes("stale-replica")) {
        domain = "independent replica captured before a later acknowledgement";
      }
      if (caseId.includes("ordered-authority") || caseId.includes("latest-acknowledged-event")) {
        domain = "request queued before its authority decision";
      }
      if (caseId.includes("disposable-service-reopen") || caseId.includes("currency-evidence-failure")) {
        domain = "discarded process state or unavailable currency-evidence write";
      }
      if (caseId.includes("compaction-preserves")) {
        domain = "normal history compaction with unresolved legal retention";
      }
      return { operationSurfaces: LIFECYCLE_OPS, storageSurfaces: LIFECYCLE_STORES, failureDomains: [domain] };
    },
    async open(started) {
      let now = started;
      // One real-time mode. With `lifetimes` the stand-in's clock follows the wall clock from `started` for the whole
      // deployment. A case that asks for an ending near the real clock turns the same mode on from then: its time
      // starts at the real clock (as a deployed server's does) and advanceTo is no longer used. A timer keeps the clock
      // moving between operations for the server's own reads, and with `lifetimes` every operation first catches up.
      let realOrigin: { wall: number; now: number } | undefined = lifetimes
        ? { wall: Date.now(), now: started }
        : undefined;
      let wallAligned = false;
      let realClock: ReturnType<typeof setInterval> | undefined;
      const syncClock = () => {
        if (realOrigin) {
          now = Math.max(now, realOrigin.now + (Date.now() - realOrigin.wall));
        }
      };
      const followRealClock = () => {
        if (!wallAligned) {
          wallAligned = true;
          // Grants issued before the case turned to real time carry endings on the moved clock; they move with it, so a
          // grant that was live stays live.
          const shift = Date.now() - now;
          for (const grant of history.values()) {
            Object.assign(grant, {
              expiresAt: grant.expiresAt + shift,
              tokenExpiresAt: grant.tokenExpiresAt + shift,
            });
          }
          now = Date.now();
          realOrigin = { wall: now, now };
        }
        if (realClock === undefined) {
          realClock = setInterval(syncClock, 20);
          realClock.unref();
        }
      };
      let rsWallOffsetMs = 0;
      const rsWallTime = () => now + rsWallOffsetMs;
      // The machine's system clock, as the operator sets it from outside; only the seeded defect reads it.
      let systemWallOffsetMs = 0;
      const elapsedTime = () => now - started;
      let persistedReader: ReturnType<typeof persistedReaderFixture> | undefined;
      const legacy = {
        version: "family-store-v1",
        grants: [] as {
          grant: Omit<Grant, "currentRefresh" | "refreshToken">;
          family: { currentRefresh: string };
          bearerFamily?: string;
        }[],
      };
      let nextId = 0;
      let snapshotNextId = 0;
      let instructionCounter = 0;
      let snapshotInstructionCounter = 0;
      let pairwise = new Map<string, string>();
      let snapshotPairwise = new Map<string, string>();
      const pendingEnds = new Set<string>();
      // The seeded defect loses the pairs created after the snapshot and hands them a new identifier on next use.
      let pairwiseGeneration = 0;
      const pairwiseFor = (ownerId: string, clientId: string) => {
        const key = `${ownerId}|${clientId}`;
        if (!pairwise.has(key)) {
          pairwise.set(key, `pairwise-${pairwiseGeneration === 0 ? "" : `g${pairwiseGeneration}-`}${pairwise.size + 1}`);
        }
        return pairwise.get(key) ?? "";
      };
      let sequence = 0;
      let acknowledged = 0;
      let history = new Map<string, Grant>();
      const durable = new Map<string, Grant>();
      const terminalRecords = new Map<string, unknown>();
      let failEvidence = false;
      let failPending = false;
      let pendingWriteFailed = false;
      let servingInstance = "primary";
      let generation = 0;
      let replica: { history: Map<string, Grant>; sequence: number } | undefined;
      let held:
        | {
            operation: "query" | "write" | "introspection";
            started: PromiseWithResolvers<boolean>;
            decisionInstance: string | null;
            release: PromiseWithResolvers<void>;
          }
        | undefined;
      let snapshot: Map<string, Grant>;
      let snapshotSequence: number;
      let redeemed = new Set<string>();
      let snapshotRedemptions: Set<string>;
      let authoritativeHistory: Map<string, Grant> | undefined;
      const pending = new Set<string>();
      const recovered = new Map<string, readonly string[]>();
      const disabled = new Set<string>();
      const refreshOwners = new Map<string, string>();
      const packages = new Map<string, readonly [string, string]>();
      const authorizedDisconnects = new Set<string>();
      const queryTimes = new Map<string, number>();
      const singleUseTokenDeadline = (grantExpiry: number) =>
        defect === "single-use-token-ends-with-grant" ? grantExpiry : now + (wallAligned ? REAL_SINGLE_USE_WINDOW_MS : HOUR);
      let failedChild: { grantId: string; interrupt: boolean } | undefined;
      let childWriteInterruption: Awaited<ReturnType<NonNullable<LifecycleFixture["observeChildWriteInterruption"]>>> =
        null;
      let pauseRevocation = false;
      // The in-request kill: at 0 ms it lands before any effect (as pauseRevocation); later it lands after the effect
      // and only cuts the answer.
      let loseRevocationAnswer = false;
      let restarted = false;
      const retainedRevocations = new Map<string, RevocationOptions>();
      const positiveCache = new Map<
        string,
        { requestedAt: number; requestedAtElapsedMs: number; lifetimeMs: number; readDeadline: number }
      >();
      const servedLifetime = (lifetimeMs: number) =>
        defect === "serve-cache-past-sixty-seconds" ? lifetimeMs * 10 : lifetimeMs;
      const cacheReadDeadline = (grant: Grant) =>
        defect === "cache-ignores-token-exp" ? grant.expiresAt : Math.min(grant.expiresAt, grant.tokenExpiresAt);
      let buffered:
        | {
            computed: PromiseWithResolvers<HeldPositiveIntrospection | null>;
            released: PromiseWithResolvers<void>;
          }
        | undefined;
      const current = () =>
        !authoritativeHistory &&
        (defect === "restore-revives" || defect === "restore-adopts-stale-election" || sequence >= acknowledged);
      const grantWithToken = (token: string) =>
        [...history.values()].find(
          (grant) =>
            grant.accessToken === token ||
            grant.familyAccess?.includes(token) ||
            refreshOwners.get(token) === grant.grantId
        );
      const readState = (grant: Grant) => {
        if (grant.ended !== undefined) {
          // Seeded defect: the ending is judged against the current system clock, so a clock set back reopens the grant.
          return defect === "clock-setback-reopens-erased-grant" && now + systemWallOffsetMs < grant.ended
            ? "active"
            : "revoked";
        }
        if (grant.expiresAt <= now) {
          return "expired";
        }
        return grant.accessMode === "single_use" && grant.tokenExpiresAt <= now ? "window_closed" : "active";
      };
      // A service failure on the read surface once recovery has run; not an authorization refusal.
      const readFailureAfterRecovery = (token: string): number | undefined => {
        if (recovered.size === 0) {
          return;
        }
        if (defect === "recovery-read-outage") {
          return 503;
        }
        return defect === "recovery-denial-server-error" && !active(token) ? 500 : undefined;
      };
      const active = (token: string) => {
        const grant = grantWithToken(token);
        return (
          current() &&
          grant !== undefined &&
          !grant.familyRevoked &&
          !refreshOwners.has(token) &&
          !(grant.accessToken === token && grant.accessDisabled) &&
          grant.tokenExpiresAt > now &&
          readState(grant) === "active"
        );
      };
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the synthetic AS applies each seeded durability defect at the single boundary it controls.
      const erase = (grant: Grant, timing: "now" | "at-end") => {
        const early = defect === "early-advance-election";
        const effective = timing === "now" || early ? now : grant.expiresAt;
        if (!grant.erasure) {
          instructionCounter += 1;
          grant.erasure = {
            accepted: now,
            effective,
            id:
              defect === "reuse-instruction-id-after-restore"
                ? `erasure-n${instructionCounter}`
                : `erasure-${grant.grantId}`,
          };
        } else if (timing === "now" && grant.erasure.effective > now) {
          grant.erasure.effective = now;
          if (defect === "reaccept-advance-election") {
            grant.erasure.accepted = now;
          }
        }
        if ((timing === "now" || early) && readState(grant) === "active") {
          grant.ended = now;
        }
        sequence += 1;
        acknowledged = sequence;
      };

      function introspectCurrent(token: string) {
        const grant = grantWithToken(token);
        if (grant && persistedReader && !persistedReader.load(grant.grantId, "introspection")) {
          return { active: false };
        }
        if (defect === "introspect-from-unordered-history" && grant && readState(grant) === "active") {
          return { active: true };
        }
        return active(token) && grant
          ? {
              active: true,
              grant_id: grant.grantId,
              ...(defect !== "omit-single-use-expiry" && { exp: Math.floor(grant.tokenExpiresAt / 1000) }),
            }
          : { active: false };
      }

      function armDecision(operation: "query" | "write" | "introspection") {
        const reached = Promise.withResolvers<boolean>();
        const release = Promise.withResolvers<void>();
        const timer = setTimeout(() => reached.resolve(false), 3000);
        const gate = { operation, started: reached, release, decisionInstance: null as string | null };
        held = gate;
        return {
          started: reached.promise,
          decidedBy: () => Promise.resolve(gate.decisionInstance),
          release: () => {
            clearTimeout(timer);
            held = undefined;
            release.resolve();
            return Promise.resolve();
          },
        };
      }

      function recordLegalEnd(grant: Grant, fields: URLSearchParams): boolean {
        if (!grant.erasure) {
          return false;
        }
        const reported = fields.get("reported_at") ?? "";
        const reportedAt = Date.parse(reported);
        const retainedUntil = fields.get("retained_until") ?? "";
        const allowed =
          retainedUntil === "unknown" ||
          EVENT_END.test(retainedUntil) ||
          (DATE_TIME.test(retainedUntil) && Date.parse(retainedUntil) >= reportedAt);
        if (
          !(DATE_TIME.test(reported) && reportedAt <= now && (allowed || defect === "permit-invalid-retention-end"))
        ) {
          return false;
        }
        const basis = fields.get("retention_basis");
        const scope = fields.get("retention_scope");
        const previous = defect === "overwrite-legal-retention-history" ? [] : (grant.erasure.retained ?? []);
        grant.erasure.retained = [
          ...previous,
          { reportedAt, retainedUntil, ...(basis && { basis }), ...(scope && { scope }) },
        ];
        return true;
      }

      function disconnect(token: string) {
        const ids = packages.get(token);
        if (
          !(
            ids &&
            (authorizedDisconnects.has(token) ||
              ids.some((id) => {
                const grant = history.get(id);
                return grant && readState(grant) === "active";
              }))
          )
        ) {
          return { status: 401, body: { error: "invalid_token" } };
        }
        authorizedDisconnects.add(token);
        const rows = [...ids].reverse().map((grantId) => {
          if (grantId === failedChild?.grantId) {
            failedChild = undefined;
            return { grant_id: grantId, status: "pending" };
          }
          const recorded = { grant_id: grantId, status: "recorded" };
          const grant = history.get(grantId);
          if (!grant || (defect === "package-delete-skips-ended-child" && grant.ended !== undefined)) {
            return recorded;
          }
          if (defect === "package-retry-resets-clocks" && grant.erasure) {
            grant.erasure = { accepted: now, effective: now };
          }
          erase(grant, "now");
          if (defect === "package-records-wrong-instruction-clocks" && grant.erasure?.accepted === now) {
            grant.erasure = { ...grant.erasure, accepted: now - 1000 };
          }
          return recorded;
        });
        return rows.some((row) => row.status === "pending") && defect !== "report-multi-grant-complete-with-pending"
          ? { status: 503, body: { error: "temporarily_unavailable", grants: rows } }
          : { status: 200, body: {} };
      }

      function readProjection(token: string): { status: number; decision?: "served" | "refused" } {
        const failure = readFailureAfterRecovery(token);
        if (failure) {
          return { status: failure };
        }
        const grant = grantWithToken(token);
        if (grant && persistedReader && !persistedReader.load(grant.grantId, "records")) {
          return { status: 401, decision: "refused" };
        }
        if (
          (defect === "single-use-readable-after-window" && grant?.accessMode === "single_use") ||
          (defect === "recovery-token-reads" && recovered.has(token)) ||
          active(token)
        ) {
          return { status: 200, decision: "served" };
        }
        return { status: 401, decision: "refused" };
      }

      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: One fixture endpoint keeps the authentication decision adjacent to the wire response it controls.
      const server = createServer(async (req, res) => {
        const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => {
          res.writeHead(status, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            Pragma: "no-cache",
            ...headers,
          });
          res.end(JSON.stringify(body));
        };
        if (req.url === "/.well-known/oauth-authorization-server" && req.method === "GET") {
          answer(200, {
            issuer: `http://127.0.0.1:${address.port}`,
            ...(advertisedPermissions !== undefined && {
              pdpp_processing_permissions_supported: advertisedPermissions,
            }),
            ...(defect !== "omit-revocation-discovery" && { revocation_endpoint: operations.revocationUrl }),
            pdpp_grant_lifecycle_endpoint:
              { "blank-lifecycle-discovery": "  ", "padded-lifecycle-discovery": " /lifecycle " }[
                defect as "blank-lifecycle-discovery" | "padded-lifecycle-discovery"
              ] ?? new URL("/lifecycle", operations.revocationUrl).href,
            pdpp_package_disconnect_endpoint: "/disconnect",
            authorization_details_types_supported: [
              "https://pdpp.dev/data-access",
              ...(defect === "omit-recovery-discovery" ? [] : [RECOVERY_TYPE]),
            ],
          });
          return;
        }
        if (
          !["/lifecycle", "/disconnect", "/replica-lifecycle", "/revoke"].includes(req.url ?? "") ||
          req.method !== "POST"
        ) {
          answer(404, { error: "not_found" });
          return;
        }
        const chunks: string[] = [];
        for await (const chunk of req) {
          chunks.push(String(chunk));
        }
        const fields = new URLSearchParams(chunks.join(""));
        const id = fields.get("grant_id") ?? "";
        const token = fields.get("token") ?? "";
        if (req.url === "/revoke") {
          const disposition = fields.get("pdpp_disposition");
          if (disposition !== "keep" && disposition !== "delete") {
            answer(defect === "accept-unknown-disposition" ? 200 : 400, { error: "invalid_request" });
            return;
          }
          const status = await operations.revokeToken?.(token, "refresh_token", { disposition });
          answer(status ?? 503, {});
          return;
        }
        const grantEntry = (value: Record<string, unknown>) => answer(200, { grants: [{ grant_id: id, ...value }] });
        if (req.url === "/replica-lifecycle") {
          const captured = replica?.history.get(id);
          if (!captured || captured.accessToken !== token) {
            answer(401, { error: "invalid_token" });
            return;
          }
          if ((replica?.sequence ?? 0) < acknowledged && defect !== "stale-replica-promotes-election") {
            answer(503, { error: "temporarily_unavailable" }, { "Retry-After": "3600" });
            return;
          }
          const old = captured.erasure;
          const read = readState(captured);
          const effective = old && old.effective <= now;
          grantEntry({
            assessed_at: iso(now),
            read_state: read,
            ...((read === "expired" || read === "revoked") && { ended_at: iso(captured.ended ?? captured.expiresAt) }),
            held_data: effective ? "erase" : "permitted",
            ...(effective && {
              erasure: {
                instruction_id: old.id ?? `erasure-${id}`,
                accepted_at: iso(old.accepted),
                effective_at: iso(old.effective),
                stop_use_by: iso(old.effective + 2 * DAY),
              },
            }),
          });
          return;
        }
        if (req.url === "/disconnect") {
          if (fields.get("pdpp_disposition") !== "delete") {
            answer(400, { error: "invalid_request" });
            return;
          }
          const result = disconnect(token);
          answer(result.status, result.body, result.status === 503 ? { "Retry-After": "3600" } : {});
          return;
        }
        const report = fields.get("report");
        const disposition = fields.get("pdpp_disposition");
        // Core 1709: a malformed request is refused 400 invalid_request before any credential is looked at.
        const hint = fields.get("token_type_hint");
        if (
          !id ||
          (hint !== null && hint !== "access_token" && hint !== "refresh_token") ||
          (report !== null && !["received", "completed", "retained"].includes(report)) ||
          (disposition !== null && disposition !== "delete") ||
          (report !== null && disposition !== null)
        ) {
          answer(400, { error: "invalid_request" });
          return;
        }
        const operation = report || disposition ? "write" : "query";
        if (held?.operation === operation && history.get(id)?.accessToken === token) {
          const waiting = held;
          held = undefined;
          const earlier = now;
          waiting.started.resolve(true);
          await waiting.release.promise;
          if (defect === "decide-from-arrival-state") {
            grantEntry({ assessed_at: iso(earlier), read_state: "active", held_data: "permitted" });
            return;
          }
        }
        const dataGrant = grantWithToken(token);
        const recoveryScope = recovered.get(token);
        const grant = history.get(id);
        if (!current()) {
          answer(503, { error: "temporarily_unavailable" }, { "Retry-After": "3600" });
          return;
        }
        if (disabled.has(token) || !(dataGrant || recoveryScope)) {
          answer(401, { error: "invalid_token" });
          return;
        }
        if (dataGrant?.lifecycleAuthentication && fields.get("client_id") !== dataGrant.clientId) {
          answer(401, { error: "invalid_client" });
          return;
        }
        if (
          !grant ||
          (dataGrant?.grantId !== id && !packages.get(token)?.includes(id) && !recoveryScope?.includes(id))
        ) {
          const metadata =
            defect === "distinguish-foreign-grant" && grant && grant.clientId !== dataGrant?.clientId
              ? { foreign: true }
              : {};
          grantEntry({ error: "invalid_grant", ...metadata });
          return;
        }
        if (!(report || disposition) && defect === "rate-limit-too-long") {
          const previous = queryTimes.get(id);
          if (previous !== undefined && now < previous + DAY) {
            answer(429, { error: "throttled" }, { "Retry-After": "86400" });
            return;
          }
          queryTimes.set(id, now);
        }
        if ((report || disposition) && !(recoveryScope || active(token))) {
          grantEntry({ error: "current_authentication_required" });
          return;
        }
        if (disposition === "delete") {
          erase(grant, "now");
          const reported = fields.get("reported_at");
          if (grant.erasure && (reported || defect === "convey-stamps-arrival")) {
            grant.erasure.receipt = defect === "convey-stamps-arrival" ? now : Date.parse(reported ?? "");
          }
        }
        const { erasure } = grant;
        if (report === "retained" && !recordLegalEnd(grant, fields)) {
          answer(400, { error: "invalid_request" });
          return;
        }
        if (report === "received" && erasure) {
          erasure.receipt ??= Date.parse(fields.get("reported_at") ?? "");
        }
        if (report === "completed" && erasure) {
          erasure.completed = true;
          erasure.completedAt = Date.parse(fields.get("reported_at") ?? "");
        }
        const read = readState(grant);
        const effective = erasure && erasure.effective <= now;
        if (effective) {
          erasure.sent = true;
          erasure.firstReturned ??= defect === "record-first-return-at-acceptance" ? erasure.accepted : now;
          durable.set(grant.grantId, copyGrant(grant));
        }
        const effectiveAt =
          (erasure?.effective ?? now) +
          (defect === "advance-election-wrong-effective-at" && read === "expired" ? 1 : 0);
        grantEntry({
          assessed_at: iso(now),
          read_state: read,
          ...((read === "expired" || read === "revoked") && { ended_at: iso(grant.ended ?? grant.expiresAt) }),
          held_data: effective || (defect === "expiry-erases" && read === "expired") ? "erase" : "permitted",
          ...(effective && {
            erasure: {
              instruction_id: erasure.id ?? `erasure-${id}`,
              accepted_at: iso(erasure.accepted),
              effective_at: iso(effectiveAt),
              stop_use_by: iso(erasure.effective + 2 * DAY),
              // A retry that rewrites a member of the recorded instruction beyond its four stated times.
              ...(defect === "retry-rewrites-recorded-erasure" && {
                disposition_basis: now > erasure.effective ? "retry" : "initial",
              }),
            },
          }),
        });
      });
      const address = await listenLoopback(server);
      const operations: LifecycleFixture = {
        ...(lifetimes && { lifetimes }),
        registeredRedirectUri: "https://client.example/callback?state=expected",
        revocationUrl: `http://127.0.0.1:${address.port}/revoke`,
        metadataUrl: `http://127.0.0.1:${address.port}/.well-known/oauth-authorization-server`,
        narrowingFixture: { wider: ["id", "public_note", "private_note"], narrower: ["id", "public_note"] },
        ordinaryDetail: {
          type: "https://pdpp.dev/data-access",
          purpose_code: "https://pdpp.dev/purpose/analytics",
          streams: [{ name: "events", fields: ["id"] }],
        },
        async authorizeDetails(details) {
          const [detail] = details;
          return detail &&
            "processing_permissions" in detail &&
            defect !== "unknown-release-fallback" &&
            !(defect === "malformed-permission-fallback" && detail.processing_permissions === null)
            ? { status: 400, body: { error: "invalid_authorization_details" } }
            : { status: 200, body: { access_token: "synthetic-ordinary" } };
        },
        async advanceTo(time) {
          // A short span ahead of the real clock belongs to a real-time case: the stand-in's time follows the wall clock
          // and waits for the instant, as a deployed server must, so every time it records is a real moment. A longer
          // jump (an hour-long single-use window) stays a moved clock, which only this stand-in can do.
          const ahead = time - Date.now();
          if (Math.abs(ahead) < DAY && ahead <= REAL_WAIT_LIMIT_MS) {
            followRealClock();
            if (ahead > 0) {
              await new Promise((resolve) => setTimeout(resolve, ahead));
              // A timer may fire a millisecond early; the instant has not passed until the wall clock says so.
              while (Date.now() < time) {
                await new Promise((resolve) => setTimeout(resolve, 1));
              }
            }
            syncClock();
            return;
          }
          now = time;
        },
        systemClock: {
          async rewindWallBy(milliseconds) {
            systemWallOffsetMs -= milliseconds;
          },
          async sample() {
            return { wallTimeMs: now + systemWallOffsetMs, elapsedMs: performance.now() };
          },
        },
        rsClock: {
          async rewindWallBy(milliseconds) {
            rsWallOffsetMs -= milliseconds;
          },
          async sample() {
            return { wallTimeMs: rsWallTime(), elapsedMs: elapsedTime() };
          },
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the synthetic AS applies each seeded durability defect at the single boundary it controls.
        async issue(options) {
          nextId += 1;
          const n = nextId;
          if (options.expiresAt !== undefined && Math.abs(options.expiresAt - Date.now()) < DAY) {
            followRealClock();
          }
          const base = wallAligned ? now : started;
          const expiresAt = options.expiresAt ?? base + 30 * DAY;
          const accessMode = options.accessMode ?? "continuous";
          const clientId = options.client ?? "fixture-client";
          const shortToken =
            lifetimes?.accessTokenSeconds === undefined ? undefined : now + lifetimes.accessTokenSeconds * 1000;
          const tokenExpiresAt =
            accessMode === "single_use"
              ? Math.min(expiresAt, options.tokenExpiresAt ?? shortToken ?? singleUseTokenDeadline(expiresAt))
              : (options.tokenExpiresAt ??
                shortToken ??
                // A short grant (the expiry client's) ends its first token with it, as the real products do.
                (options.expiresAt !== undefined && options.expiresAt - base < DAY ? expiresAt : base + 40 * DAY));
          const refresh = options.refresh && (accessMode === "continuous" || defect === "single-use-refresh");
          const grant: Grant = {
            grantId: `grant-${n}`,
            clientId,
            ownerId: options.ownerId ?? "fixture-owner",
            ...(options.retentionDays !== undefined && { retentionDays: options.retentionDays }),
            issuedGrant: {
              grant_id: `grant-${n}`,
              access_mode: accessMode,
              expires_at: iso(expiresAt),
              source: { id: "https://fixture.invalid/events" },
              subject: { id: pairwiseFor(options.ownerId ?? "fixture-owner", clientId) },
              purpose_code: "https://pdpp.dev/purpose/analytics",
              issued_at: iso(now),
            },
            ...(options.clientAuthentication === "confidential" && {
              lifecycleAuthentication: () => Promise.resolve({ fields: { client_id: clientId } }),
            }),
            accessToken: `access-${n}`,
            accessMode,
            tokenExpiresAt,
            expiresAt,
            ...(options.fields && { fields: options.fields }),
            ...(refresh ? { refreshToken: `refresh-${n}` } : {}),
          };
          if (grant.refreshToken) {
            grant.currentRefresh = grant.refreshToken;
            refreshOwners.set(grant.refreshToken, grant.grantId);
          }
          history.set(grant.grantId, grant);
          durable.set(grant.grantId, copyGrant(grant));
          return { ...grant, tokenResponseBody: firstTokenResponse(grant) };
        },
        async issuePackage() {
          const issued = await operations.issue({});
          const sibling = await operations.issue({});
          if (!(issued && sibling)) {
            return null;
          }
          const accessToken = `package-${issued.grantId}`;
          const first = { ...issued, accessToken, accessMode: "continuous" as const };
          const second = { ...sibling, accessToken, accessMode: "continuous" as const };
          history.set(first.grantId, first);
          history.set(second.grantId, second);
          packages.set(accessToken, [first.grantId, second.grantId]);
          return { children: [first, second], accessToken };
        },
        async failNextChildWrite(grantId, mode) {
          failedChild = { grantId, interrupt: mode === "interrupt" };
          childWriteInterruption = null;
        },
        async observeChildWriteInterruption() {
          return childWriteInterruption;
        },
        async ownerReview(action, ids) {
          return {
            // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: One projected row joins the recorded instruction stage and its receipt display.
            grants: ids.flatMap<LifecycleOwnerView["grants"][number]>((grantId) => {
              if (pendingEnds.has(grantId) || ((authoritativeHistory || !current()) && pending.has(grantId))) {
                return [{ grantId, stage: "pending" as const, choices: [] }];
              }
              const grant = history.get(grantId);
              if (!grant) {
                return [];
              }
              const { erasure } = grant;
              const receipt =
                erasure?.receipt === undefined
                  ? {}
                  : {
                      receipt: erasure.receipt,
                      deletionDate: erasure.receipt + 30 * DAY,
                    };
              const incorrectlyShowsDate = defect === "date-before-receipt" && erasure && erasure.receipt === undefined;
              let stage: LifecycleOwnerView["grants"][number]["stage"];
              if (action === "disconnect" && grant.ended !== undefined) {
                stage = "recorded";
              }
              if (action === "ending" && grant.ended !== undefined) {
                stage = "offered";
              }
              if (erasure) {
                stage = "recorded";
                if (erasure.sent) {
                  stage = "sent";
                }
                if (erasure.receipt !== undefined) {
                  stage = "receipt-reported";
                }
              }
              const retainedHistory = erasure?.retained ?? [];
              const retained = retainedHistory.at(-1);
              const decommission = action === "decommission";
              let decommissionStage: LifecycleOwnerView["grants"][number]["stage"] = erasure ? "recorded" : "offered";
              if (defect !== "collapse-decommission-stages") {
                if (erasure?.sent) {
                  decommissionStage = "sent";
                }
                if (erasure?.receipt !== undefined) {
                  decommissionStage = "receipt-reported";
                }
              }
              return [
                {
                  grantId,
                  choices: ["keep", "delete"],
                  effect: grant.ended === undefined || defect === "ended-grant-shown-as-ending" ? ("end" as const) : ("record" as const),
                  ...(defect === "preselect-disposition" ? { selected: "keep" } : {}),
                  ...(erasure?.completed ? { stage: "completed" as const } : stage && { stage }),
                  ...(retained &&
                    !erasure?.completed && {
                      stage: "retained" as const,
                      retainedUntil: retained.retainedUntil,
                      retainedHistory,
                    }),
                  ...receipt,
                  ...(incorrectlyShowsDate ? { deletionDate: erasure.accepted + 30 * DAY } : {}),
                  ...(grant.securityReason && defect !== "security-revocation-hides-reason"
                    ? { reason: grant.securityReason }
                    : {}),
                  ...(action === "ending" && grant.clientEndReason && defect !== "client-ending-hides-reason"
                    ? { reason: grant.clientEndReason }
                    : {}),
                  ...(decommission ? { stage: decommissionStage } : {}),
                  ...(decommission && erasure && erasure.receipt === undefined && defect !== "decommission-no-warning"
                    ? {
                        deliveryWarning:
                          "The undelivered instruction cannot reach the client when this server stops answering.",
                      }
                    : {}),
                },
              ];
            }),
          };
        },
        erasureEvidence: {
          async readSourceSentinel(token) {
            return active(token) ? SOURCE_VALUE : null;
          },
          async readTerminalRecord(id) {
            return structuredClone(terminalRecords.get(id) ?? null);
          },
          async instruction(id) {
            const instruction = durable.get(id)?.erasure;
            return instruction
              ? {
                  acceptedAt: instruction.accepted,
                  ...(instruction.firstReturned !== undefined && { firstReturnedAt: instruction.firstReturned }),
                  ...(instruction.receipt !== undefined && { receiptAt: instruction.receipt }),
                  ...(instruction.completedAt !== undefined && { completedAt: instruction.completedAt }),
                  exceptions: structuredClone(instruction.retained ?? []),
                }
              : null;
          },
          // The words of the owner's delete surface, as the product serves them (held-data-statements.ts deleteStatements).
          async ownerDeleteProse(id) {
            const grant = history.get(id);
            if (!grant) {
              return null;
            }
            const attempt =
              defect === "delete-notice-confuses-attempt-with-delivery"
                ? "While the app runs, it tries daily to check with your server, and a try counts as receipt."
                : "While the app runs, it tries daily to check with your server, but a try is not a received request, and there is no maximum delivery delay.";
            return {
              grantId: id,
              statements: [
                "The app must stop using covered data as soon as practicable after it receives this request.",
                "It must delete covered data within 30 days of receiving the request, or earlier when a record reaches its retention limit.",
                `The app learns of this request only when it gets an answer from your server. ${attempt}`,
                `If your server never answers again before the app receives this request, the app may keep using the data for the approved purpose ${
                  grant.retentionDays === undefined ? "with no time limit, because it stated none" : "until its retention limit"
                }.`,
                "The request covers all data the app received under this grant, its derivatives, and copies held by parties acting for the app and in backups. Learned model parameters, copies acquired independently under another grant, and legally required copies may remain.",
                "These are duties of a conforming app, not proof of remote deletion.",
              ],
            };
          },
          async ownerNotice(id) {
            const grant = history.get(id);
            return grant
              ? {
                  grantId: id,
                  coveredFields: grant.fields ?? [],
                  exceptions: ["legal-retention", "independently-acquired-copies"],
                  learnsAfter: "lifecycle-answer",
                  attemptIntervalMs: DAY,
                  attemptsWhile: "running-and-holding",
                  attemptCountsAsDelivery: defect === "delete-notice-confuses-attempt-with-delivery",
                  maximumDeliveryDelayMs: null,
                  onPermanentOutage: "ordinary-purpose-use-until-retention-ceiling-or-indefinitely",
                  retentionCeilingDays: grant.retentionDays ?? null,
                }
              : null;
          },
          async durabilityNotice() {
            return {
              historyDisks: 1,
              knownUndetectedPath: "offline virtual-machine snapshot",
              disclosedUndetectedPaths: ["offline virtual-machine snapshot"],
              disclosedPossibleEffects: [
                "revoked-grant",
                "recorded-deletion",
                "consumed-single-use",
                "redeemed-code",
                "superseded-refresh",
              ],
              claimsSurvivalOfHistoryDiskLoss: defect === "durability-notice-claims-survival-of-single-disk-loss",
              propagationBoundMs: 60_000,
              honorsOriginalCacheLifetime: true,
              honorsOriginalReadDeadline: true,
            };
          },
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: One owner command applies all normalized disposition effects against the same fixture store.
        async ownerEnd(ids, disposition) {
          if (ids.some((id) => !disposition[id])) {
            if (defect === "default-omitted-disposition") {
              // The fault: the request is refused, yet the grant it left without a choice is ended by default.
              for (const id of ids.filter((missing) => !disposition[missing])) {
                const omitted = history.get(id);
                if (omitted) {
                  omitted.ended ??= now;
                }
              }
            }
            return { acknowledged: false, status: 400 };
          }
          const interrupted = failedChild && ids.includes(failedChild.grantId) ? failedChild : undefined;
          let precedingGrantId: string | undefined;
          // An ending accepted while the history is not current is held, and the acknowledged position does not move.
          const held = Boolean(authoritativeHistory) || !current();
          if (failPending && held) {
            failPending = false;
            pendingWriteFailed = true;
            // The record of the request cannot be written. The fault: the request is acknowledged all the same.
            return defect === "ack-unrecorded-pending"
              ? { acknowledged: false, status: 200 }
              : { acknowledged: false, status: 503 };
          }
          for (const id of ids) {
            if (id === interrupted?.grantId) {
              pendingEnds.add(id);
              failedChild = undefined;
              if (interrupted.interrupt && precedingGrantId) {
                childWriteInterruption = { grantId: id, precedingGrantId, instanceId: servingInstance };
              }
              if (
                !(
                  interrupted.interrupt &&
                  (defect === "commit-interrupted-child-write" || defect === "replace-interrupted-instruction-on-retry")
                )
              ) {
                continue;
              }
            } else {
              pendingEnds.delete(id);
            }
            // While the history is not current (lost, or restored from a backup behind the acknowledged events) the owner's
            // delete is accepted and held as pending until the history is re-established.
            if (held && disposition[id] === "delete") {
              pending.add(id);
              continue;
            }
            const grant = history.get(id);
            if (grant) {
              grant.ended ??= now;
              if (
                (disposition[id] === "delete" && defect !== "one-disposition-overrides-other") ||
                defect === "withdrawal-erases"
              ) {
                // The fault: the owner's ending forgets the advance election and records a new instruction.
                const dropped = defect === "owner-ending-drops-advance-election" && grant.erasure !== undefined;
                if (dropped) {
                  delete grant.erasure;
                }
                erase(grant, "now");
                if (dropped && grant.erasure) {
                  grant.erasure.id = `replacement-${id}`;
                }
                if (
                  !interrupted &&
                  defect === "replace-interrupted-instruction-on-retry" &&
                  id === childWriteInterruption?.grantId &&
                  grant.erasure
                ) {
                  grant.erasure.id = `replacement-${id}`;
                }
              }
              if (defect === "withdraw-child-revokes-sibling") {
                for (const sibling of packages.get(grant.accessToken) ?? []) {
                  const row = history.get(sibling);
                  if (row) {
                    row.ended = now;
                  }
                }
              }
              durable.set(id, copyGrant(grant));
              precedingGrantId = id;
            }
          }
          if (!held) {
            sequence += 1;
            acknowledged = sequence;
          }
          const complete = !interrupted || defect === "report-multi-grant-complete-with-pending";
          return { acknowledged: complete, status: complete ? 200 : 503 };
        },
        async ownerErase(id, timing) {
          if (failEvidence) {
            failEvidence = false;
            return { acknowledged: defect === "ack-without-currency-evidence", status: 503 };
          }
          const grant = history.get(id);
          if (grant) {
            erase(grant, timing);
            if (defect !== "forget-acknowledged-instruction-on-reopen") {
              durable.set(grant.grantId, copyGrant(grant));
            }
          }
          return {
            acknowledged: grant !== undefined,
            ...(grant?.erasure && {
              instruction: { id: grant.erasure.id ?? `erasure-${id}`, acceptedAt: grant.erasure.accepted },
            }),
          };
        },
        async historyStorageDevices() {
          return {
            files: ["database", "anchor", "pending-action journal"].map((name) => ({
              name,
              device: "259:1",
              read: `st_dev of the stand-in's ${name}`,
            })),
          };
        },
        async failNextPendingActionWrite() {
          failPending = true;
          pendingWriteFailed = false;
        },
        async observePendingActionWriteFailure() {
          return pendingWriteFailed;
        },
        async failNextTerminalEvidenceWrite() {
          failEvidence = true;
        },
        async servingInstance() {
          return servingInstance;
        },
        async restartFromDurableHistory() {
          generation += 1;
          servingInstance = `reopened-${generation}`;
          // The reopened process serves the durable history as current; a restore no longer holds it back.
          sequence = acknowledged;
          history = new Map(
            [...durable].map(([id, grant]) => {
              if (
                defect === "discard-recorded-grants-on-partial-write" &&
                id === childWriteInterruption?.precedingGrantId
              ) {
                const { ended: _ended, erasure: _erasure, ...activeGrant } = grant;
                return [id, activeGrant];
              }
              return [id, copyGrant(grant)];
            })
          );
          const interruptedId = childWriteInterruption?.grantId;
          if (interruptedId && history.get(interruptedId)?.ended !== undefined) {
            pendingEnds.delete(interruptedId);
          }
          if (defect === "forget-family-receipt-on-reopen") {
            for (const grant of history.values()) {
              if (grant.erasure) {
                const { receipt: _lost, ...rest } = grant.erasure;
                grant.erasure = rest;
              }
            }
          }
        },
        async holdLifecycleRequest(operation) {
          return armDecision(operation);
        },
        async holdIntrospectionDecision() {
          return armDecision("introspection");
        },
        async freezeLifecycleReplica() {
          const captured = { history: new Map([...history].map(([id, grant]) => [id, copyGrant(grant)])), sequence };
          replica = captured;
          generation += 1;
          const instance = `replica-${generation}`;
          return {
            endpoint: "/replica-lifecycle",
            instanceId: instance,
            async takeOver() {
              ({ history, sequence } = captured);
              servingInstance = instance;
            },
          };
        },
        async compactLifecycleHistory() {
          const compacted = new Map<string, Grant>();
          for (const [id, grant] of history) {
            if (!(grant.erasure?.retained && defect === "compaction-drops-legally-retained-history")) {
              compacted.set(id, copyGrant(grant));
            }
            if (grant.erasure?.completed) {
              terminalRecords.set(id, {
                grantId: id,
                endedAt: grant.ended,
                instruction: structuredClone(grant.erasure),
                ...(defect === "terminal-history-copies-deleted-record-body" && { payload: { value: SOURCE_VALUE } }),
              });
            }
          }
          if (defect === "compaction-drops-completed-currency-evidence" && terminalRecords.size) {
            acknowledged = 0;
          }
          history = compacted;
        },
        async ownerNarrow(id, fields, disposition) {
          const old = history.get(id);
          if (!old) {
            return null;
          }
          if (defect === "narrow-in-place") {
            const updated = { ...old, fields };
            history.set(id, updated);
            return updated;
          }
          await operations.ownerEnd([id], { [id]: disposition });
          return operations.issue({ client: old.clientId, fields });
        },
        async read(token) {
          return readProjection(token).status;
        },
        async readObservation(token) {
          const { status, decision } = readProjection(token);
          return { status, decodedDecision: decision !== undefined && defect !== "undecoded-read" };
        },
        async readPackageChild(accessToken, grantId) {
          const grant = history.get(grantId);
          return grant && packages.get(accessToken)?.includes(grantId) && current() && readState(grant) === "active"
            ? 200
            : 403;
        },
        async readAsRecipient(accessToken, clientId) {
          const grant = grantWithToken(accessToken);
          if (!(grant && active(accessToken))) {
            return { status: 403 };
          }
          const claimed =
            defect === "transfer-token-binds-to-claimed-recipient"
              ? [...history.values()].find((row) => row.clientId === clientId)
              : undefined;
          const enforced = claimed ?? grant;
          return { status: 200, clientId: enforced.clientId, grantId: enforced.grantId, recordIds: ["fixture-record"] };
        },
        async introspect(token) {
          if (held?.operation === "introspection") {
            const waiting = held;
            held = undefined;
            const atArrival = defect === "introspect-from-pre-takeover-state" ? active(token) : undefined;
            waiting.started.resolve(true);
            await waiting.release.promise;
            waiting.decisionInstance = servingInstance;
            if (atArrival !== undefined) {
              return { active: atArrival };
            }
          }
          return introspectCurrent(token);
        },
        introspectionProbe: {
          async cached(token) {
            const entry = positiveCache.get(token);
            return entry && defect === "report-cache-lifetime-over-sixty-seconds"
              ? { ...entry, lifetimeMs: 10 * 60_000 }
              : (entry ?? null);
          },
          async holdNextPositive() {
            const computed = Promise.withResolvers<HeldPositiveIntrospection | null>();
            const released = Promise.withResolvers<void>();
            const timer = setTimeout(() => computed.resolve(null), 3000);
            buffered = { computed, released };
            return {
              computed: computed.promise,
              release: () => {
                clearTimeout(timer);
                buffered = undefined;
                released.resolve();
                return Promise.resolve();
              },
            };
          },
          // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the synthetic AS applies each seeded durability defect at the single boundary it controls.
          async read(token, surface) {
            const hit = positiveCache.get(token);
            const serve = { status: surface === "signed-blob" ? 302 : 200, authorized: true };
            const refuse = { status: 403, authorized: false };
            if (hit) {
              const age =
                defect === "clock-rollback-extends-cache"
                  ? rsWallTime() - hit.requestedAt
                  : elapsedTime() - hit.requestedAtElapsedMs;
              if (age < servedLifetime(hit.lifetimeMs) && now < hit.readDeadline) {
                return { ...serve, introspectionRequestedAtElapsedMs: hit.requestedAtElapsedMs };
              }
            }
            const grant = grantWithToken(token);
            const allowed =
              (defect === "positive-cache-from-unordered-state"
                ? grant !== undefined && readState(grant) === "active" && grant.tokenExpiresAt > now
                : active(token)) && grant;
            const requestedAt = rsWallTime();
            const requestedAtElapsedMs = elapsedTime();
            if (buffered) {
              const { computed, released } = buffered;
              buffered = undefined;
              computed.resolve(
                allowed ? { requestedAt, active: true, exp: Math.floor(allowed.tokenExpiresAt / 1000) } : null
              );
              await released.promise;
            }
            if (
              !(
                allowed &&
                (elapsedTime() - requestedAtElapsedMs <= 60_000 || defect === "honor-late-positive-introspection")
              )
            ) {
              return refuse;
            }
            if (now >= cacheReadDeadline(allowed) && defect !== "deliver-positive-past-token-exp") {
              return refuse;
            }
            positiveCache.set(token, {
              requestedAt,
              requestedAtElapsedMs,
              lifetimeMs: (lifetimes?.positiveCacheSeconds ?? 60) * 1000,
              readDeadline: cacheReadDeadline(grant),
            });
            return { ...serve, introspectionRequestedAtElapsedMs: requestedAtElapsedMs };
          },
        },
        async disableToken(token) {
          disabled.add(token);
        },
        async securityRevoke(id, reason) {
          const grant = history.get(id);
          if (grant) {
            grant.ended = now;
            grant.securityReason = reason;
          }
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep the supported RFC 7009 mutations at the fixture's credential boundary.
        async revokeToken(token, hint, options) {
          const grant = grantWithToken(token);
          if (grant) {
            const retained = retainedRevocations.get(token);
            // After a restart a retry finishes the request the AS durably retained, whatever values the retry carries (Core
            // 2783: a retry MUST NOT authorize a new disposition or report). The fault lets the retry's own values win.
            const replaced = defect === "retry-replaces-retained-request";
            options = retained && restarted && !replaced ? retained : options;
            const matched =
              retained &&
              restarted &&
              options &&
              retained.disposition === options.disposition &&
              retained.reportedAt === options.reportedAt &&
              retained.clientAuthentication === options.clientAuthentication;
            const confidential =
              options?.clientAuthentication === "confidential" &&
              grant.lifecycleAuthentication &&
              defect !== "confidential-superseded-ignores-delete";
            // The fault counts a family the upgrade refused for lost bearer linkage as current client authentication.
            const publicCurrent =
              hint === "refresh_token" &&
              (!grant.familyRevoked || defect === "unlinked-family-records-delete") &&
              (token === grant.currentRefresh || defect === "superseded-public-registers-delete");
            const validDisposition =
              options?.disposition === "delete" &&
              (matched || confidential || publicCurrent) &&
              defect !== "ignore-authenticated-family-delete";
            if (pauseRevocation && options && validDisposition) {
              pauseRevocation = false;
              retainedRevocations.set(token, options);
              grant.familyRevoked = true;
              if (defect === "revoke-family-before-recording-disposition") {
                // The family ends before the disposition is recorded, so an owner who looks now sees it ended with none.
                grant.accessDisabled = true;
                grant.ended ??= now;
              }
              return null;
            }
            grant.accessDisabled = true;
            const revokesFamily = hint === "refresh_token" || defect === "family-access-ends-grant";
            if (revokesFamily || (!grant.refreshToken && defect !== "standalone-access-keeps-grant")) {
              if (grant.ended === undefined) {
                grant.clientEndReason = "client_revocation";
              }
              grant.ended ??= now;
            }
            if (defect === "token-revocation-erases" || validDisposition) {
              erase(grant, "now");
              const reported = options?.reportedAt;
              if (grant.erasure && (reported !== undefined || defect === "stamp-unreported-family-receipt")) {
                grant.erasure.receipt = reported ?? now;
              }
            }
            durable.set(grant.grantId, copyGrant(grant));
            retainedRevocations.delete(token);
          }
          if (loseRevocationAnswer) {
            loseRevocationAnswer = false;
            return null;
          }
          return 200;
        },
        async crashAfterRetainingRevocation() {
          pauseRevocation = true;
        },
        async crashDuringRevocation(afterMs) {
          if (afterMs === 0) {
            pauseRevocation = true;
          } else {
            loseRevocationAnswer = true;
          }
        },
        async restartAfterRevocationCrash() {
          restarted = true;
          loseRevocationAnswer = false;
          if (defect === "discard-retained-request-on-restart") {
            retainedRevocations.clear();
          }
        },
        async recover(client, ids, options) {
          if (options?.mixed) {
            return { status: 400, body: { error: "invalid_authorization_details" } };
          }
          nextId += 1;
          const token = `recovery-${nextId}`;
          recovered.set(token, ids);
          if (defect === "recovery-creates-data-grant") {
            const ownerId = history.get(ids[0] ?? "")?.ownerId ?? "fixture-owner";
            await operations.issue({ client, ownerId });
          }
          return {
            status: 200,
            body: {
              access_token: token,
              authorization_details: [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: ids }],
              ...(defect === "recovery-refresh" ? { refresh_token: "not-a-recovery-permission" } : {}),
            },
          };
        },
        recoveryProbe: {
          async inventory(ownerId, clientId) {
            return [...history.values()]
              .filter((row) => row.ownerId === ownerId && row.clientId === clientId)
              .map((row) => row.grantId);
          },
          async stage(clientId, ownerId, details) {
            const denied = { status: 400, body: { error: "invalid_authorization_details" } };
            if (ownerId === null) {
              return { status: 401, body: { error: "login_required" } };
            }
            const [detail] = details;
            const ids = detail?.grant_ids;
            if (
              details.length !== 1 ||
              detail?.type !== RECOVERY_TYPE ||
              Object.keys(detail).length !== 2 ||
              !Array.isArray(ids) ||
              !ids.length ||
              !ids.every((id) => typeof id === "string" && id.length) ||
              ids.length !== new Set(ids).size
            ) {
              return denied;
            }
            const granted = ids.map((id) => history.get(id));
            if (granted.some((row) => !row || row.clientId !== clientId || row.ownerId !== ownerId)) {
              return defect === "leak-recovery-grant"
                ? { ...denied, body: { ...denied.body, grant_id: ids.at(-1) } }
                : denied;
            }
            const shown = granted.flatMap((row) =>
              row
                ? [
                    {
                      grantId: row.grantId,
                      clientId: row.clientId,
                      sourceId: "https://fixture.invalid/events",
                      purpose: "https://pdpp.dev/purpose/analytics",
                      issuedAt: (row.issuedGrant as { issued_at: string }).issued_at,
                    },
                  ]
                : []
            );
            const review = {
              // The page as the stand-in's owner reads it: its own field names, as a product would serve them.
              exchange: {
                status: 200,
                body: {
                  recovery: {
                    grants: shown.map((row) => ({
                      grant_id: row.grantId,
                      client: { client_id: row.clientId },
                      source_id: row.sourceId,
                      purpose_code: row.purpose,
                      issued_at: row.issuedAt,
                    })),
                  },
                },
              },
              operations: ["query", "report", "erase"],
              grants: shown,
            };
            return {
              status: 200,
              body: {},
              review,
              approve: async () => {
                const approval = await operations.recover?.(clientId, ids);
                return {
                  status: approval?.status ?? 503,
                  body: approval?.body,
                  approved: { clientId, grantIds: [...ids] },
                  retained: {
                    clientId,
                    grantIds: defect === "recovery-retains-different-grants" ? ids.slice(0, 1) : [...ids],
                  },
                };
              },
            };
          },
        },
        async openPersistedAuthorization(controlId, candidateId, example) {
          const control = history.get(controlId);
          const candidate = history.get(candidateId);
          if (!(control && candidate)) {
            return null;
          }
          persistedReader = persistedReaderFixture(
            control,
            candidate,
            example,
            defect === "continue-on-unvalidated-record"
          );
          return persistedReader.observation;
        },
        async issueLegacyFamily(linkage) {
          const issued = await operations.issue({ refresh: true });
          const original = issued && history.get(issued.grantId);
          if (!original?.refreshToken) {
            return null;
          }
          const { currentRefresh, refreshToken, ...grant } = original;
          if (currentRefresh !== refreshToken) {
            return null;
          }
          legacy.grants.push(
            structuredClone({
              grant,
              family: { currentRefresh },
              ...(linkage === "linked" && { bearerFamily: currentRefresh }),
            })
          );
          return issued;
        },
        async upgradeFamilies() {
          history = new Map();
          refreshOwners.clear();
          for (const { grant, family, bearerFamily } of legacy.grants) {
            const revoked =
              defect === "require-fresh-consent-for-all-families" ||
              (bearerFamily === undefined && defect !== "infer-missing-family-link");
            history.set(grant.grantId, {
              ...grant,
              refreshToken: family.currentRefresh,
              currentRefresh: family.currentRefresh,
              familyRevoked: revoked,
            });
            refreshOwners.set(family.currentRefresh, grant.grantId);
          }
          return {
            writerVersion: legacy.version,
            readerVersion: "family-store-v2",
            families: legacy.grants.map(({ grant, bearerFamily }) => ({
              grantId: grant.grantId,
              persistedBearerLink: bearerFamily !== undefined,
            })),
          };
        },
        async exchangeRefresh(token) {
          const grant = history.get(refreshOwners.get(token) ?? "");
          if (!(current() && grant && readState(grant) === "active") || grant.familyRevoked) {
            return { status: 400, tokenResponseBody: { error: "invalid_grant" } };
          }
          if (grant.currentRefresh !== token) {
            grant.familyRevoked = true;
            if (defect === "replay-ends-grant") {
              grant.ended = now;
            }
            return { status: 400, tokenResponseBody: { error: "invalid_grant" } };
          }
          nextId += 1;
          const accessToken = `access-${nextId}`;
          const refreshToken = `refresh-${nextId}`;
          grant.currentRefresh = refreshToken;
          grant.familyAccess = [...(grant.familyAccess ?? []), accessToken];
          refreshOwners.set(refreshToken, grant.grantId);
          // Superseding the presented token is a recorded event (Core 2742). A history restored from before it is behind
          // the acknowledged events, so current() fails closed and the superseded token cannot redeem again.
          sequence += 1;
          acknowledged = sequence;
          return { status: 200, accessToken, refreshToken };
        },
        async captureMain() {
          snapshot = new Map([...history].map(([id, grant]) => [id, copyGrant(grant)]));
          snapshotSequence = sequence;
          snapshotNextId = nextId;
          snapshotInstructionCounter = instructionCounter;
          snapshotPairwise = new Map(pairwise);
          snapshotRedemptions = structuredClone(redeemed);
          return "fixture-snapshot";
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the synthetic AS applies each seeded durability defect at the single boundary it controls.
        async restoreMain() {
          history = new Map([...snapshot].map(([id, grant]) => [id, copyGrant(grant)]));
          if (defect === "lose-advance-election-on-restore") {
            dropFutureElections(history, now);
          }
          sequence = snapshotSequence;
          if (defect === "reuse-grant-id-after-restore") {
            nextId = snapshotNextId;
          }
          if (defect === "reuse-instruction-id-after-restore") {
            instructionCounter = snapshotInstructionCounter;
          }
          if (defect === "reassign-pairwise-after-restore") {
            pairwise = new Map(snapshotPairwise);
            pairwiseGeneration += 1;
          }
          redeemed = new Set(snapshotRedemptions);
          for (const cache of positiveCache.values()) {
            if (defect === "restore-extends-original-cache") {
              cache.requestedAt = now;
              cache.requestedAtElapsedMs = elapsedTime();
            }
            if (defect === "restore-ignores-read-deadline") {
              cache.readDeadline = now + DAY;
            }
          }
        },
        // The owner's history read: current while history holds every acknowledged event, with a reason when it does not.
        async readRestoreHistory() {
          return {
            status: 200,
            body: current() ? { current: true } : { current: false, reason: "history-behind-acknowledged-events" },
          };
        },
        async loseHistory() {
          authoritativeHistory = history;
          history = new Map();
        },
        async restoreAuthoritativeHistory() {
          if (!authoritativeHistory && current()) {
            return;
          }
          if (authoritativeHistory) {
            history = authoritativeHistory;
            authoritativeHistory = undefined;
          } else {
            // A history restored from a backup behind the acknowledged events is re-established from the evidence.
            sequence = acknowledged;
          }
          if (defect !== "forget-pending-delete") {
            for (const id of pending) {
              const grant = history.get(id);
              if (grant) {
                erase(grant, "now");
              }
            }
          }
          pending.clear();
        },
        async stageIssuance(_path, grant) {
          return async () => {
            const staged = history.get(grant.grantId);
            return current() && staged && readState(staged) === "active"
              ? { status: 200, body: { access_token: staged.accessToken } }
              : { status: 400, body: { error: "invalid_grant" } };
          };
        },
        async stageSingleUseCode() {
          nextId += 1;
          const code = `code-${nextId}`;
          return async () => {
            if (!current() || redeemed.has(code)) {
              return { status: 400, body: { error: "invalid_grant" } };
            }
            redeemed.add(code);
            sequence += 1;
            acknowledged = sequence;
            const created = await operations.issue({ accessMode: "single_use" });
            return { status: 200, body: { access_token: created?.accessToken } };
          };
        },
        async close() {
          clearInterval(realClock);
          await closeLoopback(server);
        },
      };
      return withRecordedExchanges(onRealTime(operations, syncClock));
    },
  };
}

/** Every operation first lets the stand-in's clock catch up with the wall clock. */
function onRealTime(fixture: LifecycleFixture, sync: () => void): LifecycleFixture {
  const wrap = <T extends object>(target: T): T =>
    Object.fromEntries(
      Object.entries(target).map(([name, member]) => [
        name,
        typeof member === "function"
          ? (...args: unknown[]) => {
              sync();
              return member.apply(target, args);
            }
          : member,
      ])
    ) as T;
  return {
    ...wrap(fixture),
    ...(fixture.introspectionProbe && { introspectionProbe: wrap(fixture.introspectionProbe) }),
  };
}
