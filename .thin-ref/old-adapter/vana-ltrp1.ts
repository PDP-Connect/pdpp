// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// "Account entry": the client's authorization request and the owner's review take the route a real app and its owner
// take through Vana Account, instead of the Personal Server's own authorization routes.
//
//   client   POST Account /api/pdpp/par            the pushed request (RFC 9126); the answer is request_uri
//   owner    GET  Account /pdpp/authorize          Account's page claims the pushed request for the owner
//            POST Personal Server /pdpp/v1/authorize   the owner's page opens the server session for the same request
//            GET/POST Account /api/pdpp-consent/:session/review|approve|deny   the owner's review and decision
//   client   POST Account /api/pdpp/par/complete   Account ends the request: the redirect with code or error, state,
//                                                   iss, resource and a signed handoff; this redirect is the client's answer
//
// Every call goes through the run's fetch, so the recorder keeps each request and response with the case that runs.
// An Account refusal is returned as its status and body; nothing here maps it to another answer.
//
// Mode: env PDPP_VANA_ENTRY=account, else the "entry" member of conformance/vana-entry.json (the remote check runner
// passes no environment, so the run reads its mode from this file). The default is the Personal Server's own routes.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { SELECTION_FIXTURE, stop } from "@pdpp/conformance-suite";
import { requireOwnerPage } from "./vana-account-owner-review.ts";
import type { PageReview } from "./vana-ps-page.ts";
import type { Flow, Opened, VanaPrivacyConfig } from "./vana-ps-privacy.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

export type EntryMode = "personal-server" | "account";
export interface AccountEntry {
  readonly origin: string;
  readonly sessionCookie: string;
}

const ENTRY_FILE = new URL("../vana-entry.json", import.meta.url);
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const text = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);
const readJson = async (response: Response): Promise<unknown> => await response.clone().json().catch(() => undefined);

function entryFileMode(file: URL): unknown {
  try {
    return object(JSON.parse(readFileSync(file, "utf8"))).entry;
  } catch {
    return undefined;
  }
}

/** The entry mode of this run: the environment first, then the kit's config file, else the Personal Server's routes. */
export function entryMode(env: NodeJS.ProcessEnv = process.env, file: URL = ENTRY_FILE): EntryMode {
  const chosen = env.PDPP_VANA_ENTRY ?? entryFileMode(file);
  return chosen === "account" ? "account" : "personal-server";
}

/**
 * Account's origin and the owner's session, when the run uses Account entry; undefined in the default mode. A run that
 * asks for Account entry without an Account to use stops here rather than measure the other route under this name.
 */
export function accountEntry(env: NodeJS.ProcessEnv = process.env, file: URL = ENTRY_FILE): AccountEntry | undefined {
  if (entryMode(env, file) !== "account") {
    return;
  }
  const origin = env.PDPP_VANA_ACCOUNT_URL;
  const sessionCookie = env.PDPP_VANA_ACCOUNT_SESSION;
  if (!(origin && sessionCookie)) {
    throw new Error("Account entry needs PDPP_VANA_ACCOUNT_URL and PDPP_VANA_ACCOUNT_SESSION; this run has no Account.");
  }
  return { origin, sessionCookie };
}

/** The pushed request for one stream of the fixture source, as the privacy fixture's client sends it. */
export function pushedRequestBody(
  config: VanaPrivacyConfig,
  input: {
    readonly challenge: string;
    readonly state: string;
    readonly stream: string;
    readonly redirectUri: string;
    /** The stream's whole entry, when the request names more than its fields. */
    readonly entry?: Json;
  }
): Json {
  return {
    client_id: config.clientId,
    redirect_uri: input.redirectUri,
    state: input.state,
    requests: [
      {
        source_id: SELECTION_FIXTURE.source,
        code_challenge: input.challenge,
        code_challenge_method: "S256",
        authorization_details: [
          {
            type: DATA_ACCESS_TYPE,
            source: { id: SELECTION_FIXTURE.source },
            purpose_code: config.purposeCode,
            access_mode: "continuous",
            streams: [input.entry ?? { name: input.stream, fields: [SELECTION_FIXTURE.floor] }],
          },
        ],
      },
    ],
  };
}

/** What Account's refusal of a pushed request says to the client: its status and OAuth error, as Account answered. */
export function parRefusal(status: number, body: unknown): { status: number; errorCode?: string } | undefined {
  if (status < 400 || status >= 500) {
    return;
  }
  const code = object(body).error;
  return { status, ...(typeof code === "string" ? { errorCode: code } : {}) };
}

export interface AccountFlowOptions {
  /** The client state of every paired run, so the callback state is the one the client sent. */
  readonly state: string;
}

/** What Account's page showed instead of a review: the server's refusal as the page was given it, and where the page sent the app. */
interface RefusedSession {
  readonly callback?: string | undefined;
  readonly refusal: { readonly status: number; readonly body: Json };
}

/**
 * One authorization of the synthetic client and its owner, through Account. The client's request is the push; the owner's
 * step is Account's own page (`page`), which opens the server's session, shows the review and sends the app on. Nothing here
 * plays the owner's calls: the review, the decision and the callback are what the page was given and did. The session members
 * match `Flow`.
 */
export class AccountFlow {
  readonly #reviews = new Map<string, PageReview>();
  readonly #refused = new Map<string, RefusedSession>();
  constructor(
    private readonly ps: Flow,
    private readonly config: VanaPrivacyConfig,
    private readonly http: Fetch,
    private readonly account: AccountEntry,
    private readonly options: AccountFlowOptions
  ) {}

  /** The client's pushed request alone, answered as Account answers it (Account limits pushes; a limit is waited out). */
  async push(
    stream: string,
    redirectUri: string = this.config.redirectUri,
    extra: Json = {},
    entry?: Json
  ): Promise<{ response: Response; body: Json }> {
    const body = {
      ...extra,
      ...pushedRequestBody(this.config, {
        challenge: createChallenge(this.ps.verifier),
        state: this.options.state,
        stream,
        redirectUri,
        ...(entry ? { entry } : {}),
      }),
    };
    let response: Response | undefined;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: Account limits pushes per minute; a limited push is waited out
      response = await this.http(`${this.account.origin}/api/pdpp/par`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.status !== 429) {
        break;
      }
      const wait = Number(response.headers.get("retry-after") ?? "5");
      await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(wait, 1), 65) * 1000));
    }
    if (!response) {
      throw new Error("Account entry: no pushed-request attempt was made.");
    }
    return { response, body: object(await readJson(response)) };
  }

  /**
   * Account's page is reached at the origin the owner's browser uses (`localhost`, as the owner page does).
   */
  private get pageOrigin(): string {
    const origin = new URL(this.account.origin);
    origin.hostname = "localhost";
    return origin.origin;
  }

  /**
   * The front-channel page a pushed request names, requested with no owner session and no cookie. `extra` is added to the
   * query. The answer is returned as Account gave it, a redirect left unfollowed.
   */
  async authorizePage(requestUri: string, extra: Record<string, string> = {}): Promise<Response> {
    const query = new URLSearchParams({ client_id: this.config.clientId, request_uri: requestUri, ...extra });
    return await this.http(`${this.pageOrigin}/pdpp/authorize?${query.toString()}`, { redirect: "manual" });
  }

  /**
   * The client's request: pushed to Account. When Account takes it, the owner's page opens the server's session for it and
   * shows the owner its review. `response` is Account's answer to the push. A server refusal the page was shown is
   * `ownerSide`: with it the page's own "Return to the app" ends the request, and its callback is what `deny` returns.
   * A page that shows neither a review nor a refusal stops the case as "not run".
   */
  async open(stream: string, redirectUri: string = this.config.redirectUri, extra: Json = {}, entry?: Json): Promise<Opened> {
    // The client's request is the push: its answer is the recorded exchange the client saw.
    const pushed = {
      ...(await this.push(stream, redirectUri, extra, entry)),
      recorded: { method: "POST", url: `${this.account.origin}/api/pdpp/par` },
    };
    const requestUri = text(pushed.body.request_uri);
    if (pushed.response.status !== 201 || !requestUri) {
      return pushed;
    }
    const page = requireOwnerPage(this.config.baseUrl, "the owner's page for the client's pushed request");
    const outcome = await page.openPushed(
      requestUri,
      { client_id: this.config.clientId, redirect_uri: redirectUri },
      undefined,
      true
    );
    if (outcome.kind === "review") {
      this.#reviews.set(outcome.review.session, outcome.review);
      return { ...pushed, sessionId: outcome.review.session };
    }
    const { refusal } = outcome;
    if (!refusal) {
      throw stop.control("account-entry.owner-review", `the owner's page for the client's pushed request: ${outcome.reason}`);
    }
    const refusedBody = object(parseJson(refusal.body));
    const key = sessionOfUrl(refusal.url) ?? requestUri;
    this.#refused.set(key, { callback: outcome.returned, refusal: { status: refusal.status, body: refusedBody } });
    // The page opened the server's session and the server refused the review (the private ineligibility): a session exists.
    // When the server refused to open one at all, the client has none and the refusal is the server's answer to the owner's page.
    return refusal.member === "authorization.submit"
      ? { ...pushed, ownerSide: { status: refusal.status, body: refusedBody } }
      : { ...pushed, sessionId: key };
  }

  /** The review the owner's page was given for the session, or the server's refusal of it. A refusal is the answer. */
  async review(sessionId: string): Promise<{ status: number; body: Json }> {
    const shown = this.#reviews.get(sessionId);
    if (shown) {
      return { status: 200, body: shown.envelope };
    }
    const refused = this.#refused.get(sessionId);
    return refused ? { status: refused.refusal.status, body: refused.refusal.body } : { status: 0, body: {} };
  }

  /**
   * The owner's denial: the page's own Deny, or, where the server refused the review, its "Return to the app". The
   * callback the page sent the app to is the client's answer.
   */
  async deny(sessionId: string): Promise<string | undefined> {
    const shown = this.#reviews.get(sessionId);
    if (!shown) {
      return this.#refused.get(sessionId)?.callback;
    }
    const decided = await shown.decide("decline");
    return decided.kind === "redirect" ? decided.location : undefined;
  }

  /** The owner's approval on the page. `digest` is not sent: the page approves the review it holds. The callback carries the code. */
  async approve(sessionId: string, _digest: string): Promise<string | undefined> {
    const shown = this.#reviews.get(sessionId);
    const decided = await shown?.decide("approve");
    return decided?.kind === "redirect" ? decided.location : undefined;
  }

  /** The client's redemption of a code at the Personal Server named in the redirect. */
  redeem(code: string, withVerifier: boolean) {
    return this.ps.redeem(code, withVerifier);
  }
}

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

/** The session a consent route's URL names (`/api/pdpp-consent/<session>/review`, `/pdpp/v1/authorize/<session>/review`). */
const sessionOfUrl = (url: string): string | undefined =>
  /\/(?:api\/pdpp-consent|pdpp\/v1\/authorize)\/([^/]+)\//u.exec(new URL(url).pathname)?.[1];

function createChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}
