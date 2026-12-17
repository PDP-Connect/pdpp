// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's side of a consent, driven through the real Vana Account page in a headless browser.
//
// Account's /pdpp/authorize page is what the owner sees and clicks. This module pushes the client's request to Account
// (POST /api/pdpp/par, as an app does), opens the page in headless Chromium (never a visible window) with a wallet
// signer for the harness's own owner wallet, reads what the page renders, drives its controls (approve, deny, the
// stream, field and time choices it offers) and returns where the page sent the owner. Everything after the wallet
// signature is the real flow: the Personal Server verifies the signature at /pdpp/v1/owner/token and decides every
// approval itself.
//
// A control the page does not offer is reported as not offered (stop.control). Nothing here invents a control.

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import type { AuthorizationOwnerChoice, EnvelopeConsentFixture } from "@pdpp/conformance-suite";
import { bindExchangeRecorder, CaseStop, type KeptExchange, recordProductExchange, stop } from "@pdpp/conformance-suite";
import { isProductRoute, KeptByRequest, recordedOwnerDecision } from "./vana-ps-page-exchanges.ts";
import { followReview, handleReviewRoute, keepProductExchange, type PageRoute, REVIEW_PATH } from "./vana-ps-review-bytes.ts";
import { serverKey } from "./vana-timed-window.ts";
import { envelopeKeyStillArrives, type PageObservation } from "./vana-ps-page-read.ts";
import { completedApprovalGrant } from "./vana-ps-approved-grant.ts";
import { type PageRender, renderInPage } from "./vana-ps-render.ts";

type Json = Record<string, unknown>;

// The functions evaluated in the page run in the browser. This build has no DOM library, so the browser's globals are
// declared here, for this module only.
// biome-ignore lint/suspicious/noExplicitAny: browser globals of code that runs in the page
declare const document: any;
// biome-ignore lint/suspicious/noExplicitAny: browser globals of code that runs in the page
declare const window: any;
// biome-ignore lint/suspicious/noExplicitAny: browser element types of code that runs in the page
type HTMLElement = any;
// biome-ignore lint/suspicious/noExplicitAny: browser element types of code that runs in the page
type Element = any;

/** A control the owner's page does not offer: an unbound operation, the product's to supply (Not run, `control:`). */
const notOffered = (message: string) => stop.control("owner-page.control", message);

/** Where the run reaches Account's page and what it signs with. */
export interface PageOwnerConfig {
  /** Where the run writes each review's rendered HTML, text and screenshot; omitted: nothing is written. */
  readonly artifactDir?: string;
  /** Account's origin as the run reaches it (PDPP_VANA_ACCOUNT_URL). */
  readonly accountOrigin: string;
  /** The unity-surfaces checkout Account runs from; Playwright and viem are loaded from its install. */
  readonly checkout: string;
  /**
   * A seeded wrong page, for calibrating the reader: the page is altered after it renders, before it is read.
   * `strip-held-data` removes the "After access ends" section, its first-view line and the onward-disclosure paragraph.
   */
  readonly fault?: "strip-held-data";
  /** Origins besides Account and the Personal Server the page may reach: the run's own logo-host listener, read at each page. */
  readonly passThroughOrigins?: () => Promise<readonly string[]>;
  /** The owner wallet's private key: the key the server's owner address was made from. */
  readonly ownerKey: string;
  /** The Personal Server the page calls, as the run reaches it. */
  readonly personalServerOrigin: string;
  /**
   * Called before each request is opened. Account takes the owner's Personal Server from the Gateway's list for the
   * owner, so a run with several servers makes this one the owner's server first (selectGatewayServer).
   */
  readonly select?: () => Promise<void>;
  /** The Account session cookie value written by scripts/vana-account.sh. */
  readonly sessionCookie: string;
}

/** What the page offered the owner and did, for the review's artifact record. */
export interface PageReviewRecord {
  readonly alert: string | null;
  readonly controls: readonly string[];
  readonly path: "page";
  readonly seq: number;
  readonly session: string | null;
}

/** The request the page made that the server answered with an error: kept so the answer is a recorded exchange. */
export interface AnsweredRequest {
  readonly method: string;
  readonly url: string;
  readonly headerNames: readonly string[];
  /** The request body the page sent, with secret-bearing fields redacted; absent when the page sent none. */
  readonly body?: string;
}

const SECRET_FIELD = /token|secret|password|authorization|cookie|verifier|signature|assertion/iu;

/** A request body as the case keeps it: JSON with secret-bearing fields redacted, anything else not kept. */
export function redactedBody(raw: string | null | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  const redact = (value: unknown, key = ""): unknown => {
    if (SECRET_FIELD.test(key)) {
      return "[redacted]";
    }
    if (Array.isArray(value)) {
      return value.map((item) => redact(item));
    }
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, k)]));
    }
    return value;
  };
  try {
    return JSON.stringify(redact(JSON.parse(raw))).slice(0, 4000);
  } catch {
    return undefined;
  }
}

/** The product's own answer to the page's approve or deny request, as it was sent: what the decision's evidence rests on. */
export interface PageDecisionReply {
  readonly source: string;
  readonly status: number;
  readonly body: string;
  readonly contentType?: string;
  /** The JSON member that names the app's redirect, when it is not `redirect_uri`. */
  readonly redirectMember?: string;
}

/** Name the product route that answered an owner-decision request: who served it, the method and the path, with the session left out. */
export function decisionRouteLabel(method: string, rawUrl: string): string {
  const url = new URL(rawUrl);
  // Account serves its routes under /api/ (the browser may name its host localhost); the Personal Server's are /pdpp/v1/.
  const who = url.pathname.startsWith("/api/") ? "Account" : "Personal Server";
  const last = url.pathname.split("/").pop() ?? "";
  const what = last === "approve" ? "approval" : last === "deny" ? "denial" : `${last} step`;
  return `${who} owner ${what} (${method} ${url.pathname.replace(/\/(api\/pdpp-(?:consent|recovery)|pdpp\/v1\/authorize)\/[^/]+\//u, "/$1/{session}/")})`;
}

export type PageDecision =
  /** The page sent the owner on to the app. `reply` is the answer to the decision the page sent, when one was read. */
  | { readonly kind: "redirect"; readonly location: string; readonly reply?: PageDecisionReply }
  /** The server, through Account's consent route, answered the decision with an error; the page showed it. */
  | { readonly kind: "answered"; readonly status: number; readonly body: string; readonly request?: AnsweredRequest }
  /** The page showed an error of its own and sent the owner nowhere. */
  | { readonly kind: "refused"; readonly reason: string }
  /** The page's own checks kept its decision button from being used, so no decision reached the server. */
  | { readonly kind: "blocked"; readonly reason: string }
  /**
   * The page the product served disabled its Approve button and showed its own reason. That is the product's observable
   * answer to the request: no grant and no denial happened, and the owner could not approve.
   */
  | { readonly kind: "owner-page-refused-approval"; readonly reason: string; readonly url: string };

/** Scope the owner can read at the actual click, not a reconstruction of the server review. */
export type OwnerScope = readonly { readonly name: string; readonly fields: readonly string[] }[];

export interface ApprovalPageCapture {
  readonly streams?: OwnerScope;
  /** Why the page's scope was not read completely, when it was not. */
  readonly scopeFault?: string;
  /** Server review fetched before this click, not proof that the server used it. */
  readonly reviewDigest?: string;
  /** Digest independently read from the page's subsequent deciding request body. */
  readonly decisionDigest?: string;
}

/**
 * Runs in the browser: the streams the page keeps and their checked fields, or the first reason it is not a complete scope
 * (a kept row without readable field controls is not one).
 */
export function readOwnerScopeResult(
  root: { querySelectorAll(selector: string): Iterable<Element> } = document
): { readonly streams: OwnerScope } | { readonly fault: string } {
  const prefix = "pdpp-stream-row-";
  const rows = [...root.querySelectorAll('[data-testid^="pdpp-stream-row-"]')];
  const seen = new Set<string>();
  const streams: { name: string; fields: string[] }[] = [];
  if (!rows.length) return { fault: "the page shows no stream rows" };
  for (const row of rows) {
    if (!row.getClientRects().length) continue;
    const name = (row.getAttribute("data-testid") ?? "").slice(prefix.length);
    if (!name) return { fault: "a stream row has no name" };
    if (seen.has(name)) return { fault: `stream ${name} is shown twice` };
    seen.add(name);
    const descendants: Element[] = [...row.querySelectorAll("[data-testid]")];
    const keep = descendants.find((element) => element.getAttribute("data-testid") === `pdpp-stream-keep-${name}`);
    const declined = row.getAttribute("data-declined");
    if (keep && (keep.tagName !== "INPUT" || keep.type !== "checkbox")) return { fault: `the keep control of ${name} is not a checkbox` };
    if (declined === "true" || declined === "" || keep?.checked === false) {
      if (keep?.checked === true) return { fault: `${name} is marked declined while its keep checkbox is checked` };
      continue;
    }
    if (declined !== null && declined !== "false") return { fault: `${name} has an unreadable declined mark (${declined})` };
    const container = descendants.find((element) => element.getAttribute("data-testid") === `pdpp-fields-${name}`);
    if (!container) {
      // A review the owner reads without the narrowing controls states each kept stream's fields as text: "Fields: a, b".
      // The line is the page's own resolved list, so it must be visible: the owner reads it at the click.
      const resolved = descendants.find((element) => element.getAttribute("data-testid") === `pdpp-stream-fields-${name}`);
      if (!resolved || resolved.getClientRects?.().length === 0) return { fault: `${name} is kept and the page shows no field list for it` };
      const stated = /^Fields:\s*(?<list>.+)$/u.exec((resolved.textContent ?? "").replace(/\s+/gu, " ").trim())?.groups?.list;
      if (stated === undefined) return { fault: `${name} is kept and the page shows no field list for it` };
      const listed = stated.split(",").map((field) => field.trim());
      if (listed.some((field) => !field) || new Set(listed).size !== listed.length) return { fault: `the stated fields of ${name} are unnamed or repeated` };
      streams.push({ name, fields: listed });
      continue;
    }
    if (!container.getClientRects().length) return { fault: `the field list of ${name} is not visible` };
    const fieldPrefix = `pdpp-field-${name}-`;
    const controls: Element[] = [...container.querySelectorAll('input[type="checkbox"][data-testid]')]
      .filter((element) => (element.getAttribute("data-testid") ?? "").startsWith(fieldPrefix));
    if (!controls.length) return { fault: `${name} is kept and its field list has no checkbox` };
    const names = controls.map((element) => (element.getAttribute("data-testid") ?? "").slice(fieldPrefix.length));
    if (names.some((field) => !field) || new Set(names).size !== names.length) return { fault: `the field controls of ${name} are unnamed or repeated` };
    streams.push({ name, fields: names.filter((_, i) => controls[i]?.checked === true) });
  }
  return seen.size ? { streams } : { fault: "no stream row is visible" };
}

/** A kept row without readable field controls is not a complete scope. */
export function readOwnerScope(root: { querySelectorAll(selector: string): Iterable<Element> } = document): OwnerScope | null {
  const read = readOwnerScopeResult(root);
  return "streams" in read ? read.streams : null;
}

/** The wording the page shows for one stream before the owner chooses; a member the page does not show is null. */
export interface StreamWording {
  readonly description: string | null;
  readonly detail: string | null;
  readonly label: string | null;
  readonly stream: string;
}

/** Runs in the browser: what each stream row shows of the stream's own wording (label, detail, description). */
export function readStreamWording(root: { querySelectorAll(selector: string): Iterable<Element> } = document): readonly StreamWording[] {
  const prefix = "pdpp-stream-row-";
  const shown = (row: Element, id: string): string | null => {
    const found = [...row.querySelectorAll("[data-testid]")].find((element) => element.getAttribute("data-testid") === id);
    return found ? (found.textContent ?? "").replace(/\s+/gu, " ").trim() : null;
  };
  return [...root.querySelectorAll('[data-testid^="pdpp-stream-row-"]')].flatMap((row) => {
    const stream = (row.getAttribute("data-testid") ?? "").slice(prefix.length);
    return stream
      ? [
          {
            stream,
            label: shown(row, `pdpp-stream-label-${stream}`),
            detail: shown(row, `pdpp-stream-detail-${stream}`),
            description: shown(row, `pdpp-stream-description-${stream}`),
          },
        ]
      : [];
  });
}

function reviewDigestOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const fields = value as Json;
  const digest = fields.review_digest ?? fields.reviewDigest;
  return typeof digest === "string" && digest.length > 0 ? digest : undefined;
}

/** The browser's own record of the assets one review loaded. */
export interface ReviewAssets {
  /** Every URL the browser requested for the page, in order, including requests the kit refused. */
  readonly requestedUrls: readonly string[];
  /** The first http(s) image shown inside the review (a data: or inline monogram is not a remote logo); null when none. */
  readonly visibleIconUrl: string | null;
  /** True when no request was still in flight when the capture was taken. */
  readonly complete: boolean;
}

/** The http(s) images the review shows, read in the page: those with a rendered box inside the review element. */
export function remoteImagesInPage(): readonly string[] {
  const root = document.querySelector('[data-testid="pdpp-consent-review"]') ?? document.body;
  return [...root.querySelectorAll("img")]
    .filter((image) => image.getClientRects().length > 0 && window.getComputedStyle(image).visibility !== "hidden")
    .map((image) => image.currentSrc || image.src)
    .filter((source) => /^https?:/iu.test(source));
}

export interface PageReview {
  readonly approvalPage?: ApprovalPageCapture | undefined;
  /** The review the page approved, when the page fetched it at the owner's click and its digest matches the deciding request. */
  readonly approvedEnvelope?: Json | undefined;
  /** Grant named by this run’s own approval response, only if it matches the callback. */
  readonly completedGrantId?: string | undefined;
  /** Rendered immediately before the deciding click, for that same bound review. */
  readonly approvedHtml?: string | undefined;
  /**
   * The owner's decision on this page. `digest` is a review digest the page did not show: the page's own Approve is
   * clicked and the browser sends that digest in place of the one the page held (a stale approval). Without it the
   * page's own digest goes out, as before.
   */
  readonly decide: (decision: "approve" | "decline", options?: { readonly digest?: string }) => Promise<PageDecision>;
  /** The review the page fetched from the server for its own session, as the page received it. */
  readonly envelope: Json;
  /** The rendered page the owner sees, as HTML (scripts and styles removed). */
  readonly html: string;
  /** A recovery review's app name and access rows as the owner sees them; absent on any other page. */
  readonly recoveryReading?: RecoveryPageReading | undefined;
  /**
   * What the browser asked for while it loaded this review, and the remote image the owner could see on it. Read from
   * the browser's own request events (a request the kit then refused still shows), not from the page's HTML.
   */
  readonly assets?: ReviewAssets | undefined;
  readonly observed: PageObservation;
  /**
   * What the page showed of each stream's wording, and the review the page held, before the owner made any choice on it:
   * the earlier step of a choice. Absent when the page could not be read before the choice.
   */
  readonly preview?: { readonly review: Json; readonly streams: readonly StreamWording[]; readonly html?: string } | undefined;
  /** Every place the page shows authored text, read in the page (src/vana-ps-render.ts). */
  readonly render: PageRender;
  readonly record: PageReviewRecord;
  readonly session: string;
  /** Controls the owner's choice reached that the page shows ticked and locked (see LockedField); empty when none. */
  readonly locked?: readonly LockedField[];
}

/**
 * A narrowing control the owner's page shows ticked and locked. Vana's page labels every minimum field Required and
 * disables its checkbox, so the owner has no way to remove it: the outcome the case is given instead of an error.
 */
export interface LockedField {
  readonly field: string;
  readonly outcome: "locked, required";
  /** The saved page the control was read on (the file name in the run's pages folder), absent when no folder is kept. */
  readonly page: string | null;
  readonly stream: string;
}

/** The words for a locked control when the caller cannot take it as an outcome. */
const lockedMessage = (row: Omit<LockedField, "page">) =>
  `An owner narrowing control for the field ${row.field} of ${row.stream} (the page shows it as required)`;

/** One checkbox the page offers for a field of a stream. */
export interface OfferedField {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly field: string;
}

/**
 * What the owner's wish for a stream's fields asks of the page's checkboxes. A disabled control that is ticked and would
 * have to be unticked is locked: the owner cannot narrow below it, so it is recorded and left as it is. A disabled control
 * that cannot be put where the owner wants it otherwise (a disabled, unticked box the owner wants ticked) is a control the
 * page does not offer, and stops the choice as before. An enabled control is set.
 */
export function planFieldChoice(
  stream: string,
  offered: readonly OfferedField[],
  wanted: readonly string[]
): { readonly locked: readonly Omit<LockedField, "page">[]; readonly set: readonly { field: string; checked: boolean }[]; readonly unoffered?: string } {
  const locked: Omit<LockedField, "page">[] = [];
  const set: { field: string; checked: boolean }[] = [];
  for (const row of offered) {
    const want = wanted.includes(row.field);
    if (want === row.checked) {
      continue;
    }
    if (row.disabled && row.checked) {
      locked.push({ stream, field: row.field, outcome: "locked, required" });
      continue;
    }
    if (row.disabled) {
      return {
        locked,
        set,
        unoffered: `An owner narrowing control for the field ${row.field} of ${stream} (the page shows it as required)`,
      };
    }
    set.push({ field: row.field, checked: want });
  }
  return { locked, set };
}

/** A refusal the owner's page received instead of a review: the product's own answer to the request the page made. */
export interface PageRefusal {
  readonly body: string;
  /** The product member that answered: the page's review read, or the Personal Server's opening of the session. */
  readonly member: "authorization.review" | "authorization.submit";
  readonly method: string;
  readonly status: number;
  readonly url: string;
}

/** Account's own answer to the client's pushed request: the request_uri it gave, the status and the whole body. */
export interface PushedRequest {
  readonly body: Json;
  readonly requestUri: string;
  readonly status: number;
}

export type PageOutcome =
  | { readonly kind: "review"; readonly review: PageReview; readonly requested?: PushedRequest }
  /**
   * The page could not be used for this request; the JSON route stays the way to reach the owner step. `returned` is the
   * app's callback the owner reached by the page's own "Return to the app" control, set only when the caller asked to follow it.
   */
  | {
      readonly kind: "unreachable";
      readonly reason: string;
      readonly returned?: string;
      /** The product's answer to the denial that "Return to the app" sent, when `returned` is set and the answer was read. */
      readonly returnedReply?: PageDecisionReply;
      /**
       * The server session the page opened for the request, set when the page showed a review and the owner's choice is one
       * its controls do not offer (`routeWhenNotOffered`): the same review is then reached on Account's consent route.
       */
      readonly session?: string;
      /** The control the page lacks for the owner's choice, as the page reported it. Set with `session`, never without it. */
      readonly notOffered?: string;
      /**
       * What the page showed instead of a review: the answer the product gave the page, as the page received it (the
       * Personal Server's refusal of the request, or Account's route carrying the server's refusal of the review).
       */
      readonly refusal?: PageRefusal;
      /** Account's pushed-request route refused the client's request: its status and error code. */
      readonly pushRefusal?: { readonly status: number; readonly errorCode?: string; readonly body?: Json };
      /** The request Account took for this page (absent when Account refused the push). */
      readonly requested?: PushedRequest;
    };

const REVIEW_READY_MS = 60_000;
/** The terminal or inline error the Account page shows, with its code, or null when it shows none. */
function pageErrorInPage(): { code: string; testid: string; text: string } | null {
  const element = document.querySelector('[data-testid="pdpp-consent-fatal"], [data-testid="pdpp-consent-error"]');
  if (!element) {
    return null;
  }
  return {
    code: element.getAttribute("data-error-code") ?? "",
    testid: element.getAttribute("data-testid") ?? "",
    text: ((element as HTMLElement).innerText ?? "").replace(/\s+/gu, " ").trim().slice(0, 400),
  };
}

const DECISION_MS = 30_000;

/**
 * Whether the owner approves once more on a re-rendered review. After a narrowing the page refetches the review the
 * server resolves (a new digest) and may show `stale_review` before it sent any approve: the owner then sees the
 * current review and clicks Approve again. This is true only for that case, once: an approval, the page's stale banner,
 * no approve request sent yet, and no earlier retry.
 */
export function shouldApproveAgain(state: {
  decision: string;
  errorCode: string;
  approveSent: boolean;
  retried: boolean;
  /** The approval carried a digest the page did not show: the refusal is the answer, not a prompt to approve again. */
  staleOnPurpose?: boolean;
}): boolean {
  return (
    state.decision === "approve" && state.errorCode === "stale_review" && !state.approveSent && !state.retried && state.staleOnPurpose !== true
  );
}

/** The owner's approve request, on Account's consent route or the Personal Server's own. */
export const APPROVE_PATH = /^\/(?:api\/pdpp-consent|pdpp\/v1\/authorize)\/[^/]+\/approve$/u;

/**
 * The approve request's body with its `review_digest` replaced, or undefined when the body is not a JSON object that
 * carries one. Everything else the page sent (choices, consent) is kept as the page sent it.
 */
export function approvalBodyWithDigest(raw: string | null | undefined, digest: string): string | undefined {
  if (!raw) return undefined;
  try {
    const body: unknown = JSON.parse(raw);
    if (typeof body !== "object" || body === null || Array.isArray(body) || typeof (body as Json).review_digest !== "string") {
      return undefined;
    }
    return JSON.stringify({ ...(body as Json), review_digest: digest });
  } catch {
    return undefined;
  }
}
const CONTEXTS_OPEN_AT_MOST = 24;

/** One line per timed step beside the run's page captures, so a report can say what an opening through the page costs. */
function noteTiming(step: string, ms: number): void {
  const dir = process.env.PDPP_VANA_PAGE_DIR;
  if (!dir) return;
  try {
    appendFileSync(join(dir, "page-times.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), step, ms })}\n`);
  } catch {
    // A timing line is never worth a request.
  }
}

/** Where an app's `redirect_uri` is, without its query, for matching the page's final navigation. */
function bare(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

/**
 * The pushed authorization request Account accepts, built from the parameters the client sent. An app cannot push a
 * parameter Account's PAR does not carry, so a request shaped differently (no PKCE challenge, no redirect target, a detail
 * that names no source) is not one the page can show: the caller reads its reason. One request is pushed per source, carrying
 * every detail the app sent for it.
 */
export function pushedRequestFrom(parameters: Json): { ok: true; body: Json } | { ok: false; reason: string } {
  const { client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge } = parameters;
  if (typeof clientId !== "string" || typeof redirectUri !== "string" || typeof challenge !== "string") {
    return { ok: false, reason: "the request carries no client_id, redirect_uri and PKCE challenge Account's PAR needs" };
  }
  const details = parameters.authorization_details;
  if (!Array.isArray(details) || details.length === 0) {
    return { ok: false, reason: "the request carries no authorization detail for Account's PAR to take" };
  }
  // A multi-source request is N requests, one per source (Account's PAR), each carrying its details. A source named twice is a
  // package for one source, not a second source: its details ride in one entry so Account's own one-detail rule answers it
  // (invalid_authorization_details). A detail that names no source (an unsupported type) rides with the first request as sent,
  // so Account's own answer to it is the product's and none is dropped here.
  const requests: Json[] = [];
  const bySource = new Map<string, Json>();
  const unnamed: unknown[] = [];
  for (const detail of details as unknown[]) {
    const source = (detail as Json | undefined)?.source as Json | undefined;
    // A lifecycle recovery request (Core 1804) names no source: Account keys its one entry by the detail type.
    const recovery = (detail as Json | undefined)?.type === "https://pdpp.dev/grant-lifecycle";
    if (!recovery && typeof source?.id !== "string") {
      unnamed.push(detail);
      continue;
    }
    const sourceId = recovery ? "https://pdpp.dev/grant-lifecycle" : (source?.id as string);
    const held = bySource.get(sourceId);
    if (held) {
      (held.authorization_details as unknown[]).push(detail);
      continue;
    }
    const entry: Json = {
      source_id: sourceId,
      code_challenge: challenge,
      code_challenge_method: "S256",
      authorization_details: [detail],
    };
    bySource.set(sourceId, entry);
    requests.push(entry);
  }
  const [first] = requests;
  if (!first) return { ok: false, reason: "the authorization detail names no source" };
  first.authorization_details = [...(first.authorization_details as unknown[]), ...unnamed];
  const display = parameters.client_display;
  return {
    ok: true,
    body: {
      client_id: clientId,
      redirect_uri: redirectUri,
      state: typeof parameters.state === "string" && parameters.state ? parameters.state : "vana-page-state",
      ...(typeof display === "object" && display !== null && !Array.isArray(display) ? { client_display: display } : {}),
      ...(typeof parameters.ui_locales === "string" && parameters.ui_locales
        ? { ui_locales: parameters.ui_locales }
        : {}),
      requests,
    },
  };
}

// The slice of Playwright this module uses, so the module needs no type dependency.
interface Locator {
  click(options?: { timeout?: number; trial?: boolean; force?: boolean }): Promise<void>;
  count(): Promise<number>;
  evaluate<T>(fn: (element: HTMLElement) => T): Promise<T>;
  fill(value: string, options?: { timeout?: number }): Promise<void>;
  first(): Locator;
  isChecked(): Promise<boolean>;
  isDisabled(): Promise<boolean>;
  isVisible(): Promise<boolean>;
  setChecked(checked: boolean, options?: { timeout?: number }): Promise<void>;
}
interface Page {
  close(): Promise<void>;
  content(): Promise<string>;
  evaluate<T, A>(fn: (arg: A) => T, arg: A): Promise<T>;
  goto(url: string, options?: { timeout?: number; waitUntil?: string }): Promise<unknown>;
  locator(selector: string): Locator;
  on(event: "request", handler: (request: PwRequest) => void): void;
  on(event: "response", handler: (response: PwResponse) => void): void;
  on(event: "requestfinished" | "requestfailed", handler: (request: PwRequest) => void): void;
  screenshot(options: { fullPage: boolean; path: string }): Promise<unknown>;
  url(): string;
  waitForFunction<A>(fn: (arg: A) => unknown, arg: A, options?: { timeout?: number }): Promise<unknown>;
  waitForSelector(selector: string, options?: { state?: string; timeout?: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
}
interface PwRequest {
  headers(): Record<string, string>;
  method(): string;
  postData?(): string | null;
  url(): string;
}
interface PwResponse {
  headers(): Record<string, string>;
  json(): Promise<unknown>;
  request(): PwRequest;
  status(): number;
  text(): Promise<string>;
  url(): string;
}
interface PwRoute {
  abort(): Promise<void>;
  continue(options?: { postData?: string }): Promise<void>;
  fetch(): Promise<{ text(): Promise<string> }>;
  fulfill(options: { body: string; response: { text(): Promise<string> } } | { body: string; status: number }): Promise<void>;
  request(): PwRequest;
}
interface Context {
  addCookies(cookies: { name: string; url: string; value: string }[]): Promise<void>;
  addInitScript<A>(script: string | ((arg: A) => void), arg?: A): Promise<void>;
  /** Requests made here carry the context's own cookies. */
  readonly request: { get(url: string): Promise<{ json(): Promise<unknown> }> };
  close(): Promise<void>;
  exposeFunction(name: string, fn: (...args: string[]) => unknown): Promise<void>;
  newPage(): Promise<Page>;
  route(pattern: string, handler: (route: PwRoute) => void | Promise<void>): Promise<void>;
}
interface Browser {
  close(): Promise<void>;
  newContext(options: { viewport: { height: number; width: number } }): Promise<Context>;
}
interface Playwright {
  chromium: { launch(options: { executablePath?: string; headless: true }): Promise<Browser> };
}

/** An installed headless Chromium Playwright can drive, newest first, when its own revision is not installed. */
function installedHeadlessShell(): string | undefined {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");
  if (!existsSync(root)) {
    return;
  }
  const revisions = readdirSync(root)
    .filter((name) => name.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const revision of revisions) {
    const executable = join(root, revision, "chrome-headless-shell-linux64", "chrome-headless-shell");
    if (existsSync(executable)) {
      return executable;
    }
  }
  return;
}

/** What the page reads, evaluated in the page. Plain text only. */
function observeInPage(): PageObservation {
  const find = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (element: Element | null) => (element ? (element.textContent ?? "").replace(/\s+/gu, " ").trim() : null);
  const purpose = find("pdpp-purpose");
  const code = find("pdpp-purpose-code");
  // The purpose sentence alone: the page adds the code chip and, for a purpose outside the registry, a status note.
  // The page puts the code chip inside a "Purpose ID:" label; the label goes with it.
  let purposeText: string | null = null;
  if (purpose) {
    const sentence = purpose.cloneNode(true) as Element;
    const chip = sentence.querySelector('[data-testid="pdpp-purpose-code"]');
    (chip?.parentElement && chip.parentElement !== sentence ? chip.parentElement : chip)?.remove();
    sentence.querySelector('[data-testid="pdpp-purpose-unregistered"]')?.remove();
    purposeText = (sentence.textContent ?? "").replace(/\s+/gu, " ").trim();
  }
  const trust = find("pdpp-trust-indicator");
  const review = find("pdpp-consent-review");
  const firstView = [...(review?.querySelectorAll("p") ?? [])]
    .map((paragraph) => text(paragraph))
    .find((line) => line?.startsWith("The app may keep copies"));
  const streamNecessity: Record<string, string> = {};
  for (const element of document.querySelectorAll('[data-testid^="pdpp-stream-necessity-"]')) {
    const id = element.getAttribute("data-testid") ?? "";
    const label = text(element);
    if (label) {
      streamNecessity[id.slice("pdpp-stream-necessity-".length)] = label;
    }
  }
  const timeExplanations: Record<string, string> = {};
  for (const element of document.querySelectorAll('[data-testid^="pdpp-stream-time-"]')) {
    const id = element.getAttribute("data-testid") ?? "";
    const name = id.slice("pdpp-stream-time-".length);
    if (!name.includes("notice-") && text(element)) {
      timeExplanations[name] = text(element) as string;
    }
  }
  // The page keeps some of the time explanation in notices of their own (a record can leave the window, content may
  // exceed the bound), each in a sibling element named after the stream. They are part of what the page tells the owner
  // about the time bound: a sentence the stream's own text does not already carry is added, never repeated. The
  // "Technical details" disclosure inside a notice is not part of the sentence.
  for (const element of document.querySelectorAll('[data-testid^="pdpp-stream-time-notice-"]')) {
    const rest = (element.getAttribute("data-testid") ?? "").slice("pdpp-stream-time-notice-".length);
    const stream = Object.keys(timeExplanations).find((name) => rest.startsWith(`${name}-`));
    if (stream === undefined) {
      continue;
    }
    const sentence = text(element.querySelector("p") ?? element);
    const held = timeExplanations[stream];
    if (held !== undefined && sentence && !held.includes(sentence)) {
      timeExplanations[stream] = `${held} ${sentence}`;
    }
  }
  const envelopeByStream: Record<string, string> = {};
  for (const element of document.querySelectorAll('[data-testid^="pdpp-stream-envelope-"]')) {
    const id = element.getAttribute("data-testid") ?? "";
    envelopeByStream[id.slice("pdpp-stream-envelope-".length)] = text(element) as string;
  }
  return {
    envelope: { byStream: envelopeByStream, statement: text(find("pdpp-envelope-disclosure")) },
    accessMode: text(find("pdpp-access-mode")),
    // A machine value (a time element's datetime) when the page carries one; its words otherwise.
    accessEnds: find("pdpp-expires-at")?.getAttribute("datetime") ?? text(find("pdpp-expires-at")),
    firstViewHeldDataLine: firstView ?? null,
    heldDataStatements: [...(find("pdpp-held-data-statements")?.querySelectorAll("li") ?? [])].map(
      (item) => text(item) as string
    ),
    language: document.documentElement.getAttribute("lang"),
    onwardDisclosure: text(find("pdpp-onward-disclosure")),
    heldDataSectionHasControls: (() => {
      const section = find("pdpp-category-held-data");
      return section ? section.querySelector("a[href], button, details, summary, [role='button']") !== null : null;
    })(),
    purpose: { code: text(code), text: purposeText },
    requesterName: text(find("pdpp-requester-name")),
    requesterMonogram: text(find("pdpp-requester-monogram")),
    sourceName: (() => {
      const name = find("pdpp-source-name");
      return name
        ? { direction: name.getAttribute("dir"), language: name.getAttribute("lang"), text: text(name) as string }
        : null;
    })(),
    streamNecessity,
    timeExplanations,
    trust: { state: trust?.getAttribute("data-trust") ?? null, text: text(trust) },
  };
}

/** Whether the page has stopped waiting and says it cannot show a review. */
function pageRefusedInPage(): boolean {
  const text = (document.body.innerText as string).replace(/\s+/gu, " ");
  return /cannot be approved|refused it|Sign in to Vana|unavailable|Try again|could not be completed/iu.test(text);
}

/** The page as the owner sees it, as HTML: the document without scripts, styles and the framework's payload. */
function visibleHtmlInPage(): string {
  const clone = document.documentElement.cloneNode(true) as HTMLElement;
  for (const element of clone.querySelectorAll("script, style, noscript, link, meta, template")) {
    element.remove();
  }
  return `<!doctype html>${clone.outerHTML}`;
}

/** What a recovery review shows the owner: the requesting app's name and, per access listed, the row's text and date. */
export interface RecoveryPageReading {
  /** The text of the element that names the requesting app. */
  readonly requester: string;
  /** One entry per access row: its visible text, and the machine-readable `datetime` of its date element ("" when none). */
  readonly rows: readonly { readonly date: string; readonly text: string }[];
}

/**
 * The marked elements of a recovery review as the owner sees them; undefined when the page is not one or does not mark
 * the app's name. The page marks the app's name `pdpp-recovery-app-name` and each access `pdpp-recovery-row-<grant id>`,
 * whose date is a `<time datetime>`.
 */
function recoveryReadingInPage(): RecoveryPageReading | undefined {
  const root = document.querySelector('[data-testid="pdpp-recovery"]');
  const app = root?.querySelector('[data-testid="pdpp-recovery-app-name"]');
  if (!(root && app)) {
    return undefined;
  }
  const squash = (text: string): string => text.replace(/\s+/gu, " ").trim();
  const rows = [...root.querySelectorAll('[data-testid^="pdpp-recovery-row-"]')].map((row: Element) => ({
    date: row.querySelector("time")?.getAttribute("datetime") ?? "",
    text: squash((row as HTMLElement).innerText as string),
  }));
  return { requester: squash((app as HTMLElement).innerText as string), rows };
}

/** The seeded wrong page: what the page said about held data and onward disclosure is removed after it rendered. */
function stripHeldDataInPage(): void {
  for (const element of document.querySelectorAll(
    '[data-category="held-data"], [data-testid="pdpp-held-data-statements"], [data-testid="pdpp-onward-disclosure"]'
  )) {
    element.remove();
  }
  for (const paragraph of document.querySelectorAll("p")) {
    if ((paragraph.textContent ?? "").startsWith("The app may keep copies")) {
      paragraph.remove();
    }
  }
}

function two(value: number): string {
  return String(value).padStart(2, "0");
}

/** The value a date or date-time input takes for an instant, in UTC (the page reads the input as UTC). */
export function inputValue(instant: string, type: string): string | null {
  // Native controls represent no more than three decimal digits. Do not
  // turn a real owner narrowing into a different instant just to fill one.
  const fraction = /[Tt]\d{2}:\d{2}:\d{2}\.(\d+)/u.exec(instant)?.[1];
  if (fraction !== undefined && /[^0]/u.test(fraction.slice(3))) {
    return null;
  }
  const parsed = new Date(instant);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  const date = `${parsed.getUTCFullYear()}-${two(parsed.getUTCMonth() + 1)}-${two(parsed.getUTCDate())}`;
  if (type === "date" && parsed.getTime() % 86_400_000 !== 0) {
    return null; // A date control cannot preserve a non-midnight instant.
  }
  return type === "date"
    ? date
    : `${date}T${two(parsed.getUTCHours())}:${two(parsed.getUTCMinutes())}:${two(parsed.getUTCSeconds())}.${String(parsed.getUTCMilliseconds()).padStart(3, "0")}`;
}

/**
 * The value a native date-time control keeps for `formatted` (an `inputValue` answer). Chrome stores the shortest form of a
 * datetime-local value (no seconds when they are zero, no fraction when it is zero) and Playwright's fill refuses a value
 * the control would keep differently ("Malformed value"). The instant is the same.
 */
export function nativeInputValue(formatted: string, type: string): string {
  const parts = type === "datetime-local" ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}):(\d{2})\.(\d{3})$/u.exec(formatted) : null;
  if (!parts) {
    return formatted;
  }
  const [, head, seconds, fraction] = parts;
  return fraction === "000" ? (seconds === "00" ? `${head}` : `${head}:${seconds}`) : formatted;
}

/** A bound a page's date-time control states, as the instant it names (the page reads the control as UTC). */
export function boundInstant(value: string): number {
  return new Date(/[zZ]|[+-]\d{2}:?\d{2}$/u.test(value) ? value : `${value}Z`).getTime();
}

/** What a case reads on one of Account's own screens: elements are found by their `data-testid`; text is the visible text. */
export interface ScreenPage {
  /** The value of an attribute of the element with this test id (a machine value the page states, such as data-stage); null when the element or the attribute is absent. */
  attr(testId: string, name: string): Promise<string | null>;
  bodyText(): Promise<string>;
  checked(testId: string): Promise<boolean | null>;
  click(testId: string): Promise<void>;
  count(testId: string): Promise<number>;
  fill(testId: string, value: string): Promise<void>;
  /** The normalised text of each child element of the element with this test id (a list's items, a callout's paragraphs); null when the element is absent. */
  lines(testId: string): Promise<readonly string[] | null>;
  /** Every element whose test id starts with `prefix`, in page order, with its test id and normalised text. */
  prefixed(prefix: string): Promise<readonly { id: string; text: string }[]>;
  text(testId: string): Promise<string | null>;
  /** True once an element with this test id is on the page, false when `ms` pass first. */
  waitFor(testId: string, ms: number): Promise<boolean>;
  /**
   * The page's own request to a path (what a control the kit pressed sent, and the answer it got), or null when the page
   * made none that matches and was answered. The body of the answer is read as the page received it. Without a filter it is
   * the page's last such request since it loaded. With one, it is the FIRST request that started at or after the position
   * `mark()` gave, with the method, and whose body names one of `bodyIncludesAny` (as a JSON string) when that is given: an earlier answer
   * (opening the list, a background refresh) never counts, and a later retry does not replace the press's own answer.
   */
  observed?(pathPart: string, filter?: ObservedFilter): Promise<ObservedExchange | null>;
  /** A position in the page's requests, in the order they started: a request made after this call has a later position. */
  mark?(): number;
  /**
   * Press a control and return the position in the page's requests taken the moment before the press is sent (see `mark`):
   * the control is waited for first, so a request the page makes by itself while the kit waits is before the position.
   */
  pressMarked?(testId: string): Promise<number>;
  /**
   * True once the page's own script has taken over the element with this test id (a press on it is handled by the page, not
   * by the browser's default), false when `ms` pass first. Account's pages are React: React attaches `__reactProps$<id>` to
   * every element it renders, and that is the only signal there is that a press will be handled; it is a framework internal,
   * so a change in Account that removes it ends here as a stop that says the page did not become interactive, never as a pass.
   */
  interactive?(testId: string, ms: number): Promise<boolean>;
  /** True when the element with this test id is on the page and shown (not hidden); false when absent or hidden. */
  visible?(testId: string): Promise<boolean>;
  readonly url: string;
}

/**
 * Which of the page's requests a press's own is: started at or after `since`, made to the page's own server, with this method,
 * to a pathname that EQUALS the path asked for (a trailing slash and a query are fine), and whose body, read as JSON, has
 * each member of `bodyIs` equal to the value given (an array: the same set of strings) and none of `bodyLacks`.
 */
export interface ObservedFilter {
  readonly since?: number;
  readonly method?: string;
  readonly bodyIs?: Readonly<Record<string, string | readonly string[]>>;
  readonly bodyLacks?: readonly string[];
}

/** A request the page started, in the order it started. */
export interface StartedRequest {
  readonly seq: number;
  readonly url: string;
  readonly method: string;
  readonly postData: string | null;
}

/** True when the request is the one the filter describes (see `ObservedFilter`); `pageUrl` names the server under test. */
export function pressRequestMatches(request: StartedRequest, path: string, filter: ObservedFilter, pageUrl: string): boolean {
  if (request.seq < (filter.since ?? 0)) return false;
  if (filter.method !== undefined && request.method !== filter.method) return false;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (serverKey(request.url) !== serverKey(pageUrl)) return false;
  if (url.pathname.replace(/\/+$/u, "") !== path.replace(/\/+$/u, "")) return false;
  if (filter.bodyIs === undefined && filter.bodyLacks === undefined) return true;
  let body: unknown;
  try {
    body = JSON.parse(request.postData ?? "");
  } catch {
    return false;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return false;
  const members = body as Record<string, unknown>;
  for (const [name, want] of Object.entries(filter.bodyIs ?? {})) {
    const have = members[name];
    if (typeof want === "string") {
      if (have !== want) return false;
    } else {
      if (!Array.isArray(have) || have.some((one) => typeof one !== "string")) return false;
      const got = [...new Set(have as string[])].sort();
      const wanted = [...new Set(want)].sort();
      if (got.length !== wanted.length || got.some((one, index) => one !== wanted[index])) return false;
    }
  }
  return (filter.bodyLacks ?? []).every((name) => members[name] === undefined);
}

/** The matching request that STARTED first (not the one answered first), and how many requests matched. */
export function firstStartedMatch(requests: readonly StartedRequest[], path: string, filter: ObservedFilter, pageUrl: string): { readonly first: StartedRequest | undefined; readonly count: number } {
  const matching = requests.filter((request) => pressRequestMatches(request, path, filter, pageUrl)).sort((a, b) => a.seq - b.seq);
  return { first: matching[0], count: matching.length };
}

/** One request the page made, and what it was answered. */
export interface ObservedExchange {
  readonly method: string;
  readonly url: string;
  readonly requestBody: string | null;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** With a filter: how many requests matched it (the first-started one is this exchange); more than one is recorded, not judged. */
  readonly matching?: number;
}

function screenOf(page: Page, url: string): ScreenPage {
  const selector = (testId: string) => `[data-testid="${testId}"]`;
  // The page's answers from here on, newest last; a body is read when asked for, while the page is still open.
  const answers: PwResponse[] = [];
  // The order requests started in, so "after this press" is a position and not a guess from the answers' order.
  const started = new Map<unknown, number>();
  const startedList: { seq: number; request: PwRequest }[] = [];
  const answeredBy = new Map<unknown, PwResponse>();
  let requests = 0;
  page.on("request", (request) => {
    started.set(request, requests);
    startedList.push({ seq: requests++, request });
  });
  page.on("response", (response) => {
    answers.push(response);
    answeredBy.set(response.request(), response);
  });
  return {
    url,
    mark: () => requests,
    visible: (testId) => page.locator(selector(testId)).first().isVisible(),
    observed: async (pathPart, filter) => {
      let matching: number | undefined;
      let response: PwResponse | undefined;
      if (filter) {
        // The press's request is the one that STARTED first among the matches; its reply is waited for, and a later request
        // that is answered sooner never replaces it.
        const found = firstStartedMatch(
          startedList.map(({ seq, request }) => ({ seq, url: request.url(), method: request.method(), postData: request.postData?.() ?? null })),
          pathPart,
          filter,
          url
        );
        matching = found.count;
        const own = found.first === undefined ? undefined : startedList[found.first.seq]?.request;
        response = own === undefined ? undefined : answeredBy.get(own);
      } else {
        const named = answers.filter((one) => new URL(one.url()).pathname.includes(pathPart));
        response = named[named.length - 1];
      }
      if (!response) return null;
      const request = response.request();
      return {
        method: request.method(),
        url: response.url(),
        requestBody: request.postData?.() ?? null,
        status: response.status(),
        headers: response.headers(),
        body: await response.text().catch(() => ""),
        ...(matching !== undefined && { matching }),
      };
    },
    pressMarked: async (testId) => {
      // Wait until the control can be pressed (a trial click does every check and presses nothing), then mark and press with no
      // further wait: the window left is the time the browser takes to move to the control and send the click.
      const control = page.locator(selector(testId)).first();
      await control.click({ timeout: 30_000, trial: true });
      const mark = requests;
      await control.click({ timeout: 30_000, force: true });
      return mark;
    },
    bodyText: () => page.evaluate(() => (document.body.innerText ?? "").replace(/[ \t]+/gu, " ").trim(), null),
    attr: (testId, name) =>
      page.evaluate(
        ([id, attribute]: [string, string]) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute(attribute) ?? null,
        [testId, name] as [string, string]
      ),
    checked: (testId) =>
      page.evaluate((id: string) => {
        const element = document.querySelector(`[data-testid="${id}"]`);
        return element ? Boolean((element as { checked?: boolean }).checked) : null;
      }, testId),
    click: (testId) => page.locator(selector(testId)).first().click({ timeout: 30_000 }),
    count: (testId) => page.locator(selector(testId)).count(),
    fill: (testId, value) => page.locator(selector(testId)).first().fill(value, { timeout: 30_000 }),
    lines: (testId) =>
      page.evaluate((id: string) => {
        const element = document.querySelector(`[data-testid="${id}"]`);
        return element
          ? [...element.children].map((child: Element) => (child.textContent ?? "").replace(/\s+/gu, " ").trim())
          : null;
      }, testId),
    prefixed: (prefix) =>
      page.evaluate(
        (start: string) =>
          [...document.querySelectorAll(`[data-testid^="${start}"]`)].map((element: Element) => ({
            id: element.getAttribute("data-testid") ?? "",
            text: (element.textContent ?? "").replace(/\s+/gu, " ").trim(),
          })),
        prefix
      ),
    text: (testId) =>
      page.evaluate((id: string) => {
        const element = document.querySelector(`[data-testid="${id}"]`);
        return element ? (element.textContent ?? "").replace(/\s+/gu, " ").trim() : null;
      }, testId),
    interactive: (testId, ms) =>
      page
        .waitForFunction(
          (id: string) => {
            const element = document.querySelector(`[data-testid="${id}"]`);
            return element !== null && Object.keys(element).some((key) => key.startsWith("__reactProps$"));
          },
          testId,
          { timeout: ms }
        )
        .then(
          () => true,
          () => false
        ),
    waitFor: (testId, ms) =>
      page.waitForSelector(selector(testId), { timeout: ms }).then(
        () => true,
        () => false
      ),
  };
}

export class OwnerPage {
  readonly #config: PageOwnerConfig;
  readonly #pageOrigin: string;
  readonly #open: Context[] = [];
  #browser: Promise<{ browser: Browser; account: { address: string; signMessage: (m: { message: string }) => Promise<string> } }> | undefined;
  #seq = 0;
  #parQueue: Promise<unknown> = Promise.resolve();
  readonly #ledger: Json[] = [];
  /** The review the page showed for each request's parameters (the object the caller opened it with). */
  readonly #reviews = new WeakMap<Json, PageReview>();

  constructor(config: PageOwnerConfig) {
    this.#config = config;
    // Account's completion route compares the request's Origin header with its own origin, and a dev server started
    // with `-H 127.0.0.1` names itself `localhost`. The page is therefore opened by that name: a request from the
    // other name is refused with "completion must come from Account".
    const origin = new URL(config.accountOrigin);
    this.#pageOrigin = `${origin.protocol}//localhost:${origin.port}`;
  }

  async #start() {
    const require = createRequire(join(this.#config.checkout, "apps", "account", "package.json"));
    const { chromium } = require("playwright-core") as Playwright;
    const { privateKeyToAccount } = require("viem/accounts") as {
      privateKeyToAccount: (key: string) => { address: string; signMessage: (m: { message: string }) => Promise<string> };
    };
    const account = privateKeyToAccount(this.#config.ownerKey);
    let browser: Browser;
    try {
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      if (!String(error).includes("Executable doesn't exist")) {
        throw error;
      }
      // Playwright's own browser revision is not installed. Another installed headless Chromium drives the same
      // protocol; with none, install Playwright's.
      const found = installedHeadlessShell();
      if (found) {
        browser = await chromium.launch({ headless: true, executablePath: found });
      } else {
        // playwright-core exports "./package.json" but not "./cli.js": name the installer by the package folder.
        const installer = join(dirname(require.resolve("playwright-core/package.json")), "cli.js");
        execFileSync(process.execPath, [installer, "install", "chromium-headless-shell"], { stdio: "ignore" });
        browser = await chromium.launch({ headless: true });
      }
    }
    return { browser, account };
  }

  /** Push the client's request to Account the way an app does. Account limits pushes per minute; wait out a limit. */
  #push(body: Json): Promise<{ status: number; body: Json }> {
    const push = async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: a pushed request waits out the limit before the next
        const response = await fetch(`${this.#config.accountOrigin}/api/pdpp/par`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const parsed = ((await response.json().catch(() => ({}))) ?? {}) as Json;
        if (response.status !== 429) {
          if (response.status >= 400) {
            // Account's refusal of the client's pushed request is an answer of the product: keep it on the running case.
            recordProductExchange({
              method: "POST",
              url: `${this.#config.accountOrigin}/api/pdpp/par`,
              requestHeaderNames: ["content-type"],
              requestBody: JSON.stringify(body),
              status: response.status,
              body: parsed,
            });
          }
          return { status: response.status, body: parsed };
        }
        const wait = Number(response.headers.get("retry-after") ?? "5");
        await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(wait, 1), 65) * 1000));
      }
      return { status: 429, body: { error: "rate_limited" } };
    };
    // One push at a time keeps the run inside Account's own limit.
    const queued = this.#parQueue.then(push, push);
    this.#parQueue = queued.catch(() => undefined);
    return queued;
  }

  /** Open the owner's page for a client's request and read it. */
  /**
   * `lockedIsOutcome`: a ticked, locked control the owner's choice would have to untick is returned on the review
   * (`review.locked`) and the review is read as the page shows it; without it that choice stops the case as a control the
   * page does not offer, as before.
   *
   * `routeWhenNotOffered`: a choice the page does not offer (it would untick a locked field, decline a required stream or
   * add a field the page lacks) is returned as `unreachable`, so the caller makes the same choice on the server's JSON
   * owner route and the server's own answer decides it. The page's lock is the page's rule, not the server's. A choice
   * that sets an expiry, a language or representatives keeps its stop.
   */
  async open(
    parameters: Json,
    choice?: AuthorizationOwnerChoice,
    returnToApp = false,
    lockedIsOutcome = false,
    routeWhenNotOffered = false
  ): Promise<PageOutcome> {
    const pushed = pushedRequestFrom(parameters);
    if (!pushed.ok) {
      return { kind: "unreachable", reason: pushed.reason };
    }
    const par = await this.#push(pushed.body);
    const requestUri = par.body.request_uri;
    if (par.status !== 201 || typeof requestUri !== "string") {
      return {
        kind: "unreachable",
        reason: `Account's pushed authorization request route answered ${par.status}: ${JSON.stringify(par.body).slice(0, 200)}`,
        ...(par.status >= 400 && par.status < 500
          ? {
              pushRefusal: {
                status: par.status,
                ...(typeof par.body.error === "string" ? { errorCode: par.body.error } : {}),
                body: par.body,
              },
            }
          : {}),
      };
    }
    const outcome = await this.#openAt(parameters, pushed.body, requestUri, choice, returnToApp, lockedIsOutcome, routeWhenNotOffered);
    // What Account answered to the push stays with the page's outcome: it is the client's entry answer (an accepted request is
    // Account's 201 with a request_uri), and the request_uri is what Account's completion route needs for this page.
    return { ...outcome, requested: { body: par.body, requestUri, status: par.status } };
  }

  /** Account's origin as the run reaches it. */
  get accountOrigin(): string {
    return new URL(this.#config.accountOrigin).origin;
  }

  /**
   * The app's request pushed to Account, and what Account answers a browser that holds no owner session when it opens the
   * request's page. That answer is Account's own (no cookie is sent and redirects are not followed); the page is never
   * driven, so no review is read.
   */
  async visitSignedOut(parameters: Json): Promise<
    | { readonly kind: "visited"; readonly status: number; readonly location: string | null; readonly url: string }
    | { readonly kind: "unreachable"; readonly reason: string; readonly pushRefusal?: { readonly status: number; readonly errorCode?: string } }
  > {
    const pushed = pushedRequestFrom(parameters);
    if (!pushed.ok) return { kind: "unreachable", reason: pushed.reason };
    const par = await this.#push(pushed.body);
    const requestUri = par.body.request_uri;
    if (par.status !== 201 || typeof requestUri !== "string") {
      return {
        kind: "unreachable",
        reason: `Account's pushed authorization request route answered ${par.status}: ${JSON.stringify(par.body).slice(0, 200)}`,
        ...(par.status >= 400 && par.status < 500
          ? { pushRefusal: { status: par.status, ...(typeof par.body.error === "string" ? { errorCode: par.body.error } : {}) } }
          : {}),
      };
    }
    const url = `${this.#pageOrigin}/pdpp/authorize?client_id=${encodeURIComponent(String(pushed.body.client_id))}&request_uri=${encodeURIComponent(requestUri)}`;
    const response = await fetch(url, { redirect: "manual" });
    return { kind: "visited", status: response.status, location: response.headers.get("location"), url };
  }

  /** The Personal Server this page's Account resolves for the owner (the origin the page reaches). */
  get personalServerOrigin(): string {
    return new URL(this.#config.personalServerOrigin).origin;
  }

  /** Make this page's server the owner's server at the Gateway fake, as opening a request does. */
  async select(): Promise<void> {
    await this.#config.select?.();
  }

  /**
   * Open one of Account's own screens (not an authorization request) as the owner, in the same headless browser and
   * with the same session, wallet signer and network limits as the review pages, and run `read` on it. With an artifact
   * directory the page's screenshot and visible text are written there under `artifact`, after `read` returns.
   */
  async readScreen<T>(path: string, read: (screen: ScreenPage) => Promise<T>, artifact?: string): Promise<T> {
    await this.select();
    this.#browser ??= this.#start();
    const { browser, account } = await this.#browser;
    const context = await browser.newContext({ viewport: { width: 1000, height: 1800 } });
    try {
      const accountOrigin = new URL(this.#config.accountOrigin).origin;
      const pageOrigin = new URL(this.#pageOrigin).origin;
      const psOrigin = new URL(this.#config.personalServerOrigin).origin;
      const passThrough = new Set((await this.#config.passThroughOrigins?.()) ?? []);
      await context.addCookies([{ name: "vana_account_session", value: this.#config.sessionCookie, url: this.#pageOrigin }]);
      await context.addInitScript("window.__name = window.__name || ((target) => target);");
      await context.addInitScript("Object.defineProperty(Navigator.prototype, 'languages', { configurable: true, get: () => [] });");
      await context.exposeFunction("__vanaSignOwner", (message: string) => account.signMessage({ message }));
      await context.addInitScript((address: string) => {
        const w = window as unknown as { __accountE2eOwnerSigner: unknown; __vanaSignOwner: (m: string) => Promise<string> };
        w.__accountE2eOwnerSigner = { address, signMessage: (message: string) => w.__vanaSignOwner(message) };
      }, account.address);
      await context.route("**/*", (route) => {
        const origin = new URL(route.request().url()).origin;
        return [pageOrigin, accountOrigin, psOrigin].includes(origin) || passThrough.has(origin) ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      await page.goto(`${this.#pageOrigin}${path}`, { timeout: 120_000, waitUntil: "domcontentloaded" });
      const screen = screenOf(page, `${this.#pageOrigin}${path}`);
      let result: T;
      try {
        result = await read(screen);
      } catch (error) {
        // What the page showed when the read stopped, kept beside the successful captures (best effort: the error is the finding).
        if (artifact && this.#config.artifactDir) {
          try {
            mkdirSync(this.#config.artifactDir, { recursive: true });
            const base = join(this.#config.artifactDir, `${artifact.replace(/[^A-Za-z0-9.]+/gu, "-")}-stopped`);
            writeFileSync(`${base}.txt`, await screen.bodyText());
            await page.screenshot({ fullPage: true, path: `${base}.png` });
          } catch {
            // The page may be gone; the finding stands without its picture.
          }
        }
        throw error;
      }
      if (artifact && this.#config.artifactDir) {
        mkdirSync(this.#config.artifactDir, { recursive: true });
        const base = join(this.#config.artifactDir, artifact.replace(/[^A-Za-z0-9.]+/gu, "-"));
        writeFileSync(`${base}.txt`, await screen.bodyText());
        await page.screenshot({ fullPage: true, path: `${base}.png` });
      }
      return result;
    } finally {
      await context.close().catch(() => undefined);
    }
  }

  /**
   * Open the owner's page for a request the client already pushed to Account (its `request_uri`), without pushing again.
   * `parameters` needs only the request's client_id and redirect_uri.
   */
  openPushed(
    requestUri: string,
    parameters: Json,
    choice?: AuthorizationOwnerChoice,
    returnToApp = false,
    lockedIsOutcome = false,
    routeWhenNotOffered = false
  ): Promise<PageOutcome> {
    const { client_id: clientId, redirect_uri: redirectUri } = parameters;
    if (typeof clientId !== "string" || typeof redirectUri !== "string") {
      return Promise.resolve({ kind: "unreachable", reason: "the pushed request names no client_id and redirect_uri" });
    }
    return this.#openAt(parameters, { client_id: clientId, redirect_uri: redirectUri }, requestUri, choice, returnToApp, lockedIsOutcome, routeWhenNotOffered);
  }

  async #openAt(
    parameters: Json,
    request: Json,
    requestUri: string,
    choice: AuthorizationOwnerChoice | undefined,
    returnToApp: boolean,
    lockedIsOutcome: boolean,
    routeWhenNotOffered: boolean
  ): Promise<PageOutcome> {
    const startedAt = Date.now();
    try {
      await this.#config.select?.();
      this.#browser ??= this.#start();
      const { browser, account } = await this.#browser;
      while (this.#open.length >= CONTEXTS_OPEN_AT_MOST) {
        // biome-ignore lint/performance/noAwaitInLoops: the oldest abandoned review is closed first
        await this.#open.shift()?.close();
      }
      const context = await browser.newContext({ viewport: { width: 1000, height: 1800 } });
      this.#open.push(context);
      const outcome = await this.#read(
        context,
        account,
        request,
        requestUri,
        choice,
        returnToApp,
        lockedIsOutcome,
        routeWhenNotOffered
      );
      if (outcome.kind === "review") {
        this.#reviews.set(parameters, outcome.review);
      }
      noteTiming("open", Date.now() - startedAt);
      return outcome;
    } catch (error) {
      if (error instanceof CaseStop) {
        throw error;
      }
      return { kind: "unreachable", reason: `the headless browser could not open the page: ${String(error).slice(0, 300)}` };
    }
  }

  async #read(
    context: Context,
    account: { address: string; signMessage: (m: { message: string }) => Promise<string> },
    request: Json,
    requestUri: string,
    choice: AuthorizationOwnerChoice | undefined,
    returnToApp: boolean,
    lockedIsOutcome: boolean,
    routeWhenNotOffered: boolean
  ): Promise<PageOutcome> {
    const redirectUri = request.redirect_uri as string;
    const accountOrigin = new URL(this.#config.accountOrigin).origin;
    const pageOrigin = new URL(this.#pageOrigin).origin;
    const psOrigin = new URL(this.#config.personalServerOrigin).origin;
    const passThrough = new Set((await this.#config.passThroughOrigins?.()) ?? []);
    let landed: ((location: string) => void) | undefined;
    const callback = new Promise<string>((resolve) => {
      landed = resolve;
    });
    // The owner-review page's own requests are exchanges with the product too: keep them on the case that opened it.
    const keepExchange = bindExchangeRecorder();
    /** The kept exchange for the page's final navigation to the client callback, set when the page lands there. */
    let landedExchange: KeptExchange | undefined;
    /** A digest the page did not show, sent in place of the page's own on the next approve request (see PageReview.decide). */
    let digestInFlight: string | undefined;
    await context.addCookies([{ name: "vana_account_session", value: this.#config.sessionCookie, url: this.#pageOrigin }]);
    // The page's functions are compiled by tsx, which wraps named functions in a `__name` helper the page lacks.
    await context.addInitScript("window.__name = window.__name || ((target) => target);");
    // The page asks the AS for the browser's own language list when the request names none (Account's currentUiLocales).
    // A headless Chromium reports en-US, which would stand in for an owner who set no language and hide the declaration
    // default. The kit's browser states no language: an empty list is omitted from ui_locales.
    await context.addInitScript("Object.defineProperty(Navigator.prototype, 'languages', { configurable: true, get: () => [] });");
    await context.exposeFunction("__vanaSignOwner", (message: string) => account.signMessage({ message }));
    // Account's completion answer names the app's final redirect, and the page navigates there as soon as it has it; the
    // browser may drop the answer's body before this side reads it. The page's own read of it is kept here, as received.
    await context.exposeFunction("__vanaKeepCompletion", (status: string, body: string, contentType: string) => {
      decidedReply = {
        source: "Account owner completion (POST /api/pdpp/par/complete)",
        status: Number(status),
        body,
        redirectMember: "redirect_to",
        ...(contentType === "" ? {} : { contentType }),
      };
    });
    await context.addInitScript(`(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const response = await original(...args);
        try {
          const target = typeof args[0] === "string" ? args[0] : args[0] instanceof Request ? args[0].url : String(args[0]);
          if (new URL(target, location.href).pathname === "/api/pdpp/par/complete") {
            response.clone().text().then((body) => window.__vanaKeepCompletion(String(response.status), body, response.headers.get("content-type") || ""), () => undefined);
          }
        } catch {}
        return response;
      };
    })();`);
    await context.addInitScript((address: string) => {
      const w = window as unknown as { __accountE2eOwnerSigner: unknown; __vanaSignOwner: (m: string) => Promise<string> };
      w.__accountE2eOwnerSigner = { address, signMessage: (message: string) => w.__vanaSignOwner(message) };
    }, account.address);
    // The page may reach Account, the Personal Server and the app's redirect target, which is answered here and never
    // leaves the machine. Anything else is refused: a run needs no outside network.
    /** The completion answers read in the route handler (the page's own read of them is lost when it navigates on). */
    const completionBodies = new WeakMap<PwRequest, string>();
    await context.route("**/*", async (route) => {
      const url = route.request().url();
      const origin = new URL(url).origin;
      if (origin === new URL(this.#pageOrigin).origin || origin === accountOrigin || origin === psOrigin || passThrough.has(origin)) {
        const sent = route.request();
        if (digestInFlight !== undefined && sent.method() === "POST" && APPROVE_PATH.test(new URL(url).pathname)) {
          // The owner's click is the page's own; only the digest it sends is another review's.
          const postData = approvalBodyWithDigest(sent.postData?.(), digestInFlight);
          digestInFlight = undefined;
          if (postData !== undefined) return route.continue({ postData });
        }
        if (sent.method() === "POST" && new URL(url).pathname === "/api/pdpp/par/complete") {
          // The browser follows this answer's redirect at once, and a body read after the navigation is lost. The answer is
          // read here, in full, and handed to the page unchanged, so the exchange kept for it carries the redirect it sent.
          const fetched = await route.fetch();
          const body = await fetched.text();
          completionBodies.set(sent, body);
          return route.fulfill({ body, response: fetched });
        }
        if (sent.method() === "GET" && REVIEW_PATH.test(new URL(url).pathname)) return handleReviewRoute(route as unknown as PageRoute, completionBodies);
        return route.continue();
      }
      if (bare(url) === bare(redirectUri)) {
        landed?.(url);
        // The request to the app's callback follows Account's completion answer, so it is kept after that answer: the answer
        // body is still being read when the browser follows it, and the suite reads "sent there by an earlier answer".
        await Promise.race([Promise.allSettled([...keeping]), new Promise((resolve) => setTimeout(resolve, 2000))]);
        // The page's final navigation to the client callback: the request as the browser sent it, with its full query,
        // and the answer the app's redirect target gives. The landed callback is in no other exchange, so this row is
        // where a verdict reads the values the callback carried. The recorder keeps it in the private evidence only.
        const answered = { body: "The app's redirect target", status: 200 };
        const sent = route.request();
        landedExchange = keepExchange({
          method: sent.method(),
          url,
          requestHeaderNames: Object.keys(sent.headers()),
          requestHeaders: sent.headers(),
          status: answered.status,
          headers: { "content-type": "text/plain" },
          body: answered.body,
        });
        return route.fulfill(answered);
      }
      return route.abort();
    });
    const page = await context.newPage();
    // The streams whose instances the owner's choice picks: the page offers a choice step for them when the source holds several.
    const instancePicked = new Set(
      Object.entries(choice?.streams ?? {}).flatMap(([name, wanted]) => (wanted?.instanceIds !== undefined ? [name] : []))
    );
    let envelope: Json | undefined;
    // Every review the page fetched for its session, in order: the one it fetches when the owner decides is the one it approves.
    const seenReviews: Json[] = [];
    let session: string | undefined;
    let authorizeRefusal: string | undefined;
    /** The answers the page was given instead of a review, kept whole (status and body) for the case that reads them. */
    let reviewRefusal: PageRefusal | undefined;
    let authorizeRefusalExchange: PageRefusal | undefined;
    let decisionAnswer: { body: string; request: AnsweredRequest; status: number } | undefined;
    /** The product's latest answer to a decision request the page sent, whatever its status, and the read of its body in flight. */
    let decidedReply: PageDecisionReply | undefined;
    let decidedRead: Promise<unknown> = Promise.resolve();
    /**
     * The product's last answer to a decision request, once it names the address the browser went to. The browser's
     * navigation can be seen before Account's last answer is read, so wait, briefly, for the answer that sent it there.
     */
    const replyThatSent = async (location: string): Promise<PageDecisionReply | undefined> => {
      const names = (reply: PageDecisionReply | undefined): boolean => {
        try {
          const named = (JSON.parse(reply?.body ?? "") as Record<string, unknown>)[reply?.redirectMember ?? "redirect_uri"];
          return typeof named === "string" && URL.parse(named)?.href === URL.parse(location)?.href;
        } catch {
          return false;
        }
      };
      for (let wait = 0; wait < 12; wait += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: the page's answer bodies are still being read
        await Promise.race([decidedRead.catch(() => undefined), page.waitForTimeout(250)]);
        if (names(decidedReply)) break;
        await page.waitForTimeout(250);
      }
      return decidedReply;
    };
    const approvalAnswers: unknown[] = [];
    let completedGrantId: string | undefined;
    /** What the Account route answered to the page's last approve or deny, whatever the status. */
    // Reviews the page has fetched and the ones whose body is read: an owner's choice makes the page fetch the review
    // the server resolves for it, and that review is the one the owner decides on.
    let reviewFetches = 0;
    let reviewsRead = 0;
    /** Status and error code of the page's last review fetch the server refused: a diagnostic read after the decision. */
    // Set when the owner clicks a decision. Approving a narrowing makes the page fetch the review the server resolves for
    // the owner's choices before it sends the decision; the server's refusal of that fetch is its answer to the approval.
    let decisionClicked = false;
    /** The owner's last approve or deny request the page sent: the request a page-shown refusal came on. */
    let decisionRequest: AnsweredRequest | undefined;
    /** Every request to the product the page made after the owner clicked, with its answer: kept beside the review. */
    const afterClick: { answer?: { body: string; status: number }; request: AnsweredRequest }[] = [];
    const sentAfterClick = new Map<unknown, AnsweredRequest>();
    // The browser's own list of what it asked for, whether or not the kit let the request out. The count of requests still
    // in flight says when the list covers the whole review.
    const requestedUrls: string[] = [];
    let inFlight = 0;
    page.on("request", (sent) => {
      requestedUrls.push(sent.url());
      inFlight += 1;
    });
    const settled = () => {
      inFlight = Math.max(0, inFlight - 1);
    };
    page.on("requestfinished", settled);
    page.on("requestfailed", settled);
    page.on("request", (sent) => {
      if (decisionClicked && (sent.method() !== "GET" || /^\/(?:api|pdpp)\//u.test(new URL(sent.url()).pathname))) {
        const body = redactedBody(sent.postData?.());
        const kept = { method: sent.method(), url: sent.url(), headerNames: Object.keys(sent.headers()), ...(body ? { body } : {}) };
        sentAfterClick.set(sent, kept);
        afterClick.push({ request: kept });
      }
      if (sent.method() === "POST" && /\/(?:api\/pdpp-(?:consent|recovery)|pdpp\/v1\/authorize)\/[^/]+\/(?:approve|deny)$/u.test(new URL(sent.url()).pathname)) {
        const body = redactedBody(sent.postData?.());
        decisionRequest = { method: sent.method(), url: sent.url(), headerNames: Object.keys(sent.headers()), ...(body ? { body } : {}) };
      }
    });
    let refusedAfterClick: { body: string; request: AnsweredRequest; status: number } | undefined;
    // The kept exchange for each page request, so the ones a verdict rests on can be named once the page has run.
    const keptFor = new KeptByRequest();
    /** The review fetch whose body is the review the case reads, and the requests that answered the owner's decision. */
    let readReview: unknown;
    let decisionPage: unknown;
    let refusedPage: unknown;
    // Bodies still being read; a decision that ends on the page's own refusal waits for them, so the refusal rests on them.
    const keeping: Promise<unknown>[] = [];
    // Every 4xx/5xx the page was answered with and every error it logged: what the owner's page ran into, kept for the reason
    // the page gives when it shows no review.
    const failedReplies: string[] = [];
    page.on("response", (response) => {
      const path = new URL(response.url()).pathname;
      // A review the page was answered with is kept too: a page that shows none may have been sent one it cannot read.
      if (response.status() < 400 && !REVIEW_PATH.test(path)) {
        return;
      }
      keeping.push(
        response.text().then(
          (text) => void failedReplies.push(`${response.request().method()} ${path} ${response.status()} ${text.replace(/\s+/gu, " ").slice(0, 320)}`),
          () => void failedReplies.push(`${response.request().method()} ${path} ${response.status()}`),
        ),
      );
    });
    page.on("response", (response) => {
      const url = new URL(response.url());
      const clicked = afterClick.find((entry) => entry.request === sentAfterClick.get(response.request()));
      if (clicked) {
        keeping.push(
          response.text().then(
            (body) => {
              clicked.answer = { body: body.slice(0, 2000), status: response.status() };
            },
            () => undefined
          )
        );
      }
      if (
        decisionClicked &&
        response.request().method() === "POST" &&
        response.status() === 200 &&
        ((url.origin === psOrigin && /^\/pdpp\/v1\/authorize\/[^/]+\/approve$/u.test(url.pathname)) ||
          ([accountOrigin, pageOrigin].includes(url.origin) && /^\/api\/pdpp-(?:consent|recovery)\/[^/]+\/approve$/u.test(url.pathname)))
      ) {
        keeping.push(response.json().then(
          (body) => approvalAnswers.push(body),
          () => undefined
        ));
      }
      // Only the routes the owner's decision goes through, not the page's scripts and styles.
      // The page itself is opened by the name Account's dev server uses for itself, which is not the name in the config.
      if (isProductRoute(response.url(), [psOrigin, accountOrigin, pageOrigin])) {
        keeping.push(keepProductExchange(response, completionBodies, keepExchange, keptFor));
      }
      if (response.request().method() === "POST" && /^\/api\/pdpp-(?:consent|recovery)\/[^/]+\/(?:approve|deny)$/u.test(url.pathname)) {
        const reading = response.text().then((body) => {
          decisionPage = response.request();
          decisionAnswer = { body, request: requestOf(response), status: response.status() };
          decidedReply = {
            source: decisionRouteLabel(response.request().method(), response.url()),
            status: response.status(),
            body,
            ...(response.headers()["content-type"] === undefined ? {} : { contentType: response.headers()["content-type"] as string }),
          };
        }, () => undefined);
        decidedRead = reading;
      }
      if (response.request().method() === "POST" && (url.origin === accountOrigin || url.origin === pageOrigin) && url.pathname === "/api/pdpp/par/complete") {
        // Account ends a pushed request after the owner's decisions: its answer names the app's final redirect (with the
        // state and the handoff the app checks), so it is the reply the app's callback rests on.
        decidedRead = response.text().then((body) => {
          decidedReply = {
            source: "Account owner completion (POST /api/pdpp/par/complete)",
            status: response.status(),
            body,
            redirectMember: "redirect_to",
            ...(response.headers()["content-type"] === undefined ? {} : { contentType: response.headers()["content-type"] as string }),
          };
        }, () => undefined);
      }
      if (
        response.request().method() === "POST" &&
        url.origin === psOrigin &&
        /^\/pdpp\/v1\/authorize\/[^/]+\/(?:approve|deny)$/u.test(url.pathname) &&
        response.status() < 400
      ) {
        // The page calls the Personal Server directly and it accepted the decision: that answer is the one the owner's step rests on.
        decidedRead = response.text().then((body) => {
          decidedReply = {
            source: decisionRouteLabel(response.request().method(), response.url()),
            status: response.status(),
            body,
            ...(response.headers()["content-type"] === undefined ? {} : { contentType: response.headers()["content-type"] as string }),
          };
        }, () => undefined);
      }
      if (
        response.request().method() === "POST" &&
        url.origin === psOrigin &&
        /^\/pdpp\/v1\/authorize\/[^/]+\/(?:approve|deny)$/u.test(url.pathname) &&
        response.status() >= 400
      ) {
        // The page calls the Personal Server directly: keep what it answered, so a refusal is the product's own.
        decisionPage = response.request();
        void response.text().then((body) => {
          decisionAnswer = { body, request: requestOf(response), status: response.status() };
        }, () => undefined);
      }
      if (response.request().method() === "GET" && REVIEW_PATH.test(url.pathname)) {
        session = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        reviewFetches += 1;
        if (response.status() >= 400 && !decisionClicked) {
          // The page was refused the review of its own request: the product's answer to the owner, kept whole.
          const status = response.status();
          void response.text().then((text) => {
            reviewRefusal ??= { body: text, member: "authorization.review", method: "GET", status, url: response.url() };
          }, () => undefined);
        }
        if (response.status() >= 400 && decisionClicked) {
          const status = response.status();
          refusedPage ??= response.request();
          void response.text().then((body) => {
            refusedAfterClick ??= { body, request: requestOf(response), status };
          }, () => undefined);
        }
        const keepReview = (body: unknown) => {
          readReview = response.request();
          envelope = (body ?? {}) as Json;
          seenReviews.push(envelope);
          reviewsRead += 1;
        };
        void followReview(response, completionBodies, keepReview);
      }
      // The page asks the Personal Server for the owner's token for the named source before it opens the session: a refusal there is
      // the server's refusal to open the session for that request (a source it does not serve), the same answer as a refused authorize.
      if (response.request().method() === "POST" && url.origin === psOrigin && (url.pathname === "/pdpp/v1/authorize" || url.pathname === "/pdpp/v1/owner/token")) {
        if (response.status() >= 400) {
          const status = response.status();
          void response.text().then((text) => {
            authorizeRefusalExchange ??= { body: text, member: "authorization.submit", method: "POST", status, url: response.url() };
            authorizeRefusal = `Personal Server answered ${status}: ${text.slice(0, 200)}`;
          }, () => undefined);
        }
      }
    });
    const url = `${this.#pageOrigin}/pdpp/authorize?client_id=${encodeURIComponent(String(request.client_id))}&request_uri=${encodeURIComponent(requestUri)}`;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: REVIEW_READY_MS });
    try {
      // The review, or the page saying it cannot show one (the server refusing the request): either ends the wait.
      let shown = false;
      let picksMade = false;
      for (let wait = 0; wait < REVIEW_READY_MS / 250 && !shown; wait += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: polling the page for its review or its refusal
        await page.waitForTimeout(250);
        // A data-access review, or a lifecycle recovery's (its screen with the Approve control it shows once the server's
        // review is in; before that it shows the wait).
        shown =
          (await page.locator('[data-testid="pdpp-consent-review"]').count()) > 0 ||
          ((await page.locator('[data-testid="pdpp-recovery"]').count()) > 0 &&
            (await page.locator('[data-testid="pdpp-approve"]').count()) > 0);
        if (!shown && !picksMade && instancePicked.size > 0 && (await page.locator('[data-testid="pdpp-instance-choice"]').count()) > 0) {
          // The server asked the owner to choose among the source's instances: the page's own choice step, before any review.
          picksMade = true;
          await this.#pickInstances(page, choice?.streams ?? {});
          continue;
        }
        if (!shown && wait >= 4 && (await page.evaluate(pageRefusedInPage, undefined))) {
          break;
        }
      }
      if (!shown) {
        throw new Error("the page shows no review");
      }
    } catch {
      const seen = await page.evaluate(() => document.body.innerText.replace(/\s+/gu, " ").trim().slice(0, 240), undefined);
      await Promise.race([Promise.allSettled([...keeping]), page.waitForTimeout(1500)]).catch(() => undefined);
      // A client's browser that the Personal Server's refusal stopped on this page has one way on: the page's own "Return to
      // the app", which ends the session with a deny and sends the browser to the app's callback. A caller that wants the
      // client's final answer follows it; the callback it lands on carries the error.
      let returned: string | undefined;
      if (returnToApp) {
        const back = page.locator('[data-testid="pdpp-consent-refusal-return"]');
        if ((await back.count()) > 0) {
          await back.click().catch(() => undefined);
          returned = await Promise.race([callback, page.waitForTimeout(5000).then(() => undefined)]);
          landedExchange?.decides();
        }
      }
      const returnedReply = returned === undefined ? undefined : await replyThatSent(returned);
      await context.close();
      this.#open.splice(this.#open.indexOf(context), 1);
      const refusal = reviewRefusal ?? authorizeRefusalExchange;
      // The calls the page made to the product, in order (repeats once): where it stopped, and what it never got an answer to.
      const calls = [...new Set(requestedUrls.map((called) => new URL(called)).filter((called) => /^\/(?:api|pdpp|owner)\//u.test(called.pathname)).map((called) => called.pathname))];
      const replies = `${failedReplies.length === 0 ? "" : `; replies the page was sent: ${failedReplies.slice(0, 6).join(" | ")}`}${calls.length === 0 ? "" : `; calls it made: ${calls.slice(0, 12).join(", ")}`}`;
      return {
        kind: "unreachable",
        reason: `the page showed no review (${authorizeRefusal ?? seen}${replies})`,
        ...(returned === undefined ? {} : { returned }),
        ...(returnedReply === undefined ? {} : { returnedReply }),
        ...(refusal === undefined ? {} : { refusal }),
      };
    }
    // The review the page fetched arrives with it; give the listener a beat to parse the body.
    for (let wait = 0; wait < 20 && envelope === undefined; wait += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: waiting for the page's own review fetch
      await page.waitForTimeout(100);
    }
    const customize = page.locator('[data-testid="pdpp-customize"]');
    const markReadReview = async () => {
      await Promise.race([Promise.allSettled([...keeping]), page.waitForTimeout(2000)]).catch(() => undefined);
      keptFor.decides(readReview);
    };
    if ((await customize.count()) > 0 && !(await customize.evaluate((element) => element.open))) {
      // The disclosure's own summary: the direct child. Sections inside it carry summaries of their own.
      await page.locator('[data-testid="pdpp-customize"] > summary').click();
    }
    if (this.#config.fault === "strip-held-data") {
      await page.evaluate(stripHeldDataInPage, undefined);
    }
    // The earlier step of the owner's choice: the stream wording on screen, and the review behind it, before any choice is made.
    const previewStreams = await page.evaluate(readStreamWording, undefined).catch(() => null);
    // The same step as the owner's page rendered it, captured whole before any choice is applied.
    const previewHtml = await page.evaluate(visibleHtmlInPage, undefined).catch(() => undefined);
    const previewReview = envelope;
    const fetchedBefore = reviewFetches;
    const locked: Omit<LockedField, "page">[] = [];
    const unchosen = choice ? await this.#applyChoice(page, choice, locked, instancePicked) : undefined;
    const unchosenLock = lockedIsOutcome || locked.length === 0 ? undefined : lockedMessage(locked[0] as Omit<LockedField, "page">);
    if (unchosen ?? unchosenLock) {
      await context.close();
      this.#open.splice(this.#open.indexOf(context), 1);
      const carriedByRoute =
        choice !== undefined &&
        choice.expiresAt === undefined &&
        choice.language === undefined &&
        choice.representativeSessions === undefined;
      if (routeWhenNotOffered && carriedByRoute) {
        return {
          kind: "unreachable",
          reason: `the page does not offer this choice: ${(unchosen ?? unchosenLock) as string}`,
          ...(session === undefined ? {} : { session, notOffered: (unchosen ?? unchosenLock) as string }),
        };
      }
      throw notOffered((unchosen ?? unchosenLock) as string);
    }
    if (choice?.streams !== undefined && Object.keys(choice.streams).length > 0) {
      // Wait for the review the page fetched for the owner's choice, up to a bound; none may come when the choice
      // changed nothing the page sends (the review read below is then the one the page already held).
      for (let wait = 0; wait < 40 && !(reviewFetches > fetchedBefore && reviewsRead === reviewFetches); wait += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: polling the page for the review its choice produced
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(250);
    }
    const observed = await page.evaluate(observeInPage, undefined);
    const render = await page.evaluate(renderInPage, undefined);
    const html = await page.evaluate(visibleHtmlInPage, undefined);
    const recoveryReading = await page.evaluate(recoveryReadingInPage, undefined).catch(() => undefined);
    // Let the page's own requests finish so the list covers the whole review; a request still open after the wait stays open.
    for (let wait = 0; wait < 12 && inFlight > 0; wait += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: waiting for the page's own requests to settle
      await page.waitForTimeout(250);
    }
    const remoteImages = await page.evaluate(remoteImagesInPage, undefined).catch(() => [] as readonly string[]);
    const assets: ReviewAssets = {
      requestedUrls: [...requestedUrls],
      visibleIconUrl: remoteImages[0] ?? null,
      complete: inFlight === 0,
    };
    const alert = await page.evaluate(
      () => document.querySelector('[role="alert"]')?.textContent?.replace(/\s+/gu, " ").trim() ?? null,
      undefined
    );
    const controls = await page.evaluate(
      () =>
        [...document.querySelectorAll('[data-testid^="pdpp-"] input, [data-testid^="pdpp-"] button, button[data-testid^="pdpp-"], input[data-testid^="pdpp-"]')].map(
          (element) => element.getAttribute("data-testid") ?? ""
        ),
      undefined
    );
    await markReadReview();
    const seq = (this.#seq += 1);
    const label = String(seq).padStart(4, "0");
    const lockedFields: LockedField[] = locked.map((row) => ({ ...row, page: this.#config.artifactDir ? `${label}.html` : null }));
    if (this.#config.artifactDir) {
      mkdirSync(this.#config.artifactDir, { recursive: true });
      writeFileSync(join(this.#config.artifactDir, `${label}.html`), html);
      await page.screenshot({ fullPage: true, path: join(this.#config.artifactDir, `${label}.png`) });
    }
    if (!(session && envelope)) {
      await context.close();
      this.#open.splice(this.#open.indexOf(context), 1);
      return { kind: "unreachable", reason: "the page rendered a review but its own review fetch was not seen" };
    }
    let approvalPage: ApprovalPageCapture | undefined;
    let approvalHtml: string | undefined;
    const captureApprovalPage = async () => {
      approvalHtml = await page.evaluate(visibleHtmlInPage, undefined).catch(() => undefined);
      const reviewDigest = reviewDigestOf(envelope?.review ?? envelope?.recovery);
      const scope = await page.evaluate(readOwnerScopeResult, undefined).catch((error: unknown) => ({ fault: `the page could not be read: ${String(error).slice(0, 200)}` }));
      approvalPage = {
        ...("streams" in scope ? { streams: scope.streams } : { scopeFault: scope.fault }),
        ...(reviewDigest !== undefined && { reviewDigest }),
      };
    };
    const decide = async (decision: "approve" | "decline", options?: { readonly digest?: string }): Promise<PageDecision> => {
      const staleOnPurpose = decision === "approve" && options?.digest !== undefined;
      const button = page.locator(`[data-testid="${decision === "approve" ? "pdpp-approve" : "pdpp-deny"}"]`);
      if (decision === "approve") {
        // A request under the legacy ai_training purpose code shows a consent box the owner must tick before Approve is
        // offered (the server refuses the grant without it). The owner who approves it gives that consent here, on the
        // page's own control; a page without the box is untouched.
        const consent = page.locator('[data-testid="pdpp-ai-training-consent"]');
        if ((await consent.count()) > 0 && !(await consent.isChecked())) {
          await consent.setChecked(true);
        }
      }
      if ((await button.count()) === 0 || (await button.isDisabled())) {
        const blocked = await page.evaluate(
          () => document.querySelector('[data-testid="pdpp-selection-invalid"]')?.textContent?.trim() ?? "",
          undefined
        );
        const absent = (await button.count()) === 0;
        const pageUrl = page.url();
        await Promise.allSettled(keeping.splice(0));
        await context.close().catch(() => undefined);
        const open = this.#open.indexOf(context);
        if (open >= 0) {
          this.#open.splice(open, 1);
        }
        if (decision === "approve" && !absent && blocked) {
          return { kind: "owner-page-refused-approval", reason: blocked, url: pageUrl };
        }
        return {
          kind: "blocked",
          reason: `the page's ${decision} button was ${absent ? "absent" : "disabled"}${blocked ? `: ${blocked}` : ""}`,
        };
      }
      // An error the page already showed does not end this decision; only one that appears after the click does.
      let errorBefore = await page.evaluate(pageErrorInPage, undefined).catch(() => null);
      let retried = false;
      if (decision === "approve") await captureApprovalPage();
      decisionClicked = true;
      if (staleOnPurpose) digestInFlight = options?.digest;
      await button.click();
      // The decision ends one of four ways: the page sends the owner on, the server answers it with an error, the page
      // shows a terminal error of its own, or nothing happens within DECISION_MS.
      let ended: PageDecision | undefined;
      const landedAt = callback.then((location): PageDecision => ({ kind: "redirect", location }));
      /** The decision as the page ended it, with the product's own answer to the request the page sent. */
      const withReply = async (decided: PageDecision): Promise<PageDecision> => {
        if (decided.kind !== "redirect") return decided;
        const reply = await replyThatSent(decided.location);
        return reply === undefined ? decided : { ...decided, reply };
      };
      for (let wait = 0; wait < DECISION_MS / 250 && ended === undefined; wait += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: polling the page for the end of the decision
        ended = await Promise.race([landedAt, page.waitForTimeout(250).then(() => undefined)]);
        if (ended === undefined && decisionAnswer !== undefined && decisionAnswer.status >= 400) {
          ended = { kind: "answered", status: decisionAnswer.status, body: decisionAnswer.body, request: decisionAnswer.request };
        }
        if (ended === undefined && refusedAfterClick !== undefined) {
          // The server refused the review the page fetched for the owner's approval (for example the owner's date
          // narrowing, which the page sends as a date-time bound): that refusal, unchanged, is the approval's answer.
          ended = { kind: "answered", status: refusedAfterClick.status, body: refusedAfterClick.body, request: refusedAfterClick.request };
        }
        if (ended === undefined) {
          const shownError = await page.evaluate(pageErrorInPage, undefined).catch(() => null);
          if (
            shownError &&
            shouldApproveAgain({ decision, errorCode: shownError.code, approveSent: decisionRequest !== undefined, retried, staleOnPurpose })
          ) {
            // Click Approve once more on the review the page re-rendered, as an owner would; the requests that follow are
            // recorded in afterClick like the first click's.
            retried = true;
            await page.waitForTimeout(500);
            const again = page.locator('[data-testid="pdpp-approve"]');
            if ((await again.count()) > 0 && !(await again.isDisabled())) {
              if (this.#config.artifactDir) {
                // The review the owner reads before approving again is the final review: kept beside the first page.
                writeFileSync(join(this.#config.artifactDir, `${label}.final-review.html`), await page.evaluate(visibleHtmlInPage, undefined));
                await page.screenshot({ fullPage: true, path: join(this.#config.artifactDir, `${label}.final-review.png`) });
              }
              await captureApprovalPage();
              await again.click();
              for (let gone = 0; gone < 12 && (await page.evaluate(pageErrorInPage, undefined).catch(() => null))?.code === "stale_review" && decisionRequest === undefined; gone += 1) {
                // biome-ignore lint/performance/noAwaitInLoops: waiting for the banner to clear or the approve to go out
                await page.waitForTimeout(250);
              }
              // The stale notice stays on the re-rendered review while the second approval goes out: it is the page's
              // earlier text, not a new error, so a notice with the same text does not end the decision.
              errorBefore = shownError;
              continue;
            }
          }
          if (shownError && shownError.text !== errorBefore?.text) {
            ended = await this.#endOnPageError(page, shownError, landedAt, () => decisionAnswer);
          }
        }
      }
      if (ended === undefined) {
        // Say what the page showed instead, so the product team sees why the owner was not sent on.
        const shown = await page
          .evaluate(() => (document.body.innerText as string).replace(/\s+/gu, " ").trim().slice(0, 240), undefined)
          .catch(() => "");
        ended = {
          kind: "refused",
          reason: `the page did not return the owner to the app${shown ? ` (it showed: ${shown})` : ""}`,
        };
      }
      ended = await withReply(ended);
      await Promise.race([Promise.allSettled(keeping), page.waitForTimeout(2000)]).catch(() => undefined);
      if (decision === "approve" && ended.kind === "redirect") {
        completedGrantId = completedApprovalGrant(approvalAnswers, ended.location);
      }
      // The answers the ended decision rests on: the page's own approve or deny request, and a refused review fetch.
      keptFor.decides(decisionPage);
      landedExchange?.decides();
      keptFor.decides(refusedPage);
      if (approvalPage !== undefined && decisionRequest?.body !== undefined) {
        try {
          const decisionDigest = reviewDigestOf(JSON.parse(decisionRequest.body));
          if (decisionDigest !== undefined) approvalPage = { ...approvalPage, decisionDigest };
        } catch {
          // A deciding request without readable JSON does not bind the page to a digest.
        }
      }
      if (this.#config.artifactDir) {
        // Beside the review's HTML: the approve or deny request the page sent (body redacted) and the answer it got.
        const answered = decisionAnswer as { body: string; status: number } | undefined;
        const record = {
          decision,
          ended: ended.kind,
          request: decisionRequest ?? null,
          approvalPage: approvalPage ?? null,
          afterClick,
          answer: answered ? { status: answered.status, body: answered.body.slice(0, 2000) } : null,
          refusedReviewFetch: refusedAfterClick ? { status: refusedAfterClick.status, body: refusedAfterClick.body.slice(0, 2000) } : null,
        };
        writeFileSync(join(this.#config.artifactDir, `${label}.decision-${decision}.json`), `${JSON.stringify(record, null, 2)}\n`);
      }
      if (staleOnPurpose && ended.kind === "answered" && ended.status === 409) {
        // The server refused a digest the page did not show (stale_review) and left the session pending. The page stays open for
        // the owner's own decision on the same session, as the JSON route allows: what the refusal answered is kept, and the
        // state of the click is cleared for the decision that follows.
        decisionClicked = false;
        decisionAnswer = undefined;
        decisionRequest = undefined;
        afterClick.length = 0;
        return ended;
      }
      await context.close().catch(() => undefined);
      const at = this.#open.indexOf(context);
      if (at >= 0) {
        this.#open.splice(at, 1);
      }
      return ended;
    };
    return {
      kind: "review",
      review: {
        decide,
        get approvalPage() { return approvalPage; },
        get completedGrantId() { return completedGrantId; },
        get approvedHtml() {
          const digest = approvalPage?.decisionDigest;
          return digest !== undefined && digest === approvalPage?.reviewDigest ? approvalHtml : undefined;
        },
        /** The review the page fetched and approved at the owner's click, matched by the digest in its deciding request. */
        get approvedEnvelope() {
          const digest = approvalPage?.decisionDigest;
          return digest === undefined ? undefined : seenReviews.find((seen) => reviewDigestOf(seen.review ?? seen.recovery) === digest);
        },
        envelope,
        html,
        ...(recoveryReading ? { recoveryReading } : {}),
        assets,
        observed,
        ...(previewStreams && previewReview ? { preview: { review: previewReview, streams: previewStreams, ...(previewHtml ? { html: previewHtml } : {}) } } : {}),
        render,
        record: { alert, controls, path: "page", seq, session },
        session,
        locked: lockedFields,
      },
    };
  }

  /** A terminal page error is evidence only when connected to a recorded HTTP reply or client return. */
  async #endOnPageError(
    page: Page,
    shown: { code: string; testid: string; text: string },
    landedAt: Promise<PageDecision>,
    answer: () => { body: string; request: AnsweredRequest; status: number } | undefined
  ): Promise<PageDecision> {
    const back = page.locator('[data-testid="pdpp-consent-refusal-return"]');
    if (shown.code === "access_denied" && (await back.count()) > 0) {
      await back.click().catch(() => undefined);
      const sent = await Promise.race([landedAt, page.waitForTimeout(5000).then(() => undefined)]);
      return sent ?? recordedOwnerDecision(answer());
    }
    if (shown.code === "stale_review") {
      for (let wait = 0; wait < 8 && answer() === undefined; wait += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: the page's answer body is still being read
        await page.waitForTimeout(250);
      }
    }
    return recordedOwnerDecision(answer());
  }

  /**
   * The page's instance choice step: tick each handle the owner picks for each stream, then continue. A handle the step
   * does not list is left unticked, and the page then does not continue (its Continue stays disabled until every stream has
   * a pick), so the review the case reads is the one the page shows for the picks it could make.
   */
  async #pickInstances(page: Page, streams: NonNullable<AuthorizationOwnerChoice["streams"]>): Promise<void> {
    for (const [stream, wanted] of Object.entries(streams)) {
      for (const handle of wanted?.instanceIds ?? []) {
        // biome-ignore lint/performance/noAwaitInLoops: one control at a time
        const box = page.locator(`[data-testid="pdpp-instance-${stream}-${handle}"]`);
        if ((await box.count()) > 0) {
          await box.setChecked(true);
        }
      }
    }
    const next = page.locator('[data-testid="pdpp-instance-continue"]');
    if ((await next.count()) > 0 && !(await next.isDisabled())) {
      await next.click();
    }
  }

  /**
   * Make the owner's choice on the page, with the controls it offers. Returns what the page does not offer, naming the
   * missing control, or undefined when every part of the choice was made.
   */
  async #applyChoice(
    page: Page,
    choice: AuthorizationOwnerChoice,
    locked: Omit<LockedField, "page">[],
    instancePicked: ReadonlySet<string> = new Set()
  ): Promise<string | undefined> {
    if (choice.expiresAt !== undefined) {
      // Core 1280: "The AS MAY choose grant expiry under its existing policy." Vana's AS chooses it by operator policy per
      // client (a registered client's grantLifetimeSeconds) and no owner or client request carries one; a PDPP wire field
      // for it cannot be added. The page shows when access ends and, by design, has no control that sets it.
      return "An owner review control that sets the grant expiry (not offered: Core 1280 leaves grant expiry to the AS's own policy, and Vana's Personal Server sets it by operator policy per client, never from the owner's review)";
    }
    if (choice.language !== undefined) {
      // Core 1079 puts an owner's language preference first only "when one exists". Vana's AS keeps none, so the
      // language priority list is the request's ui_locales alone, and the page has no picker.
      return "An owner language preference at the AS (none exists: the language priority list is the request's ui_locales alone, Core 1079)";
    }
    if (choice.representativeSessions !== undefined) {
      return "Authorized and unauthorized representative sessions";
    }
    for (const [stream, wanted] of Object.entries(choice.streams ?? {})) {
      // biome-ignore lint/performance/noAwaitInLoops: each stream's controls are read in turn
      const missing = await this.#chooseStream(page, stream, wanted, locked, instancePicked.has(stream));
      if (missing) {
        return missing;
      }
    }
    return;
  }

  async #chooseStream(
    page: Page,
    stream: string,
    wanted: NonNullable<AuthorizationOwnerChoice["streams"]>[string],
    locked: Omit<LockedField, "page">[],
    instancesPicked = false
  ): Promise<string | undefined> {
    const keep = page.locator(`[data-testid="pdpp-stream-keep-${stream}"]`);
    if (wanted === null) {
      if ((await keep.count()) === 0) {
        return `An owner narrowing control that declines the stream ${stream} (the page offers a "Share this" choice only for an optional stream)`;
      }
      await keep.setChecked(false);
      return;
    }
    if (wanted === undefined) {
      return;
    }
    if (wanted.fields !== undefined) {
      const container = page.locator(`[data-testid="pdpp-fields-${stream}"]`);
      if ((await container.count()) === 0) {
        return `An owner narrowing control for the fields of ${stream} (the page offers none)`;
      }
      const offered = await page.evaluate(
        (name: string) =>
          [...document.querySelectorAll(`[data-testid^="pdpp-field-${name}-"]`)]
            .filter((element: Element) => element.tagName === "INPUT")
            .map((element) => ({
              field: (element.getAttribute("data-testid") ?? "").slice(`pdpp-field-${name}-`.length),
              disabled: element.disabled,
              checked: element.checked,
            })),
        stream
      );
      const plan = planFieldChoice(stream, offered, wanted.fields);
      locked.push(...plan.locked);
      if (plan.unoffered) {
        return plan.unoffered;
      }
      for (const row of plan.set) {
        // biome-ignore lint/performance/noAwaitInLoops: one control at a time
        await page.locator(`[data-testid="pdpp-field-${stream}-${row.field}"]`).setChecked(row.checked);
      }
      const unknown = wanted.fields.filter((field) => !offered.some((row) => row.field === field));
      if (unknown.length > 0) {
        return `An owner narrowing control that offers the field ${unknown[0]} of ${stream}`;
      }
    }
    if (wanted.timeRange !== undefined) {
      for (const [bound, value] of [
        ["since", wanted.timeRange.since],
        ["until", wanted.timeRange.until],
      ] as const) {
        if (value === undefined) {
          continue;
        }
        const input = page.locator(`[data-testid="pdpp-time-${bound}-${stream}"]`);
        if ((await input.count()) === 0) {
          return `An owner time-range control for ${stream} (the page offers none)`;
        }
        // biome-ignore lint/performance/noAwaitInLoops: one control at a time
        const type = await input.evaluate((element) => element.type);
        const formatted = inputValue(value, type);
        if (formatted === null) {
          return `An owner time-range value the page's ${type} control takes (${value})`;
        }
        // The page's own bounds: a value outside them is one the page does not offer, so the page would not submit it.
        const bounds = await input.evaluate((element) => ({ min: element.min, max: element.max }));
        const at = boundInstant(formatted);
        if ((bounds.min && at < boundInstant(bounds.min)) || (bounds.max && at > boundInstant(bounds.max))) {
          return `An owner time-range value the page does not offer for ${stream} (${bound} ${formatted}; the page allows ${bounds.min || "any"} to ${bounds.max || "any"})`;
        }
        await input.fill(nativeInputValue(formatted, type));
      }
    }
    if ((wanted.instanceIds !== undefined && !instancesPicked) || wanted.resources !== undefined) {
      // The page shows the account and resource handles as text; its only pick among them is the choice step it offers
      // before the review when the source holds several instances and the request named none. It has no control for a resource.
      return `An owner control that picks instances or resources of ${stream} (the page lists them and offers no choice)`;
    }
    return;
  }

  /** Record which path one owner review used and how the page compared with the server's review. */
  /** The review the page showed when it was opened with these parameters, or undefined. */
  reviewFor(parameters: Json): PageReview | undefined {
    return this.#reviews.get(parameters);
  }

  note(entry: Json): void {
    this.#ledger.push({ n: this.#ledger.length + 1, ...entry });
  }

  /** How many reviews used each path. */
  counts(): { readonly fallback: number; readonly page: number } {
    const used = (path: string) => this.#ledger.filter((entry) => entry.path === path).length;
    return { page: used("page"), fallback: used("json-fallback") };
  }

  /** Close every open page and the browser; write the run's record of which path each review used. */
  async close(): Promise<void> {
    if (this.#config.artifactDir) {
      mkdirSync(this.#config.artifactDir, { recursive: true });
      writeFileSync(join(this.#config.artifactDir, "index.json"), `${JSON.stringify(this.#ledger, null, 2)}\n`);
    }
    for (const context of this.#open.splice(0)) {
      // biome-ignore lint/performance/noAwaitInLoops: closed in turn so none outlives the run
      await context.close().catch(() => undefined);
    }
    if (this.#browser) {
      const { browser } = await this.#browser.catch(() => ({ browser: undefined }));
      await browser?.close().catch(() => undefined);
    }
  }
}

/** What the envelope fixture needs from the run: the client, the source and the streams it asks for. */
export interface EnvelopeConsentConfig {
  readonly baseUrl: string;
  readonly clientId: string;
  /** A stream the review always grants; the owner's choice about the envelope never touches it. */
  readonly controlStream: string;
  readonly http: typeof fetch;
  readonly page: OwnerPage;
  readonly purposeCode: string;
  readonly redirectUri: string;
  /** The stream asked for with only its required field, so every other field is withheld. */
  readonly restrictedField: string;
  readonly restrictedStream: string;
  readonly sourceId: string;
}

/**
 * The envelope consent fixture, driven on Account's page. The review is opened with the control stream and the
 * field-restricted stream; what the page says about the envelope is read from the page before approval; the owner's
 * decision is the page's own: for an optional stream the owner's "Share this" choice, for a required stream approval
 * or denial of the whole request. The client's outcome is read from the token it receives. Wiring (vana-personal-server.ts):
 * `envelopeConsentFixture: vanaEnvelopeConsentFixture({ ...EnvelopeConsentConfig })`.
 */
export function vanaEnvelopeConsentFixture(config: EnvelopeConsentConfig): () => Promise<EnvelopeConsentFixture | null> {
  const open = async (necessity: "optional" | "required", choice?: AuthorizationOwnerChoice) => {
    const verifier = randomBytes(32).toString("base64url");
    const outcome = await config.page.open(
      {
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: "code",
        state: "synthetic-envelope-state",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        authorization_details: [
          {
            type: "https://pdpp.dev/data-access",
            source: { id: config.sourceId },
            purpose_code: config.purposeCode,
            access_mode: "continuous",
            streams: [
              { name: config.controlStream, fields: ["id"], necessity: "required" },
              { name: config.restrictedStream, fields: [config.restrictedField], necessity },
            ],
          },
        ],
      },
      choice
    );
    return outcome.kind === "review" ? { review: outcome.review, verifier } : null;
  };
  const redeem = async (location: string, verifier: string) => {
    const code = new URL(location).searchParams.get("code");
    if (!code) {
      return { outcome: "denied", issuedToken: false } as const;
    }
    const response = await config.http(`${config.baseUrl}/pdpp/v1/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        code_verifier: verifier,
      }).toString(),
    });
    const body = (await response.json().catch(() => undefined)) as Json | undefined;
    const details = body?.authorization_details;
    const entry = (Array.isArray(details) ? details[0] : undefined) as
      | { grant?: { streams?: unknown }; streams?: unknown }
      | undefined;
    const streams = entry?.grant?.streams ?? entry?.streams;
    if (response.status !== 200 || !Array.isArray(streams)) {
      return { outcome: "denied", issuedToken: typeof body?.access_token === "string" } as const;
    }
    return {
      outcome: "issued",
      grantedStreams: (streams as { name?: unknown }[]).flatMap((stream) =>
        typeof stream?.name === "string" ? [stream.name] : []
      ),
    } as const;
  };
  return async () => ({
    controlStream: config.controlStream,
    restrictedStream: config.restrictedStream,
    openReview: async (necessity) => {
      const opened = await open(necessity);
      if (!opened) {
        return null;
      }
      const envelope = opened.review.observed.envelope ?? { byStream: {}, statement: null };
      const listed = envelope.byStream[config.restrictedStream] ?? "";
      return {
        // Read from the page the owner saw: the statement and the identifiers listed for the restricted stream.
        disclosure: {
          identifiesRecord: /record key/iu.test(listed) && /stream name/iu.test(listed),
          explainsIdentifierRemainsWhenFieldWithheld: envelopeKeyStillArrives(envelope.statement),
        },
        decide: async (envelopeAccepted) => {
          let review = opened;
          if (!envelopeAccepted && necessity === "optional") {
            // The owner's choice about an optional stream is its "Share this" control, set before approving.
            const declined = await open(necessity, { streams: { [config.restrictedStream]: null } });
            if (!declined) {
              return { outcome: "denied", issuedToken: false };
            }
            review = declined;
          }
          const decision = await review.review.decide(envelopeAccepted || necessity === "optional" ? "approve" : "decline");
          return decision.kind === "redirect"
            ? await redeem(decision.location, review.verifier)
            : { outcome: "denied", issuedToken: false };
        },
      };
    },
  });
}

function requestOf(response: {
  request(): { method(): string; headers(): Record<string, string>; postData?(): string | null };
  url(): string;
}): AnsweredRequest {
  const sent = response.request();
  const body = redactedBody(sent.postData?.());
  return { method: sent.method(), url: response.url(), headerNames: Object.keys(sent.headers()), ...(body ? { body } : {}) };
}
