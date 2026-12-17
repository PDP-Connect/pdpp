// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A disposable Personal Server for the cases that change a declaration and then read what the product now publishes.
//
// The product reads its source declarations when it boots (records-bootstrap.ts), so a declaration published through
// POST /pdpp/declarations reaches the views and cursor fields the product answers with only after a restart. The
// measured server is never published to or restarted. A case that needs the change runs on a separate server the
// launcher builds: the case publishes through the product's own operator route, the server is restarted plainly (stop,
// start on the same state), and the case then reads the product's own metadata to see the change in effect.
//
// Nothing here forges product state. The wrapped `fetch` forwards every request and answer unchanged; after the
// product answers 200 to a declaration POST it restarts the disposable server, then reads the product's readiness
// document once so the restart appears among the case's exchanges. The owner's boot credential is new after each
// start, so a request that carries the previous one carries the current one instead; nothing else in a request changes.

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DECLARATION_SELECTION_FIXTURE as SEEDS, requestCore, SELECTION_FIXTURE as FIXTURE, stop } from "@pdpp/conformance-suite";
import type { DisposableTarget, SeededStream, TargetAdapter } from "@pdpp/conformance-suite";
import { badStoreLoader, missingBindingLoader } from "./vana-ps-bad-store.ts";
import { launchVanaClockProcess, type VanaClockProcess } from "./vana-ps-clock-process.ts";
import { crashAfterRevocationMembers } from "./vana-ps-deployment-events.ts";
import { CONFIDENTIAL_CLIENT_ID } from "./vana-ps-lifecycle.ts";
import { runGrantIntegrityTrial } from "./vana-ps-grant-integrity.ts";
import { setStoredTokenKind } from "./vana-ps-stored-token.ts";
import { openSharedDocumentHost } from "./vana-ps-doc-host.ts";
import { hostOf, publishHostedClients, type DocumentHost } from "./vana-ps-hosted-identity.ts";
import { editStoredGrant, withVersion } from "./vana-ps-stored-grant.ts";
import { registerDisposable, unregisterDisposable } from "./vana-ps-operator-log.ts";
import { forgetServer } from "./vana-ps-published-declarations.ts";
import { VANA_RESOURCES_SOURCE_ID } from "./vana-ps-resources.ts";
import { requireOwnerToken } from "./vana-ps-owner.ts";
import { WRVA_EQUIVALENT_VIEW } from "./vana-wrva.ts";
import { chronologicalViewName } from "./vana-ps-selection.ts";
import { MINIMUM_COLLECTION_CASE } from "./vana-ps-minimum-selection.ts";
import { wholeStoreCopies } from "./vana-ps-whole-store.ts";
import { inAccountEntry, unlistOrigin } from "./vana-account-routes.ts";

type Fetch = typeof fetch;

/** The case that damages the stopped server's stored authorization state and starts it again. */
export const BAD_STATE_CASE = "AS-21a/authorization-family-invalid-persisted-state-fails-closed";

/** The case that needs a token bound to a stored grant of a version this build does not support. */
export const UNSUPPORTED_GRANT_VERSION_CASE = "RS-11/unsupported-grant-schema-version-rejected";

/** The case that needs a genuine token whose stored kind is one this build does not define (Core Section 8, token kind extensibility). */
export const UNRECOGNIZED_TOKEN_KIND_CASE = "RS-4/unrecognized-token-kind-is-unauthorized";

/** The case that gives an issued bearer's stored grant a record of an unsupported shape and reads with the bearer. */
export const UNSUPPORTED_PERSISTED_STATE_CASE = "8.L2419a/unsupported-persisted-state-resource-refusal";

/** The cases that corrupt one stored grant of the throwaway server and read what the server decides (Core 10.3-1). */
export const GRANT_INTEGRITY_CASES: ReadonlySet<string> = new Set([
  "AS-3/corrupted-grant-record-not-accepted-wider-than-original",
  "RS-2/corrupted-grant-record-discloses-nothing-beyond-original",
]);

/**
 * AS-22a, AS-22b and 5.R798-2 publish an accepted control and several refused or invalid declarations, so nothing they
 * publish may reach the measured server. The case only reads the product's answer to each publish: no restart.
 */
const AS22_CASE = "AS-22a/authorization-family-closed-declaration-enums-and-languages";

/**
 * Cases whose disposable server takes a published declaration without a restart: a declaration reaches owner review and
 * issuance at once, and the case keeps an owner session open across the publish, which a restart would end.
 */
export const DISPOSABLE_NO_RESTART_CASES: ReadonlySet<string> = new Set([
  "AS-16a/authorization-family-retained-declaration-through-issuance",
  "AS-57/matched-refusal-for-each-private-selection-variant",
  "AS-57a/authorization-family-matched-private-selection-variants",
  AS22_CASE,
]);

/**
 * Cases that need Vana Account in front of the disposable server, because the owner step is the page: they carry the
 * run's owner key and Account address into the disposable adapter, and the Gateway fake lists the server for the case.
 * Every other disposable case keeps its owner step on the server's own routes.
 */
export const ACCOUNT_FRONTED_CASES: ReadonlySet<string> = new Set([
  "AS-57/matched-refusal-for-each-private-selection-variant",
  "AS-57a/authorization-family-matched-private-selection-variants",
]);

/** The cases that publish a declaration and read the change in effect (legacy case ids and family case ids). */
export const DISPOSABLE_DECLARATION_CASES: ReadonlySet<string> = new Set([
  "8.L2253b/owner-sync-view-binding",
  "AS-13/view-evolution-does-not-widen-an-issued-grant",
  "8.12-29/owner-list-uses-current-cursor-field",
  "RS-7/owner-sync-eligibility-follows-session-fields-and-view",
  "7-1387-5/read-follows-issued-fields-after-preset-change",
  "AS-16a/authorization-family-retained-declaration-through-issuance",
  AS22_CASE,
  ...ACCOUNT_FRONTED_CASES,
  // W-RV-A: the owner cases that vary one first-page context at a time, the owner list after a disconnect, and the client
  // read that names a published view. 8.L2014c and RS-23b change no declaration; they need a server whose bindings and
  // records the case may change.
  "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
  "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
  "8.L2247a/page-cursor-binds-full-first-page-context",
  "AS-13c/authorization-family-client-read-refuses-current-view",
  // The views AS-13a requests (one per date and date-time sort stream) are published at source level here.
  "AS-13a/authorization-family-resolved-views-and-frozen-sort",
  "8.L2014c/owner-list-follows-remaining-bindings",
  "RS-23b/client-and-owner-reference-visibility-at-sync-horizons",
  // RS-21c compares first-page cursors across an owner scope that leaves one instance out; that narrower owner token is
  // minted only on this server (vana-ps-resources.ts mintDisposableTokens).
  "RS-21c/opaque-cursors-dont-signal-hidden-changes",
]);

/**
 * Cases that read what a throwaway server shows an operator or does over real time, on a server the case may use freely.
 * None publishes a declaration. The server's operator log is read back through the launcher (vana-ps-operator-log.ts),
 * and its recording proxy times each request.
 */
export const DISPOSABLE_OBSERVATION_CASES: ReadonlySet<string> = new Set([
  MINIMUM_COLLECTION_CASE,
  // Damaged or unsupported stored authorization state, made in the stopped server's own store file (vana-ps-bad-store.ts).
  BAD_STATE_CASE,
  // A grant stored by a writer of another version, made in the stopped server's own store (vana-ps-stored-grant.ts).
  UNSUPPORTED_GRANT_VERSION_CASE,
  // A genuine client token whose stored kind is not owner or client, made in the stopped server's own store (vana-ps-stored-token.ts).
  UNRECOGNIZED_TOKEN_KIND_CASE,
  // An issued bearer's stored grant of a shape this build does not support, read with that bearer (vana-ps-failure-probes.ts).
  UNSUPPORTED_PERSISTED_STATE_CASE,
  // One stored grant widened in the stopped server's own store, then read through the ordinary routes (vana-ps-grant-integrity.ts).
  ...GRANT_INTEGRITY_CASES,
  // The stopped server's record store damaged from outside, then read with the same bearer (vana-ps-record-store-fault.ts).
  "8.L2432a/instrumented-internal-read-fault",
  // Core 6.11-12: the approval's consent record is read again after the server was stopped and started on its stored state,
  // which only a throwaway server may be (vana-ps-families.ts retainedBindingAfterRestart).
  "AS-51a/authorization-family-required-fields-in-review-and-results",
  // The release's contract inventory (Core 8.L2498c, 8.17-9) is captured only where the server's seeded source is its own.
  "RS-11a/version-selection-and-rejection",
  // A stored value the product reports to the operator when a time-bounded read leaves its record out (Core 1512).
  "7.10-3/invalid-stored-time-operator-diagnostic",
  // The resource server re-resolves a bearer on each request. A token that expires in 100 s lets one real wait
  // cover the 60-second bound and another the bearer's own exp (the server's smallest access-token lifetime is 60 s).
  "8.L1957b/rs-cached-introspection-ages-out",
  // The co-located resource server resolves a bearer through its local equivalent (Core 1957, 2006), so the context a case
  // would have a cooperating AS change is changed in the stopped throwaway server's stored state instead: a token kind, a
  // grant document of another writer (vana-ps-resources-b6.ts, `answer`). The lifetime case waits out a bearer's own exp.
  "S10-token-security-5/separated-delayed-answers-expire-before-use",
  "8.L2006b/rs-enforces-the-grant-context-from-the-answer",
  // The grant-context duties every resource server owes (8.3-12 to 8.3-15, 8.L2014b, 8.L2426a, RS-30a, RS-30b): a stored
  // required_fields member that is malformed, outside the grant or absent, and a binding to an instance the owner removed,
  // each read back through the ordinary routes of this throwaway server.
  "8.L2014b/rs-refuses-an-invalid-grant-context",
  // The local-equivalent duties for a co-located server (Core 1957, 2581): a revoked grant refused and an unrevoked one
  // served by the server's own state, after its outbound connections were measured (MEASURED_COLOCATION_CASES).
  "RS-3b/co-located-reads-use-a-local-equivalent",
  "8.L1957a/rs-resolves-the-bearer-through-introspection-or-a-local-equivalent",
  // The time-window duties a separated-named case states unconditionally (7.10-1, 7.10-2): the same grants and lists on this
  // server, once its connections were measured (suite separated-introspection.ts, measuredLocalRoute).
  "RS-22/separated-date-window-uses-introspected-constraint",
  "RS-22/separated-date-time-window-uses-introspected-constraint",
  // A stored 0.1.0 grant with no required_fields on any stream, the pre-lock shape: the persisted-state reader's refusal
  // (Core 1477), made in the stopped throwaway server's store (vana-ps-resources-b6.ts, `floor-absent`).
  "8.L2419a/co-located-reader-refuses-a-pre-lock-grant",
  "8.1-4/rs-enforces-activity-and-kind-from-the-answer",
  "RS-11/separated-grant-major-is-independent-of-request-contract",
  // The same local-equivalent routes for the token-kind, version, binding and sparse-floor duties (suite
  // tests/separated-local-sepb.ts): a stored kind, grant major, declaration revision or emptied floor, and the owner's own
  // removal of one connection, each read back through the ordinary routes.
  "8.L1958a/separated-introspection-selects-token-kind",
  "7-1469-1/separated-grant-declaration-and-http-versions-are-independent",
  "RS-3a/separated-reads-use-the-authenticated-answer-once",
  "RS-24a/separated-resources-route-and-enforce-instance-bindings",
  "RS-30/separated-sparse-read-follows-frozen-introspected-floor",
  // The duties that apply only when a separate authorization server answers introspection are judged not applicable only
  // after the outbound connections of this very server were measured (MEASURED_COLOCATION_CASES).
  "8.3-17a/separated-reads-need-introspected-bindings",
  // An ordinary grant without `extensions` shows no unknown extension value only where the server consults no other
  // issuer: the same connect trace (suite tests/unknown-extension-absence.ts).
  "7-1391-5/unknown-extension-does-not-change-core-read",
  // D1a-6: a server that makes no introspection call holds no cached result whose limits a restore could restart.
  "D1a-6/restore-keeps-cached-introspection-limits",
  // Owner removal and token comparisons change records, so they run on a throwaway server (vana-ps-owner-removal-observe.ts,
  // vana-ps-session-comparison.ts); the receipts are captured only for the case named here.
  "RS-20d/captured-owner-removal-reasons",
  "4.4-2/same-scope-session-comparison-receipts",
]);

/**
 * Cases whose server runs under `strace -f -e trace=connect`, started by the launcher so the trace is taken from outside
 * the server process. The suite reads the trace through the introspection facet's `outbound` and selects not-applicable for
 * a separated-deployment duty only when no request left the server while client reads were decided.
 */
export const MEASURED_COLOCATION_CASES: ReadonlySet<string> = new Set([
  "8.L2006b/rs-enforces-the-grant-context-from-the-answer",
  "8.3-17a/separated-reads-need-introspected-bindings",
  "RS-3b/co-located-reads-use-a-local-equivalent",
  "8.L1957a/rs-resolves-the-bearer-through-introspection-or-a-local-equivalent",
  "RS-22/separated-date-window-uses-introspected-constraint",
  "RS-22/separated-date-time-window-uses-introspected-constraint",
  "RS-11/separated-grant-major-is-independent-of-request-contract",
  "RS-30/separated-sparse-read-follows-frozen-introspected-floor",
  // RS-24a and RS-24b (separated-only) are closed in this case by the same measurement (suite resource-family-separated.ts).
  "RS-24a/separated-resources-route-and-enforce-instance-bindings",
  "7-1391-5/unknown-extension-does-not-change-core-read",
  "D1a-6/restore-keeps-cached-introspection-limits",
]);

/**
 * Cases that present a different owner's credential at this server. A Personal Server has one owner, so that owner is a
 * second throwaway server the nested target starts (vana-ps-second-owner.ts). The measured target never gets the
 * credential: the cases that already treat the single owner as "no second subject" keep doing so.
 */
export const DISPOSABLE_SECOND_OWNER_CASES: ReadonlySet<string> = new Set([
  "RS-12/foreign-subject-cannot-read",
  // The co-located single-subject owner isolation tests: this server's owner and the second server's owner each read
  // their own server and are refused at the other (resource-family-colocated-owner.ts in the suite).
  "8.4-4a/owner-read-follows-the-introspected-subject",
  "8.4-4b/owner-refuses-a-known-foreign-subject-record",
  "RS-12a/authenticated-subject-isolates-owner-sync",
]);

/**
 * Cases that lose history by the operator's whole-store restore of a throwaway server (vana-ps-whole-store.ts): a copy of
 * the data directory taken before the checkpoint is put back after it, and the case presents the checkpoint (Core 315,
 * 601, 2599). A throwaway server is the only place a restore may be made; the measured server is never stopped.
 */
export const DISPOSABLE_HISTORY_LOSS_CASES: ReadonlySet<string> = new Set([
  "RS-20b/unexpired-sync-horizons-and-controlled-history-loss",
  "RS-23/missing-reference-history-expires-the-original-checkpoint",
  "4.4-7/unavailable-history-refuses-the-original-checkpoint",
  "RS-7/expired-sync-cursor-reported-as-gone",
  "8.L2430a/expired-checkpoint-error-envelope",
]);

/**
 * Cases that judge URL-hosted client identities together with the server's local admission policy. The server is started
 * with an admission policy that lists the public host of the test machine's shared document host (vana-ps-doc-host.ts;
 * the server's own `urlHostedClientHosts` setting), so a client on any other host is denied by policy; the valid and the
 * mismatched identity are documents on that host. They run only when the launch asks for hosted identities
 * (PDPP_VANA_CLIENT_DOCUMENT_TUNNEL); otherwise the family offers no hosted clients and the case reads Not run naming
 * that control. A run never opens a tunnel of its own.
 */
export const DISPOSABLE_HOSTED_IDENTITY_CASES: ReadonlySet<string> = new Set([
  "AS-50a/authorization-family-hosted-identity-and-policy",
  // The owner review of the valid hosted client names the domain the server verified (Core 1033). The page is Account's,
  // so this case also has Account in front of its server (DISPOSABLE_HOSTED_ACCOUNT_CASES). Without a document tunnel it
  // stays on the measured server, where the family offers no hosted client and the two domain records read Not run.
  "6.R1032-1/authorization-family-trust-signal-and-logo-rendering",
]);

/** The hosted-identity cases whose owner step is the page: they run behind Account like ACCOUNT_FRONTED_CASES. */
export const DISPOSABLE_HOSTED_ACCOUNT_CASES: ReadonlySet<string> = new Set([
  "6.R1032-1/authorization-family-trust-signal-and-logo-rendering",
]);

/** The access-token lifetime, in seconds, a case's throwaway server is started with (the server's own configuration). */
export const DISPOSABLE_ACCESS_TOKEN_SECONDS: ReadonlyMap<string, number> = new Map([
  ["8.L1957b/rs-cached-introspection-ages-out", 100],
  ["S10-token-security-5/separated-delayed-answers-expire-before-use", 100],
]);

/**
 * The per-grant read budget a case's throwaway server is started with (the server's own `pdpp.recordReadRate`; the product's
 * default is a burst of 1000 and 100 a second). The rate-limit cases send at most 150 identical reads, so the product's
 * default budget is never spent in them; this one is, and the product's own 429 is what they judge. The result says the
 * default was not what was measured.
 */
export const DISPOSABLE_RECORD_READ_RATE: ReadonlyMap<string, { readonly burstRequests: number; readonly requestsPerSecond: number }> = new Map([
  ["8.L2431a/rate-limit-exhaustion-refusal", { burstRequests: 20, requestsPerSecond: 5 }],
  ["8.L2431b/rate-limit-refusal-retry-after", { burstRequests: 20, requestsPerSecond: 5 }],
]);

const urlOf = (input: Parameters<Fetch>[0]): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

function replaceBearer(init: RequestInit | undefined, from: string, to: string): RequestInit | undefined {
  if (!init?.headers || from === to) return init;
  const headers = new Headers(init.headers);
  const value = headers.get("authorization");
  if (value !== `Bearer ${from}`) return init;
  headers.set("authorization", `Bearer ${to}`);
  return { ...init, headers };
}

/**
 * `base` with the restart-after-publish the disposable server needs. Requests to other origins pass through.
 * Exported for its unit test.
 */
export function restartAfterPublish(base: Fetch, proc: Pick<VanaClockProcess, "baseUrl" | "ownerBootstrapToken" | "restart">): Fetch {
  const origin = proc.baseUrl;
  const first = proc.ownerBootstrapToken;
  return async (input, init) => {
    const target = urlOf(input);
    const own = target === origin || target.startsWith(`${origin}/`);
    const sent = own && typeof input === "string" ? replaceBearer(init, first, proc.ownerBootstrapToken) : init;
    const reply = await base(input, sent);
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    if (own && method === "POST" && new URL(target).pathname === "/pdpp/declarations" && reply.status === 200) {
      // The answer is read whole before the process stops, so the caller's body does not die with it.
      await reply.clone().arrayBuffer();
      await proc.restart();
      await base(`${origin}/.well-known/oauth-protected-resource`);
    }
    return reply;
  };
}

/**
 * The records the measured launcher ingests for the Spotify source (scripts/vana-target.sh cmd_seed_unlocked), written
 * the same way: an owner token, the instance handle read from a grant review, then the owner-authenticated ingest route.
 * A fresh disposable server holds scope rows only, so a case that reads records needs them put there first.
 */
export async function seedSpotifyRecords(
  http: Fetch,
  proc: Pick<VanaClockProcess, "baseUrl" | "ownerBootstrapToken" | "clientId" | "redirectUri" | "sourceId">
): Promise<string> {
  const call = async (path: string, init: RequestInit, token: string): Promise<unknown> => {
    const response = await http(`${proc.baseUrl}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    });
    if (!response.ok) throw new Error(`The disposable server answered ${response.status} to ${path} while seeding`);
    return response.json();
  };
  const { access_token: owner } = (await call(
    "/pdpp/v1/owner/token",
    { method: "POST", body: JSON.stringify({ source_id: proc.sourceId }) },
    proc.ownerBootstrapToken
  )) as { access_token: string };
  const verifier = "pdpp-conformance-verifier-0000000000000000000000000000";
  if (inAccountEntry()) {
    // Account entry: the kit opens no owner session of its own, not even one left undecided to read a handle from. The
    // owner's connection list names the connection the server registered at boot, the same handle a review would show.
    const listed = (await call(`/pdpp/connections?${new URLSearchParams({ source_id: proc.sourceId })}`, {}, owner)) as {
      connections?: { connection_id?: unknown }[];
    };
    const own = (listed.connections ?? []).map((entry) => entry.connection_id).filter((id): id is string => typeof id === "string");
    if (own.length !== 1) throw new Error(`The disposable server's connection list named ${own.length} connections for the source, not one`);
    return await ingestSeed(own[0] as string);
  }
  const { session_id: session } = (await call(
    "/pdpp/v1/authorize",
    {
      method: "POST",
      body: JSON.stringify({
        client_id: proc.clientId,
        redirect_uri: proc.redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: [
          {
            type: "https://pdpp.dev/data-access",
            source: { id: proc.sourceId },
            purpose_code: "https://pdpp.dev/purpose/personalization",
            access_mode: "continuous",
            streams: [{ name: "top_artists", fields: ["id", "name", "genres", "source_updated_at"] }],
          },
        ],
      }),
    },
    owner
  )) as { session_id: string };
  const review = (await call(`/pdpp/v1/authorize/${session}/review`, {}, owner)) as {
    review: { data: { streams: { instance_ids: string[] }[] } };
  };
  const instance = review.review.data.streams[0]?.instance_ids[0];
  if (!instance) throw new Error("The disposable server's grant review named no instance to seed");
  return await ingestSeed(instance);
  async function ingestSeed(instance: string): Promise<string> {
  const rows = (count: number, month: string, make: (i: number, at: string) => { key: unknown; data: unknown }) =>
    Array.from({ length: count }, (_, index) => {
      const at = `2026-${month}-${String(index + 1).padStart(2, "0")}T00:00:00Z`;
      const { key, data } = make(index + 1, at);
      return { instance, key, emitted_at: at, data };
    });
  const streams: [string, ReturnType<typeof rows>][] = [
    ["top_artists", rows(5, "01", (i, at) => ({ key: `art_${i}`, data: { id: `art_${i}`, name: `Artist ${i}`, genres: ["indie", "rock"], source_updated_at: at } }))],
    ["saved_tracks", rows(3, "02", (i, at) => ({ key: `trk_${i}`, data: { id: `trk_${i}`, title: `Track ${i}`, artist: `Artist ${i}`, source_updated_at: at } }))],
    ["playlists", rows(3, "03", (i) => ({ key: ["owner_1", `pl_${i}`], data: { owner_id: "owner_1", playlist_id: `pl_${i}`, title: `Playlist ${i}` } }))],
    ["conformance_disposable", rows(6, "04", (i, at) => ({ key: `disp_${i}`, data: { id: `disp_${i}`, label: `Disposable ${i}`, event_at: at, note: `Note ${i}`, extra: `Extra ${i}` } }))],
    ["conformance_disposable_2", rows(6, "05", (i, at) => ({ key: `dispb_${i}`, data: { id: `dispb_${i}`, label: `Second disposable ${i}`, event_at: at, note: `Note ${i}`, extra: `Extra ${i}` } }))],
  ];
  for (const [stream, records] of streams) {
    // biome-ignore lint/performance/noAwaitInLoops: one ingest at a time keeps the store's write order stable
    const accepted = (await call(
      `/v1/streams/${stream}/records/ingest?method=spotify&binding_generation=1`,
      { method: "POST", body: JSON.stringify(records) },
      owner
    )) as { accepted?: number };
    if (accepted.accepted !== records.length) throw new Error(`The disposable server accepted ${accepted.accepted} of ${records.length} ${stream} records`);
  }
  return instance;
  }
}

/** The view the owner-sync eligibility case needs: a strict subset of a disposable stream, with a writable field inside and another outside. */
export const DISPOSABLE_NOTE_VIEW = { name: "disposable_note", fields: ["id", "note"] } as const;
const DISPOSABLE_STREAM = "conformance_disposable";

/** Cases whose view or declaration change is made inside the case, by this arrangement of the disposable server. */
type Arrangement = "publish-note-view" | "publish-title-alias" | "publish-summary-view" | "publish-chronological-view";
const ARRANGEMENTS: ReadonlyMap<string, Arrangement> = new Map([
  ["RS-7/owner-sync-eligibility-follows-session-fields-and-view", "publish-note-view"],
  ["RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order", "publish-note-view"],
  ["RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order", "publish-note-view"],
  ["8.L2247a/page-cursor-binds-full-first-page-context", "publish-title-alias"],
  ["AS-13c/authorization-family-client-read-refuses-current-view", "publish-summary-view"],
  ["AS-13a/authorization-family-resolved-views-and-frozen-sort", "publish-chronological-view"],
]);

/**
 * The views AS-13a names, one per sort stream (floor and that stream's cursor). Vana keeps views at source level and
 * refuses a view naming a field its stream lacks (packages/core/src/pdpp/selection.ts:477), so one shared list fails
 * review on both streams; each stream gets its own name (vana-ps-selection.ts chronologicalViewName).
 */
export const DISPOSABLE_CHRONOLOGICAL_VIEWS = [SEEDS.dates, SEEDS.instants].map(({ stream, cursor }) => ({
  stream,
  view: { name: chronologicalViewName(stream), fields: [FIXTURE.floor, cursor] },
}));

/**
 * A sibling of the spotify boot declaration the launcher wrote (conformance-notes.json, conformance-selection.json),
 * republished with one more source-level view. The product reads views from that list only.
 */
async function publishSourceView(
  env: NodeJS.ProcessEnv,
  proc: Pick<VanaClockProcess, "baseUrl" | "ownerBootstrapToken">,
  operatorToken: string,
  declarationFile: string,
  published: readonly { readonly view: { readonly name: string; readonly fields: readonly string[] }; readonly stream: string }[],
  sourceId: string
): Promise<void> {
  const spotify = env.PDPP_VANA_DECLARATION_PATH;
  if (!spotify) throw new Error("The launcher named no boot declaration to revise");
  const boot = JSON.parse(readFileSync(join(dirname(spotify), declarationFile), "utf8")) as Record<string, unknown>;
  const views = Array.isArray(boot.views) ? boot.views : [];
  const answer = await fetch(`${proc.baseUrl}/pdpp/declarations`, {
    method: "POST",
    headers: { authorization: `Bearer ${operatorToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      ...boot,
      declaration_version: `${String(boot.declaration_version)}-${published.map(({ view }) => view.name).join("-")}`,
      views: [...views, ...published.map(({ view }) => ({ name: view.name, fields: [...view.fields] }))],
    }),
  });
  if (answer.status !== 200) throw new Error(`The product answered ${answer.status} to the revised declaration`);
  const owner = await requireOwnerToken(proc.baseUrl, proc.ownerBootstrapToken, sourceId, fetch);
  for (const { view, stream } of published) {
    // biome-ignore lint/performance/noAwaitInLoops: one owner metadata read per stream, in order.
    const metadata = await fetch(`${proc.baseUrl}/v1/streams/${stream}`, { headers: { authorization: `Bearer ${owner}` } });
    const document = (await metadata.json()) as { views?: { id?: string }[] };
    if (!document.views?.some(({ id }) => id === view.name)) {
      throw new Error(`The owner stream metadata after the restart does not publish the ${view.name} view on ${stream}`);
    }
  }
}

/**
 * Publish the source declaration with one more view through the product's own route (the wrapped `fetch` restarts the
 * server after the product answers 200), then read the owner's stream metadata so the view shows in effect.
 */
async function publishNoteView(
  env: NodeJS.ProcessEnv,
  proc: Pick<VanaClockProcess, "baseUrl">,
  operatorToken: string,
  adapter: TargetAdapter
): Promise<void> {
  const path = env.PDPP_VANA_DECLARATION_PATH;
  if (!path) throw new Error("The launcher named no boot declaration to revise");
  const boot = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const version = `${String(boot.declaration_version)}-note-view`;
  const views = Array.isArray(boot.views) ? boot.views : [];
  const published = await fetch(`${proc.baseUrl}/pdpp/declarations`, {
    method: "POST",
    headers: { authorization: `Bearer ${operatorToken}`, "content-type": "application/json" },
    body: JSON.stringify({ ...boot, declaration_version: version, views: [...views, { ...DISPOSABLE_NOTE_VIEW, fields: [...DISPOSABLE_NOTE_VIEW.fields] }] }),
  });
  if (published.status !== 200) throw new Error(`The product answered ${published.status} to the revised declaration`);
  const owner = await adapter.ownerToken();
  const metadata = await fetch(`${proc.baseUrl}/v1/streams/${DISPOSABLE_STREAM}`, { headers: { authorization: `Bearer ${owner}` } });
  const document = (await metadata.json()) as { views?: { id?: string }[] };
  if (!document.views?.some((view) => view.id === DISPOSABLE_NOTE_VIEW.name)) {
    throw new Error("The owner stream metadata after the restart does not publish the revised view");
  }
}

/**
 * The adapter with its authorization family's state loader replaced by the one that damages this server's own store.
 * The adapter is a class instance whose ordinary members (`ownerToken`, `issueGrant`, `revokeGrant`) live on its prototype,
 * so the family is replaced on the instance itself: a spread copy would leave the suite without those controls.
 */
export function withBadStoreLoader<A extends TargetAdapter>(adapter: A, proc: Parameters<typeof badStoreLoader>[0]): A {
  const authorization = adapter.families?.authorization;
  if (!authorization) return adapter;
  return Object.assign(adapter, {
    families: {
      ...adapter.families,
      authorization: { ...authorization, controls: {
          ...authorization.controls,
          loadAuthorizationState: badStoreLoader(proc),
          loadStateMissingBindingFact: missingBindingLoader(proc),
        },
      },
    },
  });
}

/**
 * `grantWithSchemaVersion` for the throwaway server. The two versions this build writes come from its ordinary routes (the
 * adapter's own member). Any other version is a stored grant of a writer this build does not know: the grant is issued
 * through the ordinary routes first, then the stopped server's stored document of it is given that version, with its integrity
 * value rewritten to match as that writer would have left it, and the server is started again. The token the grant was
 * issued with is the token returned; only the stored version differs from the control's.
 */
export function withUnsupportedGrantVersions<A extends TargetAdapter>(adapter: A, proc: Pick<VanaClockProcess, "restart">): A {
  const own = adapter.grantWithSchemaVersion?.bind(adapter);
  if (!own) return adapter;
  const supported = new Set(["0.1.0", "0.2.0"]);
  return Object.assign(adapter, {
    grantWithSchemaVersion: async (version: string, request: Parameters<NonNullable<TargetAdapter["grantWithSchemaVersion"]>>[1]) => {
      if (supported.has(version)) return own(version, request);
      const issued = await own("0.1.0", request);
      if (!issued) return null;
      await proc.restart(async (stateDir) => {
        editStoredGrant(stateDir, issued.grantId, withVersion(version), "sealed");
      });
      return issued;
    },
  });
}

/**
 * `tokenWithIntrospectedKind` for the throwaway server (isolated control). The grant and its token come from the adapter's
 * ordinary issuance. The server is then stopped, the token's stored kind is rewritten in its own store file to `kind`,
 * and the server is started again on that file: the state a store written by a build that defines `kind` would leave. The
 * token returned is the one the grant was issued with; the ordinary control grant of the case is not touched.
 */
export function withUnrecognizedTokenKind<A extends TargetAdapter>(adapter: A, proc: Pick<VanaClockProcess, "restart">): A {
  const issuing = adapter as unknown as {
    issueGrant: (request: unknown) => Promise<{ accessToken: string; grantId: string } | null>;
  };
  return Object.assign(adapter, {
    tokenWithIntrospectedKind: async (kind: string, request: unknown) => {
      const issued = await issuing.issueGrant(request);
      if (!issued) return null;
      await proc.restart(async (stateDir) => {
        const stored = setStoredTokenKind(stateDir, issued.grantId, kind);
        if (stored.kinds.some((value) => value !== kind)) throw new Error("The stored token kind did not read back as written");
      });
      return {
        accessToken: issued.accessToken,
        isolatedControl: "the operator stopped the throwaway server, changed the stored token kind of this grant's access token to the unrecognized kind in its own store, and started it again",
      };
    },
  });
}

/**
 * `passiveOperatorEvidence` for the grant-integrity section on the throwaway server: the trial is run when the case asks,
 * on this server. Any other section is the adapter's own.
 */
export function withGrantIntegrityTrial<A extends TargetAdapter>(
  adapter: A,
  proc: Pick<VanaClockProcess, "restart" | "baseUrl">,
  streams: readonly SeededStream[]
): A {
  const own = adapter.passiveOperatorEvidence?.bind(adapter);
  const stream = streams.find(({ fields }) => fields.length >= 2);
  const grantAdapter = adapter as unknown as {
    issueGrant: (request: unknown) => Promise<{ accessToken: string; grantId: string } | null>;
    coLocatedIntrospect: (token: string) => Promise<{ status: number; json: unknown } | null>;
  };
  return Object.assign(adapter, {
    passiveOperatorEvidence: async (section?: Parameters<NonNullable<TargetAdapter["passiveOperatorEvidence"]>>[0], variant?: string) => {
      if (section !== "grantIntegrity") return own ? await own(section, variant) : null;
      if (!stream) return null;
      const grantIntegrity = await runGrantIntegrityTrial({
        process: proc,
        stream: { name: stream.name, fields: stream.fields },
        issue: (fields) => grantAdapter.issueGrant({ streams: [{ name: stream.name, fields: [...fields] }] }),
        introspect: (token) => grantAdapter.coLocatedIntrospect(token),
        read: async (token) => {
          const reply = await requestCore(proc.baseUrl, `/v1/streams/${encodeURIComponent(stream.name)}/records`, { token, query: { limit: "100" } });
          return { status: reply.status, json: reply.json };
        },
      });
      return grantIntegrity ? { grantIntegrity } : null;
    },
  });
}

/**
 * The case that needs a confidential client on a server the kit can interrupt and restart, and whose own time it waits
 * out: the token family's retired-refresh disposition after an interrupted revocation (AS-25, P4-2, P4-6, P4-8, P4-9,
 * S10-revocation-12a/12b). The measured server registers no confidential client, offers no interruption and is never
 * restarted, so the case runs on a throwaway server started with a secret for the confidential client the launcher
 * registers through the product's own client registry (`pdpp.clients[].clientSecret`).
 */
export const CONFIDENTIAL_DISPOSITION_CASE = "AS-25/token-family-retired-refresh-disposition-after-interruption";

/**
 * The lifecycle answer case asks about two grants in one query, which Core 1698 lets only a confidential client do, so the
 * request-order duty (7-1720-1) is observable only with one. It needs none of the interruption controls; it runs on the
 * same kind of throwaway server for the confidential client the launcher registers.
 */
export const CONFIDENTIAL_LIFECYCLE_ANSWER_CASE = "7-1720-0/token-family-lifecycle-answer-shape-and-first-ending";

/**
 * The revoked-credential retry case (S10-revocation-19). The product declares confidential client authentication, so the
 * suite judges the retry on a confidential client (a wrong secret and no authentication), never on a public client alone.
 * The measured server registers none, so it runs on the same kind of throwaway server with the launcher's confidential client.
 */
export const CONFIDENTIAL_REVOCATION_RETRY_CASE = "S10-revocation-19/token-family-retry-authorizes-no-new-disposition";

/** Cases whose token family is the confidential client's (withConfidentialTokenFamily). */
export const CONFIDENTIAL_CLIENT_CASES: ReadonlySet<string> = new Set([
  CONFIDENTIAL_DISPOSITION_CASE,
  CONFIDENTIAL_LIFECYCLE_ANSWER_CASE,
  CONFIDENTIAL_REVOCATION_RETRY_CASE,
]);

/** Per-case cap on waiting out the case's own two minutes in real time: the case's instants are one and two minutes on. */
const CONFIDENTIAL_WAIT_LIMIT_MS = 150_000;

/**
 * The token family of the adapter with its client the confidential one and with the three controls the case reads: the
 * interruption of the next acknowledged revocation (the recording proxy drops the answer and the server process is killed
 * after the product has answered it), the plain restart on the same state, and `advanceTo`, which waits in real time. The
 * product's clock is never moved. The adapter is a class instance, so the family is replaced on the instance itself.
 */
export function withConfidentialTokenFamily<A extends TargetAdapter>(
  adapter: A,
  proc: Pick<VanaClockProcess, "proxy" | "crash" | "restart" | "stateDir" | "onClose" | "redirectUri">,
  secret: string
): A {
  const tokens = adapter.families?.tokens;
  if (!tokens) return adapter;
  const basic = `Basic ${Buffer.from(`${encodeURIComponent(CONFIDENTIAL_CLIENT_ID)}:${encodeURIComponent(secret)}`).toString("base64")}`;
  const events = crashAfterRevocationMembers(proc);
  let waitedMs = 0;
  return Object.assign(adapter, {
    families: {
      ...adapter.families,
      tokens: {
        ...tokens,
        client: {
          id: CONFIDENTIAL_CLIENT_ID,
          redirectUri: proc.redirectUri,
          authentication: "confidential" as const,
          headers: { authorization: basic },
        },
        controls: {
          ...tokens.controls,
          crashAfterNextRevocation: () => events.crashAfterRetainingRevocation?.() ?? Promise.resolve(),
          restart: () => events.restartAfterRevocationCrash?.() ?? proc.restart(),
          advanceTo: async (at: number) => {
            const wait = at - Date.now();
            if (wait <= 0) return;
            if (waitedMs + wait > CONFIDENTIAL_WAIT_LIMIT_MS) {
              throw stop.control("tokens.controls.advanceTo", "The product runs on its real clock and the kit does not move it; this wait is longer than the kit waits.");
            }
            waitedMs += wait;
            await new Promise((resolve) => setTimeout(resolve, wait));
          },
        },
      },
    },
  });
}

export interface DisposableTargetOptions {
  readonly bootPath: string;
  /** The measured target's configuration file; the disposable server's adapter is built from the same one. */
  readonly configPath: string;
  readonly env: NodeJS.ProcessEnv;
  readonly operatorToken: string;
  /** Builds a target adapter from a configuration file. */
  readonly create: (configPath: string, env: NodeJS.ProcessEnv) => TargetAdapter;
  readonly launch?: typeof launchVanaClockProcess;
  readonly cases?: ReadonlySet<string>;
  /** Cases in `cases` whose server is not restarted after a publish. */
  readonly noRestart?: ReadonlySet<string>;
}

/**
 * The nested adapter's environment: no further disposable servers, no run-wide tunnels. For a case Account fronts, the
 * Account address, session, checkout and owner key stay, so the disposable server has the same owner page in front of
 * it as the measured one; for any other case there is no owner page.
 */
function nestedEnv(env: NodeJS.ProcessEnv, accountFronted: boolean): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...env };
  for (const name of [
    "PDPP_VANA_CLOCK_BOOT",
    "PDPP_VANA_CLIENT_DOCUMENT_TUNNEL",
    "PDPP_VANA_CLIENT_DOCUMENT_HOST",
    ...(accountFronted ? [] : ["PDPP_VANA_ACCOUNT_URL", "PDPP_VANA_ACCOUNT_SESSION", "PDPP_VANA_ACCOUNT_CHECKOUT", "PDPP_VANA_OWNER_KEY"]),
  ]) delete next[name];
  return next;
}

export function vanaDisposableTarget(options: DisposableTargetOptions): DisposableTarget {
  // Hosted identities are on when the launch asks for them; the documents come from the machine's shared host.
  const documentHost = options.env.PDPP_VANA_CLIENT_DOCUMENT_TUNNEL ? options.env.PDPP_VANA_CLIENT_DOCUMENT_HOST : undefined;
  const cases =
    options.cases ??
    new Set([
      ...DISPOSABLE_DECLARATION_CASES,
      ...CONFIDENTIAL_CLIENT_CASES,
      ...DISPOSABLE_OBSERVATION_CASES,
      ...DISPOSABLE_RECORD_READ_RATE.keys(),
      ...DISPOSABLE_SECOND_OWNER_CASES,
      ...DISPOSABLE_HISTORY_LOSS_CASES,
      ...(options.env.PDPP_VANA_CLIENT_DOCUMENT_TUNNEL ? DISPOSABLE_HOSTED_IDENTITY_CASES : []),
    ]);
  const launch = options.launch ?? launchVanaClockProcess;
  return {
    matches: (caseId) => cases.has(caseId),
    open: async (caseId) => {
      // In Account entry every disposable server has Account's page in front of it: the app's request is pushed to Account
      // and the owner's step is the page, as on the measured server. Otherwise only the cases that read the page do.
      const fronted =
        ACCOUNT_FRONTED_CASES.has(caseId) || DISPOSABLE_HOSTED_ACCOUNT_CASES.has(caseId) || (inAccountEntry() && Boolean(options.env.PDPP_VANA_OWNER_KEY));
      const ownerKey = fronted ? options.env.PDPP_VANA_OWNER_KEY : undefined;
      // PDPP_VANA_DEFAULT_TOKEN_LIFETIME=1 starts the bearer-lifetime case's server with the product's default lifetime
      // (one hour) instead of 100 s: the same case, with the real wait (vana-ps-local-lifetime.ts).
      const accessTokenSeconds =
        options.env.PDPP_VANA_DEFAULT_TOKEN_LIFETIME === "1" && caseId.startsWith("S10-token-security-5/")
          ? undefined
          : DISPOSABLE_ACCESS_TOKEN_SECONDS.get(caseId);
      const recordReadRate = DISPOSABLE_RECORD_READ_RATE.get(caseId);
      // A secret made for this server alone: it goes to the server's environment and the adapter, never to a report or log.
      const confidentialSecret = CONFIDENTIAL_CLIENT_CASES.has(caseId) ? randomBytes(24).toString("hex") : undefined;
      // The public host of the documents comes first: the server's admission policy names it when it starts.
      const documents: DocumentHost | undefined =
        documentHost && DISPOSABLE_HOSTED_IDENTITY_CASES.has(caseId) ? await openSharedDocumentHost(documentHost) : undefined;
      let proc: VanaClockProcess;
      try {
        proc = await launch(options.bootPath, undefined, {
          operatorToken: options.operatorToken,
          ...(ownerKey ? { ownerKey } : {}),
          ...(ownerKey && inAccountEntry() ? { accountEntry: true } : {}),
          ...(accessTokenSeconds === undefined ? {} : { accessTokenSeconds }),
          ...(recordReadRate === undefined ? {} : { recordReadRate }),
          ...(confidentialSecret === undefined ? {} : { confidentialClientSecret: confidentialSecret }),
          ...(MEASURED_COLOCATION_CASES.has(caseId) ? { traceConnects: true } : {}),
          ...(documents ? { urlHostedClientHosts: [hostOf(documents.publicOrigin)] } : {}),
        });
      } catch (error) {
        await documents?.close();
        throw error;
      }
      const hostedClients = documents ? publishHostedClients(documents, proc.redirectUri) : undefined;
      registerDisposable(proc.baseUrl, {
        caseId,
        stateDir: proc.stateDir,
        ...(caseId === MINIMUM_COLLECTION_CASE ? { minimumCollection: true as const } : {}),
        operatorLog: proc.operatorLog,
        proxy: proc.proxy,
        ...(proc.outbound ? { outbound: proc.outbound } : {}),
        restart: (whileStopped) => proc.restart(whileStopped),
      });
      const origins = fronted ? options.env.PDPP_VANA_GATEWAY_ORIGINS_FILE : undefined;
      const dir = await mkdtemp(join(tmpdir(), "pdpp-vana-disposable-"));
      const outerFetch = globalThis.fetch;
      let closed = false;
      const close = async (): Promise<void> => {
        if (closed) return;
        closed = true;
        unregisterDisposable(proc.baseUrl);
        // The kit's record of this server's declarations ends with it: a later disposable server can get the same port.
        forgetServer(proc.baseUrl);
        globalThis.fetch = outerFetch;
        try {
          if (origins) await unlistOrigin(origins, proc.baseUrl);
          await adapter?.teardown?.();
        } finally {
          try {
            await proc.close();
          } finally {
            await rm(wholeStoreCopies(proc.stateDir), { recursive: true, force: true });
            await documents?.close();
            await rm(dir, { recursive: true, force: true });
          }
        }
      };
      let adapter: TargetAdapter | undefined;
      try {
        // Adapters take `fetch` when they are built, so the restarting one is in place first.
        if (!(options.noRestart ?? DISPOSABLE_NO_RESTART_CASES).has(caseId)) {
          globalThis.fetch = restartAfterPublish(outerFetch, proc);
        }
        // Account takes a server origin only if the Gateway lists it for the owner: list this one while the case runs.
        // A case whose page must show this server's review lists it alone (scripts/vana-gateway-fake.mjs).
        if (origins) await appendFile(origins, `${DISPOSABLE_HOSTED_ACCOUNT_CASES.has(caseId) || inAccountEntry() ? "only " : ""}${proc.baseUrl}\n`);
        const instance = await seedSpotifyRecords(globalThis.fetch, proc);
        const raw = JSON.parse(readFileSync(options.configPath, "utf8")) as Record<
          string,
          unknown
        >;
        const { blobFixture: _blobs, streams: declaredStreams, ...rest } = raw;
        const arrangement = ARRANGEMENTS.get(caseId);
        // The view is published in `arrange`; the stream's expected owner metadata names it so the case looks for it.
        const streamsForCase = (Array.isArray(declaredStreams) ? declaredStreams : []).map((entry) => {
          const stream = entry as Record<string, unknown>;
          if (arrangement !== "publish-note-view" || stream.name !== DISPOSABLE_STREAM) return stream;
          const expected = (stream.expectedOwnerMetadata ?? {}) as Record<string, unknown>;
          return { ...stream, expectedOwnerMetadata: { ...expected, views: [{ id: DISPOSABLE_NOTE_VIEW.name, fields: [...DISPOSABLE_NOTE_VIEW.fields] }] } };
        });
        const configPath = join(dir, "target.json");
        await writeFile(
          configPath,
          JSON.stringify({
            ...rest,
            streams: streamsForCase,
            baseUrl: proc.baseUrl,
            ownerBootstrapToken: proc.ownerBootstrapToken,
            operatorToken: options.operatorToken,
            clientId: proc.clientId,
            redirectUri: proc.redirectUri,
            sourceId: proc.sourceId,
          }),
          { mode: 0o600 }
        );
        adapter = options.create(configPath, {
          ...nestedEnv(options.env, fronted),
          PDPP_VANA_DISPOSABLE_INSTANCE: instance,
          PDPP_VANA_DISPOSABLE_SERVER: "1",
          // The measured server's page recorder rewrites pages/index.json when the run ends, so a hosted-identity case that
          // reads the owner's page keeps its captures and its record of which path each review used in a folder of its own.
          ...((DISPOSABLE_HOSTED_ACCOUNT_CASES.has(caseId) || (inAccountEntry() && fronted)) && options.env.PDPP_VANA_PAGE_DIR
            ? { PDPP_VANA_PAGE_DIR: join(options.env.PDPP_VANA_PAGE_DIR, caseId.replace(/[^A-Za-z0-9.]+/gu, "-")) }
            : {}),
          ...(hostedClients ? { PDPP_VANA_HOSTED_CLIENTS: JSON.stringify(hostedClients) } : {}),
          ...(DISPOSABLE_SECOND_OWNER_CASES.has(caseId) ? { PDPP_VANA_SECOND_OWNER_BOOT: options.bootPath } : {}),
        });
        if (caseId === BAD_STATE_CASE) adapter = withBadStoreLoader(adapter, proc);
        if (caseId === UNSUPPORTED_GRANT_VERSION_CASE) adapter = withUnsupportedGrantVersions(adapter, proc);
        if (confidentialSecret !== undefined) adapter = withConfidentialTokenFamily(adapter, proc, confidentialSecret);
        if (caseId === UNRECOGNIZED_TOKEN_KIND_CASE) adapter = withUnrecognizedTokenKind(adapter, proc);
        const { streams } = (await adapter.setup()) as { streams: readonly SeededStream[] };
        const arrange =
          arrangement === "publish-note-view"
            ? async () => {
                await publishNoteView(options.env, proc, options.operatorToken, adapter!);
                return streams;
              }
            : arrangement === "publish-title-alias"
              ? async () => {
                  // Same fields as the titles view under another name, so the cursor's view dimension changes alone.
                  await publishSourceView(options.env, proc, options.operatorToken, "conformance-notes.json", [{ view: { name: WRVA_EQUIVALENT_VIEW, fields: ["id", "title"] }, stream: "notes" }], VANA_RESOURCES_SOURCE_ID);
                  return streams;
                }
              : arrangement === "publish-summary-view"
                ? async () => {
                    await publishSourceView(options.env, proc, options.operatorToken, "conformance-selection.json", [{ view: { name: "summary", fields: ["id", "title"] }, stream: "fixture_items" }], "https://pdpp-conformance.invalid/source/selection");
                    return streams;
                  }
                : arrangement === "publish-chronological-view"
                  ? async () => {
                      await publishSourceView(options.env, proc, options.operatorToken, "conformance-selection.json", DISPOSABLE_CHRONOLOGICAL_VIEWS, "https://pdpp-conformance.invalid/source/selection");
                      return streams;
                    }
                  : undefined;
        if (GRANT_INTEGRITY_CASES.has(caseId)) adapter = withGrantIntegrityTrial(adapter, proc, streams);
        return { adapter, streams, close, ...(arrange ? { arrange } : {}) };
      } catch (error) {
        await close();
        throw error;
      }
    },
  };
}
