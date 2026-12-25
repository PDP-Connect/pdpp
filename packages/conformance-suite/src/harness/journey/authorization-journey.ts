// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite acts as an ordinary client app and gets an owner's approval itself (adapter contract: slots `clients` and
// `owner-review`, form `page`). It starts an authorization request, plays the owner on the product's own sign-in and
// approval pages in a browser, receives the redirect on its own loopback listener, and redeems the code at the token
// endpoint. The product supplies only the client's registration, the pages' controls and the credentials by reference.
// There is no approval shortcut inside the product, and a product whose pages cannot be driven gets "not run", never
// a verdict.

import { publishedCode, SuiteStepError } from "../published-failure.ts";
import { recordProductExchange } from "../case-exchanges.ts";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type BrowserPage, HeadlessBrowser } from "../browser/cdp-browser.ts";
import { carriedAddresses } from "../browser/request-log.ts";
import { type CapturedRegion, REGION_READER, type OwnerDecision, type OwnerOutcome, type FinalDecisionPage, type PageDecision, type PageLists, type RanTask, playOwner } from "../browser/owner-pages.ts";
import { stageOwnerFinalReview } from "../browser/owner-pages.ts";
import { signOwnerIn } from "../browser/owner-sign-in.ts";
import { installOwnerSigner } from "../browser/owner-signer.ts";
// flip:pages — the owner's page session, presented before the owner is taken to a request.
import { ownerPageInputs, presentOwnerSession } from "../browser/flip-pages-owner-browser.ts";
import { stop } from "../case-stop.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import { rfc8414Document, rfc8414MetadataUrl } from "../evidence-routes.ts";
import { type PdppResponse, request } from "../http.ts";
import { baseValues, declaredOrigins, type KitRun, routeContext, secretOf, validateKit } from "../kit/kit-config.ts";
import { callRoute, declaredAddress, declaredEndpoint, kitFault } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";
import { ownerPageNotice, OwnerPageRefusal, readOwnerPageNotice, type OwnerPageNotice } from "../owner-page-notice.ts";
import { approveByApi, productSourceId } from "./api-approval.ts";
import { reviewRefusalAfterPage, sessionOfRequestUrl } from "./review-refusal.ts";
import { pushedStartUrl } from "./pushed-request.ts";
// flip:hosted
import { type HostedClients, registerMetadataClients } from "../families/flip-hosted-clients.ts";

const PURPOSE_EXPORT = "https://pdpp.dev/purpose/export";
const FORM = "application/x-www-form-urlencoded";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** What the owner chose on the review, as the page tasks read it: the values and lists the task's commands name. */
export interface OwnerPageChoice {
  readonly lists: PageLists;
  readonly values: Readonly<Record<string, string>>;
}

/**
 * The accounts the owner picks when a request names none of a stream's connected accounts (a request by selection preset):
 * the product then asks which to share before it shows the review. `decision.pickInstances` lists one item per pick;
 * `decision.afterPicks` has one item when there is any pick, so the kit's task presses Continue once.
 */
export interface InstancePick {
  readonly stream: string;
  readonly instance: string;
  /** The kit's own name for the connection (`connectionAliases`), where the product serves its rows under another handle. */
  readonly named?: string;
}

/** The name the suite gives the client app it registers for itself. */
const SUITE_CLIENT_NAME = "Conformance suite client";

export function instancePickLists(picks: readonly InstancePick[] | undefined): PageLists {
  if (!picks || picks.length === 0) return {};
  return {
    "decision.pickInstances": picks.map(({ stream, instance, named }) => ({ stream, instance: named ?? instance })),
    "decision.afterPicks": [{ picked: String(picks.length) }],
  };
}

export interface OwnerCallbackExpectation {
  readonly state: string;
  readonly redirectUri: string;
}

export function matchingOwnerCallback(arrivals: readonly URL[], since: number, expected: OwnerCallbackExpectation): URL | undefined {
  const registered = URL.parse(expected.redirectUri);
  if (!registered) return undefined;
  const matches = arrivals.slice(since).filter((url) =>
    url.origin === registered.origin && url.pathname === registered.pathname &&
    url.searchParams.getAll("state").length === 1 && url.searchParams.get("state") === expected.state &&
    [...new Set(registered.searchParams.keys())].every((key) => {
      const offered = registered.searchParams.getAll(key);
      const actual = url.searchParams.getAll(key);
      return actual.length === offered.length && offered.every((value, index) => actual[index] === value);
    })
  );
  // A browser may deliver one redirect twice (a reload, a preconnect). Identical receipts are one answer; two different
  // answers to one request are ambiguous.
  return new Set(matches.map(({ href }) => href)).size === 1 ? matches[0] : undefined;
}

/** Which part of a returned callback did not match its request. No state, code or address is quoted. */
export function arrivalSummary(arrivals: readonly URL[], expected: OwnerCallbackExpectation): string {
  if (arrivals.length === 0) return "The app's callback received nothing for this request.";
  const said = arrivals.map((url) => {
    const states = url.searchParams.getAll("state");
    const state = states.length === 0 ? "no state" : states.length > 1 ? "more than one state" : states[0] === expected.state ? "this request's state" : "another state";
    const error = url.searchParams.get("error");
    const answer = url.searchParams.has("code") ? "a code" : error === null ? "neither a code nor an error" : `error ${publishedCode(error)}`;
    const address = matchingOwnerCallback([url], 0, { ...expected, state: states[0] ?? "" }) !== undefined || states.length !== 1
      ? "" : ", at an address other than the registered callback";
    return `${state} and ${answer}${address}`;
  });
  return `The app's callback received ${arrivals.length} return${arrivals.length === 1 ? "" : "s"}, none accepted as this request's one answer: ${said.join("; ")}.`;
}

/** The displayed review and its independently captured callback, when a request supplied its exact tuple. */
export interface OpenedReview {
  readonly outcome: OwnerOutcome;
  readonly arrivedBefore: number;
  readonly callback?: OwnerCallbackExpectation;
  readonly arrival?: URLSearchParams;
  readonly arrivalUrl?: string;
}

/** The page tasks that carry the owner's decision on the review: the plain ones and the ones that take a choice first. */

/** What one authorization request asks of the owner's pages besides its streams. */
export interface AuthorizeOptions {
  /** The client asking: the kit's second client for a grant in another pairwise sector. Absent: the suite's client. */
  readonly client?: { readonly id: string; readonly redirectUri: string };
  /** The owner's choice on the review (a deny, or an approval narrowed by `choice`). Approve by default. */
  readonly choice?: OwnerPageChoice;
  readonly decision?: OwnerDecision | "narrow";
  readonly instancePicks?: readonly InstancePick[];
  readonly preset?: string;
  readonly sourceId: string;
}

/** The product's answer when the owner's decision ended in an error redirect, and the page tasks that ran to get there. */
export interface RefusedAuthorization {
  readonly description?: string;
  readonly error: string;
  readonly kind: "refused";
  /** Absent when the request went through the product's decision route and no page was played. */
  readonly ran?: readonly RanTask[];
}

/** The page's visible text, then the labels, titles and field values its elements carry. */
const PAGE_WORDS = `(() => {
  if (!document.body) return "";
  const said = [...document.body.querySelectorAll("[aria-label], [title], [alt], input:not([type=hidden]), textarea")]
    .flatMap((el) => [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("alt"), el.value])
    .filter((word) => typeof word === "string" && word !== "");
  return [document.body.innerText, ...said].join("\\n");
})()`;

/** Whether the text holds the value as a word of its own: an id inside a longer id or number is not that id. */
export function showsWord(text: string, value: string): boolean {
  return new RegExp(`(?<![\\w-])${value.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&")}(?![\\w-])`, "u").test(text);
}

/**
 * A named kit callback was registered before the run. Never replace that
 * exact loopback address with a dynamically assigned listener.
 */
export async function listenOnCallbackPort(listener: Server, callback: string | undefined): Promise<void> {
  const configured = callback === undefined ? undefined : URL.parse(callback);
  const named = configured?.port ? Number(configured.port) : undefined;
  if (
    callback !== undefined &&
    (!configured || configured.protocol !== "http:" || configured.hostname !== "127.0.0.1" || !named)
  ) {
    throw stop.control("client-callback", "The kit's registered callback must name an explicit IPv4 loopback port.");
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error) => {
        listener.off("error", failed);
        reject(error);
      };
      listener.once("error", failed);
      try {
        listener.listen(named ?? 0, "127.0.0.1", () => {
          listener.off("error", failed);
          resolve();
        });
      } catch (error) {
        listener.off("error", failed);
        reject(error);
      }
    });
  } catch (error) {
    if (named === undefined) throw error;
    throw stop.control("client-callback", `The kit's registered callback listener could not bind port ${named}.`);
  }
}

export class AuthorizationJourney {
  private browser: HeadlessBrowser | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private lastOpenedReview: OpenedReview | undefined;
  private readonly stagedReviews = new WeakMap<OpenedReview, {
    readonly assertCurrent: () => Promise<void>;
    readonly resume: () => Promise<OwnerOutcome>;
  }>();
  private readonly arrivalLog: URL[];
  private signedIn: Promise<{ readonly cookie: string; readonly origin: string } | undefined> | undefined;
  private readonly listener: Server;
  private readonly run: KitRun;
  private readonly clientId: string;
  /** The name the suite registered its client under, when it registered it by route. */
  private readonly registeredName: string | undefined;
  private readonly authorizeUrl: string;
  private readonly tokenUrl: string;
  private readonly discoveryUrl: string;
  private readonly discoveryReply: PdppResponse;
  private readonly boundIssuerDocument: Readonly<Record<string, unknown>> | undefined;
  // flip:hosted
  private readonly hosted: HostedClients | undefined;

  private constructor(init: {
    arrivalLog: URL[];
    authorizeUrl: string;
    discoveryUrl: string;
    discoveryReply: PdppResponse;
    boundIssuerDocument: Readonly<Record<string, unknown>> | undefined;
    clientId: string;
    registeredName?: string | undefined;
    listener: Server;
    run: KitRun;
    tokenUrl: string;
    hosted?: HostedClients | undefined;
  }) {
    this.run = init.run;
    this.arrivalLog = init.arrivalLog;
    this.discoveryUrl = init.discoveryUrl;
    this.discoveryReply = init.discoveryReply;
    this.boundIssuerDocument = init.boundIssuerDocument;
    this.clientId = init.clientId;
    this.registeredName = init.registeredName;
    this.listener = init.listener;
    this.authorizeUrl = init.authorizeUrl;
    this.tokenUrl = init.tokenUrl;
    this.hosted = init.hosted;
  }

  /** Open the suite's loopback listener, read the authorization server's metadata and register the suite's client. */
  static async open(run: KitRun): Promise<AuthorizationJourney> {
    validateKit(run);
    const arrivalLog: URL[] = [];
    const authorizationServer = run.bases.as;
    const { routes = {}, clients = [], authorizationEntry } = run.parameters;
    const byApi = authorizationEntry?.flow === "api-approval";
    if (authorizationServer === undefined || (run.parameters.pages === undefined && !byApi)) {
      throw stop.control("owner-review", "The product's authorization server address and its page tasks");
    }
    if (authorizationEntry !== undefined && authorizationEntry.flow !== "authorization-code" && authorizationEntry.flow !== "pushed-authorization-request" && !byApi) {
      throw stop.control("owner-review", `An authorization entry the suite can start (${authorizationEntry.flow} is not built yet)`);
    }
    const listener = createServer((incoming, outgoing) => {
      const port = (listener.address() as AddressInfo | null)?.port;
      const host = incoming.headers.host;
      const path = incoming.url;
      if (port !== undefined && (host === `localhost:${port}` || host === `127.0.0.1:${port}`) &&
        path?.startsWith("/") && !path.startsWith("//")) {
        const url = URL.parse(path, `http://${host}`);
        if (url?.host === host && url.pathname === "/callback") arrivalLog.push(url);
      }
      outgoing.writeHead(200, { "content-type": "text/plain" }).end("Conformance suite client: authorization received.");
    });
    await listenOnCallbackPort(listener, run.bases.callback);
    const origin = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
    try {
      const origins = declaredOrigins(run);
      // Discovery comes from the exact issuer's RFC 8414 address. Never fall back to its appended path.
      const metadataUrl = rfc8414MetadataUrl(authorizationServer);
      if (!metadataUrl) throw stop.control("authorization-server-metadata", "A configured authorization server issuer");
      const discovery = declaredAddress(metadataUrl, origins, "authorization server discovery address");
      const metadata = await request(discovery, "");
      const document = rfc8414Document(authorizationServer, discovery, {
        status: metadata.status, headers: metadata.headers, body: metadata.json,
      });
      // Route-driven entry may proceed from its configured routes, but it cannot use an unbound document.
      let authorizeUrl = "";
      let tokenUrl = "";
      if (document) {
        authorizeUrl = text(document.authorization_endpoint) ?? "";
        tokenUrl = text(document.token_endpoint) ?? "";
        if (authorizeUrl) declaredEndpoint(authorizeUrl, origins, "authorization endpoint named by the product's discovery document");
        if (tokenUrl) declaredEndpoint(tokenUrl, origins, "token endpoint named by the product's discovery document");
      }
      if (!byApi && !(authorizeUrl && tokenUrl)) {
        throw new ProductAnswer("authorizationServerMetadata", { status: metadata.status });
      }
      const client = clients.find(({ name }) => name === "client");
      let clientId = client?.clientId;
      let registeredName: string | undefined;
      if (client?.registration === "route") {
        const register = routes.clientRegister;
        if (!register) {
          throw stop.control("clients.client", "The route that registers the suite's client app");
        }
        const registered = await callRoute(
          register,
          // The redirect address is the one client() hands every later request, so the registration and the flow agree.
          { ...baseValues(run), client: { name: SUITE_CLIENT_NAME, redirectUri: `${origin}/callback` }, peer: { client: origin } },
          routeContext(run)
        );
        if (registered.reply.status < 200 || registered.reply.status >= 300) {
          throw new ProductAnswer("clientRegister", { status: registered.reply.status, body: registered.reply.json });
        }
        clientId = text(registered.returned.clientId);
        registeredName = SUITE_CLIENT_NAME;
      }
      // flip:hosted: a client registered by a metadata document is the document's own address, published on the run's host.
      const hosted = await registerMetadataClients(run, `${origin}/callback`);
      clientId = hosted?.byName.get("client")?.clientId ?? clientId;
      if (clientId === undefined) {
        await hosted?.close();
        throw stop.control("clients.client", "A registered client id for the suite's client app");
      }
      return new AuthorizationJourney({
        arrivalLog, authorizeUrl, clientId, registeredName, hosted, discoveryUrl: discovery,
        discoveryReply: metadata, boundIssuerDocument: document, listener, run, tokenUrl,
      });
    } catch (error) {
      listener.close();
      throw error;
    }
  }

  /**
   * The owner's signed-in session, from the product's own sign-in page, when the run names one (`addresses.signIn`), or
   * the kit's page session (`identities.owner.pageSession`). Undefined when the product's owner routes take the bearer alone.
   */
  ownerSession(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    if (this.signedIn) return this.signedIn;
    const next = this.queue.then(() => this.ownerSessionInTurn());
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The current browser turn owns the page; never enqueue a child turn that this turn would then await. */
  private ownerSessionInTurn(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    this.signedIn ??= this.signInOwnerPage();
    return this.signedIn;
  }

  private async signInOwnerPage(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    const { run } = this;
    const owner = run.parameters.identities?.owner;
    const cookie = owner?.presentation?.kind === "cookie";
    const entry = run.parameters.addresses?.signIn;
    if (entry === undefined && !cookie) {
      return this.pageSession();
    }
    const origins = declaredOrigins(run);
    const fill = (address: string) => address.replace(/^\{(as|rs|app)\}/u, (whole, base: string) => run.bases[base] ?? whole);
    const signInAddress = entry === undefined ? undefined : declaredAddress(fill(entry), origins, "owner sign-in address");
    // A cookie session is presented on the app's own origin; a page or signer sign-in starts at the sign-in address.
    const address = cookie ? (run.bases.app ?? run.bases.as ?? "") : (signInAddress ?? "");
    const page = await this.page();
    const result = await signOwnerIn({
      address,
      identity: owner,
      origins,
      page,
      script: run.parameters.pages ?? [],
      ...(run.parameters.endingNotice !== undefined && { endingNotice: run.parameters.endingNotice }),
      secrets: run.secrets,
      signInAddress,
      ...(run.signer && { signer: run.signer }),
      values: { ...run.bases, "actor.login": owner?.login ?? "", "actor.secret": secretOf(owner?.secret, run.secrets) ?? "" },
    });
    if (result.kind === "refused") {
      throw result.method === "page"
        ? kitFault("pages", `sign-in task did not sign the owner in on the product's own page: ${result.reason}`)
        : kitFault("identities", result.reason);
    }
    return result.kind === "signed-in" ? result.session : undefined;
  }

  /** Where the product's authorization server publishes its RFC 8414 metadata, as the product's parameters name it. */
  /** The exact discovery receipt for this journey, not a cached result from another deployment. */
  metadataObservation(): PdppResponse {
    return this.discoveryReply;
  }

  issuerBoundMetadata(): Readonly<Record<string, unknown>> | undefined {
    return this.boundIssuerDocument;
  }

  metadataUrl(): string {
    if (this.discoveryUrl === "") {
      throw stop.control("authorization-server-metadata", "the authorization server's metadata at its well-known address; the product published none");
    }
    return this.discoveryUrl;
  }

  /** The address the owner's browser is sent to for an authorization request. */
  authorizationEndpoint(): string {
    if (this.authorizeUrl === "") {
      throw stop.control("authorization-endpoint", "an authorization endpoint named by the product's metadata; none was observed");
    }
    return this.authorizeUrl;
  }

  /** The exact token address observed from the product or its declared fixture. */
  discoveredTokenAddress(): string {
    return URL.parse(this.tokenUrl)?.href ?? "";
  }

  /** The owner's signed-in session (opened once, kept for the run). */
  signedInOwner(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    return this.ownerSession();
  }

  /** The client the suite registered, and the address on its own listener that the product sends the owner back to. */
  client(): { readonly id: string; readonly redirectUri: string; readonly registeredName?: string } {
    const redirectUri = `http://127.0.0.1:${(this.listener.address() as AddressInfo).port}/callback`;
    return { id: this.clientId, redirectUri, ...(this.registeredName !== undefined && { registeredName: this.registeredName }) };
  }

  /**
   * The kit's second client, when it is registered by a metadata document: its id and the redirect address on the suite's
   * own listener under another host name (so it sits in another sector). Undefined for any other registration.
   */
  private readonly privateClients = new Map<string, { readonly id: string; readonly redirectUri: string }>();

  otherClient(): { readonly id: string; readonly redirectUri: string } | undefined {
    const other = this.hosted?.byName.get("client2");
    return other === undefined ? undefined : { id: other.clientId, redirectUri: other.redirectUri };
  }

  /**
   * A client of one case's own, registered by a document nobody else uses, under the key the case gives. The same key
   * answers the same client; a key no case shares answers a client no other case holds grants on. Undefined without a document host.
   */
  privateClient(key: string): { readonly id: string; readonly redirectUri: string } | undefined {
    if (this.hosted === undefined) return undefined;
    const held = this.privateClients.get(key);
    if (held) return held;
    const made = this.hosted.fresh();
    const client = { id: made.clientId, redirectUri: made.redirectUri };
    this.privateClients.set(key, client);
    return client;
  }

  /** The valid, malformed and policy-denied hosted client ids, when the run has a document host. */
  hostedIdentities(): HostedClients["identities"] | undefined {
    return this.hosted?.identities;
  }

  /**
   * Take the owner to a request the suite already sent (the product's own reply named where the owner goes next):
   * sign in and open the product's review page, then stop before any decision. One owner at a time.
   */
  openReview(location: string, instancePicks?: readonly InstancePick[], callback?: OwnerCallbackExpectation, documentRefusal = false): Promise<OpenedReview> {
    const next = this.queue.then(async () => {
      const arrivedBefore = this.arrivalLog.length;
      // A product holding several instances may ask the owner to pick accounts before it shows the review, even
      // when the request names an instance; without picks the choose-accounts task expands empty and is skipped,
      // leaving the owner stuck on the picker. The kit task is if-offered, so picks are safe when no picker shows.
      const choice = instancePicks && instancePicks.length > 0 ? { lists: instancePickLists(instancePicks), values: {} } : undefined;
      const arrival = () => this.callbackSince(arrivedBefore, callback);
      const outcome = await this.playOwnerOn(declaredAddress(location, declaredOrigins(this.run), "owner review address"), "none", () => arrival() !== undefined, choice, documentRefusal);
      const arrivalUrl = arrival();
      if (arrivalUrl !== undefined) recordProductExchange({ method: "GET", url: arrivalUrl.href, status: 200 });
      const opened = { outcome, arrivedBefore, ...(callback && { callback }), ...(arrivalUrl && { arrival: arrivalUrl.searchParams, arrivalUrl: arrivalUrl.href }) };
      this.lastOpenedReview = opened;
      return opened;
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Continue the current review up to its marker, not to approval. No marker means no change. */
  stageFinalReview(opened: OpenedReview, task: PageDecision, choice: OwnerPageChoice): Promise<OpenedReview> {
    const next = this.queue.then(async () => {
      if (opened.outcome.kind !== "awaiting-decision") return opened;
      if (this.lastOpenedReview !== opened || (await (await this.ownerPage()).url()) !== opened.outcome.url) {
        throw stop.control(`owner-review.${task}`, "The original owner page was no longer open before the final-review command.");
      }
      const arrival = () => this.callbackSince(opened.arrivedBefore, opened.callback);
      const inputs = ownerPageInputs(this.run);
      const sessionCookie = inputs.kind === "inputs" ? inputs.session?.name : undefined;
      const staged = await this.withOwnerPlayback(() => arrival() !== undefined, choice, (options) => stageOwnerFinalReview(options, task, sessionCookie));
      if (staged === undefined) return opened;
      const received = arrival();
      if (received !== undefined) recordProductExchange({ method: "GET", url: received.href, status: 200 });
      const original = opened.outcome;
      const outcome = {
        ...staged.outcome,
        captures: [...original.captures, ...staged.outcome.captures],
        ran: [
          ...original.ran.map((entry) => entry.task === "show" ? { ...entry, task: "initial-review" } : entry),
          ...staged.outcome.ran,
        ],
      };
      const reviewed = { ...opened, outcome, ...(received && { arrival: received.searchParams, arrivalUrl: received.href }) };
      if (staged.assertCurrent && staged.resume) this.stagedReviews.set(reviewed, { assertCurrent: staged.assertCurrent, resume: staged.resume });
      this.lastOpenedReview = reviewed;
      return reviewed;
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Whether the owner's tab still shows this review, so a decision on it needs no page opened again. */
  async reviewStillOpen(opened: OpenedReview): Promise<boolean> {
    await this.queue;
    if (this.lastOpenedReview !== opened || opened.outcome.kind !== "awaiting-decision") return false;
    const page = await this.ownerPage();
    return (await page.url().catch(() => "")) === opened.outcome.url;
  }

  /**
   * Decide on the page `openReview` stopped at. The product's redirect to the client is what the suite's listener received.
   * The owner has one tab: when another request's review was opened on it since, the owner goes back to this request's
   * review page first, so the decision and the redirect that answers it belong to this request.
   */
  decideOpenReview(
    decision: PageDecision,
    opened: OpenedReview,
    choice?: OwnerPageChoice,
    options?: { readonly observeProductReturn?: boolean }
  ): Promise<{ readonly outcome: OwnerOutcome; readonly arrival?: URLSearchParams; readonly arrivalUrl?: string; readonly beforeDecision?: true }> {
    const next = this.queue.then(async () => {
      const staged = this.stagedReviews.get(opened);
      if (staged) {
        if (this.lastOpenedReview !== opened) throw stop.control("owner-review", "The final-review page no longer belongs to the current owner request.");
        await staged.assertCurrent();
        if (decision !== "approve" && decision !== "deny") {
          throw stop.control("owner-review", "A final-review continuation accepts only approval or decline.");
        }
      }
      const expected = opened.callback;
      const alreadyReturned = () => {
        if (!expected) return undefined;
        const prior = this.arrivalLog.slice(opened.arrivedBefore);
        const observed = matchingOwnerCallback(prior, 0, expected);
        if (observed && decision === "deny" && options?.observeProductReturn) {
          recordProductExchange({ method: "GET", url: observed.href, status: 200 });
          return { outcome: opened.outcome, arrival: observed.searchParams, arrivalUrl: observed.href, beforeDecision: true as const };
        }
        if (prior.some((url) => matchingOwnerCallback([url], 0, expected) !== undefined)) {
          throw stop.control("owner-review", "The current request returned before the owner took the requested decision.");
        }
        return undefined;
      };
      const early = alreadyReturned();
      if (early) return early;
      const reviewUrl = opened.outcome.kind === "awaiting-decision" ? opened.outcome.url : undefined;
      const page = await this.ownerPage();
      let here = "";
      try {
        here = await page.url();
      } catch {
        // A page that cannot say where it is is treated as elsewhere: the owner goes back to the review.
      }
      const whileReading = alreadyReturned();
      if (whileReading) return whileReading;
      if (staged && here !== reviewUrl) throw stop.control("owner-review", "The final-review page moved before the owner's decision.");
      // Do not reload a refused page with a potentially consumed request
      // URI or click a different transaction after the owner tab has moved.
      if (decision === "deny" && opened.outcome.kind === "stuck" && here !== opened.outcome.url) {
        return { outcome: opened.outcome };
      }
      const arrivedBefore = this.arrivalLog.length;
      const arrival = () => this.callbackSince(arrivedBefore, opened.callback);
      const played: OwnerOutcome = staged
        ? decision === "approve"
          ? await this.asOwner(() => staged.resume())
          : await this.withOwnerPlayback(() => arrival() !== undefined, undefined, async (options) => {
              await staged.assertCurrent();
              return playOwner({ ...options, decision: "deny", script: options.script.filter(({ task }) => task === "deny") });
            })
        : await this.playOwnerOn(reviewUrl !== undefined && here !== reviewUrl ? reviewUrl : undefined, decision, () => arrival() !== undefined, choice);
      if (staged) {
        this.lastOpenedReview = undefined;
      }
      const arrivalUrl = arrival();
      // A decision that ended away from the product's pages with no accepted answer says what the callback did receive.
      const outcome = played.kind === "stuck" && arrivalUrl === undefined && opened.callback !== undefined && !declaredOrigins(this.run).has(played.finalOrigin)
        ? { ...played, reason: `${played.reason} ${arrivalSummary(this.arrivalLog.slice(arrivedBefore), opened.callback)}` }
        : played;
      if (arrivalUrl !== undefined) recordProductExchange({ method: "GET", url: arrivalUrl.href, status: 200 });
      return { outcome, ...(arrivalUrl !== undefined && { arrival: arrivalUrl.searchParams, arrivalUrl: arrivalUrl.href }) };
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  private callbackSince(since: number, callback: OwnerCallbackExpectation | undefined): URL | undefined {
    return callback === undefined ? undefined : matchingOwnerCallback(this.arrivalLog, since, callback);
  }

  private async playOwnerOn(startUrl: string | undefined, decision: PageDecision | "none", returned: () => boolean, choice?: OwnerPageChoice, documentRefusal = false): Promise<OwnerOutcome> {
    return await this.withOwnerPlayback(returned, choice, (options) => playOwner({
      ...options, decision,
      ...(documentRefusal && startUrl !== undefined && { documentRefusalOrigin: new URL(startUrl).origin }),
    }), startUrl);
  }

  private async withOwnerPlayback<T>(
    returned: () => boolean,
    choice: OwnerPageChoice | undefined,
    play: (options: Omit<Parameters<typeof playOwner>[0], "decision" | "decisionEvidence">) => Promise<T>,
    startUrl?: string,
  ): Promise<T> {
    const owner = this.run.parameters.identities?.owner;
    return await this.asOwner((page) => play({
      origins: declaredOrigins(this.run),
      page,
      returned,
      ...(this.run.parameters.refusalNotice !== undefined && { refusalNotice: this.run.parameters.refusalNotice }),
      ...(this.run.parameters.endingNotice !== undefined && { endingNotice: this.run.parameters.endingNotice }),
      script: this.run.parameters.pages ?? [],
      secrets: this.run.secrets,
      ...(startUrl !== undefined && { startUrl }),
      ...(choice && { lists: choice.lists }),
      values: {
        ...choice?.values,
        ...this.run.bases,
        request: new URL(this.authorizeUrl).origin,
        "actor.login": owner?.login ?? "",
        "actor.secret": secretOf(owner?.secret, this.run.secrets) ?? "",
      },
    }));
  }

  /** What the product last sent the owner back to the client with, as the suite's listener received it. */
  lastArrival(): URLSearchParams | undefined {
    return this.arrivalLog.at(-1)?.searchParams;
  }

  /**
   * The addresses the owner's page fetched since it last loaded, oldest first (the browser's resource timing). A product
   * whose page reads its review from a route with the session in the path names the session only here (flip:auth).
   */
  async pageAddresses(): Promise<readonly string[]> {
    const page = await this.page();
    // The browser's network events, then its resource timing: the timing keeps only its first 250 entries, which a development page's script chunks can fill.
    const timed = await page.evaluate<string[]>("performance.getEntriesByType('resource').map((entry) => entry.name)").catch(() => []);
    return [...new Set([...timed, ...page.requests.addresses()])];
  }

  /**
   * Every address the page the owner is on requested since it loaded, from the browser's own network events, and whether that
   * record is whole. An address another one carries as a parameter (an image service's `?url=`) counts as requested too.
   */
  async pageAssets(): Promise<{ readonly complete: boolean; readonly requestedUrls: readonly string[] }> {
    const { requests } = await this.page();
    const requested = requests.addresses();
    return { complete: requested.length > 0 && requests.whole(), requestedUrls: [...new Set(requested.flatMap((address) => [address, ...carriedAddresses(address)]))] };
  }

  async pageWords(): Promise<string> {
    const page = await this.page();
    return await page.evaluate<string>("(document.body?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 700)").catch(() => "");
  }

  /**
   * Read one region of the page the owner is on, as a `capture` of a display task does. The review `openReview` stopped at
   * is still open, so a region of one stream's row can be read once the review has named its streams.
   */
  readRegion(selector: string): Promise<CapturedRegion> {
    // Read once: the display task has already waited for the page, so a region still absent is absent.
    const next = this.queue.then(async () => (await this.ownerPage()).evaluate<CapturedRegion>(REGION_READER(selector, "text")));
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Which of these values the page shows as whole words, in its visible text or in what it gives a screen reader or a field. */
  async valuesShown(values: readonly string[]): Promise<readonly string[]> {
    const page = await this.page();
    const text = await page.evaluate<string>(PAGE_WORDS);
    return values.filter((value) => showsWord(text, value));
  }

  /** The OAuth error the product's page is showing in the browser, when it shows one. */
  async shownRefusal(): Promise<OwnerPageNotice | undefined> {
    return this.refusalShown();
  }

  /**
   * Get one grant by ordinary authorization: the owner approves on the product's own pages. A product that answers the
   * approved request with an error is a product answer (`issueGrant`), never a missing grant of the suite's own making.
   */
  async grant(
    selection: readonly ResourceStreamSelection[],
    options: Pick<AuthorizeOptions, "sourceId" | "preset" | "instancePicks" | "client">
  ): Promise<ResourceGrant> {
    const decided = await this.decide(selection, { ...options, decision: "approve" });
    if (decided.kind === "refused") {
      throw new ProductAnswer("issueGrant", {
        status: 302,
        body: { error: decided.error, ...(decided.description && { error_description: decided.description }) },
      });
    }
    return await this.withEveryHandle(selection, options, decided.grant);
  }

  readonly #handles = new Map<string, Map<string, string>>();
  /**
   * A grant that lists several instances of a stream does not say which handle names which one. Core fixes the handle for
   * one issuer, subject and client, so an ordinary grant to the same client that lists the instance alone tells it. It is
   * asked for once for each client and instance, and only when the product's handles are not the ones the request named.
   */
  private async withEveryHandle(
    selection: readonly ResourceStreamSelection[],
    options: Pick<AuthorizeOptions, "sourceId" | "client">,
    grant: ResourceGrant
  ): Promise<ResourceGrant> {
    const key = JSON.stringify([options.client?.id ?? this.clientId, options.sourceId]);
    const known = this.#handles.get(key) ?? new Map<string, string>();
    this.#handles.set(key, known);
    for (const [instance, handle] of Object.entries(grant.handles ?? {})) known.set(instance, handle);
    const learn = async (stream: ResourceStreamSelection, instance: string): Promise<string | undefined> => {
      if (!known.has(instance)) {
        const alone = await this.decide([{ name: stream.name, fields: stream.fields, instanceIds: [instance] }], {
          sourceId: options.sourceId,
          ...(options.client && { client: options.client }),
          decision: "approve",
        }).catch(() => undefined);
        const handle = alone?.kind === "granted" ? alone.grant.handles?.[instance] : undefined;
        if (handle !== undefined) known.set(instance, handle);
      }
      return known.get(instance);
    };
    const handles = await fanInHandles(selection, grant, learn);
    return Object.keys(handles).length === 0 ? grant : { ...grant, handles: { ...grant.handles, ...handles } };
  }

  /**
   * Prove the product refuses a redemption with another verifier than the request's challenge: one owner-approved request,
   * its code redeemed once with a wrong verifier, a 4xx required, nothing granted. A product that takes it enforces no
   * PKCE (`pkceVerifier`). The code is spent, so a case that also needs a grant asks `grant` for a second, fresh code.
   * Only entries that send the redemption through the kit's `tokenExchange` route can be proved this way.
   */
  async proveVerifierEnforced(selection: readonly ResourceStreamSelection[], options: { readonly sourceId: string }): Promise<void> {
    if (this.run.parameters.authorizationEntry?.flow !== "api-approval") {
      throw stop.control("owner-review", "an authorization entry that redeems the code on the kit's tokenExchange route");
    }
    const next = this.queue.then(async () => {
      const origin = `http://127.0.0.1:${(this.listener.address() as AddressInfo).port}`;
      const proved = await approveByApi(selection, {
        clientId: this.clientId,
        decision: "approve",
        redirectUri: `${origin}/callback`,
        run: this.run,
        session: await this.ownerSessionInTurn(),
        sourceId: options.sourceId,
        handlesOf: grantedHandles,
        proveVerifier: true,
      });
      if (proved.kind !== "verifier-enforced") {
        throw new ProductAnswer("pkceVerifier", { status: 0, body: proved });
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * Take one decision on one request. A deny that ends in an error redirect is the owner's decision taking effect; an
   * approve that ends in an error redirect is the product refusing a request the owner approved. Both come back as
   * `refused` with the error the product sent, and the caller says which one it expected.
   */
  decide(
    selection: readonly ResourceStreamSelection[],
    options: AuthorizeOptions
  ): Promise<{ readonly kind: "granted"; readonly grant: ResourceGrant } | RefusedAuthorization> {
    // One browser, one owner at a time: requests are played in order.
    const next = this.queue.then(() => this.authorize(selection, options));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async page(): Promise<BrowserPage> {
    this.browser ??= await HeadlessBrowser.launch();
    return this.browser.page;
  }

  #ownerPresented: Promise<void> | undefined;
  /**
   * The browser the owner acts in: the kit's page session put on it once, before the owner is taken to a request
   * (flip:pages). A session the product does not take refuses the kit's pages, as a refused page sign-in does.
   * Every caller waits for that one presentation, so none acts on the page while it is still being signed in.
   */
  private async ownerPage(): Promise<BrowserPage> {
    const page = await this.page();
    this.#ownerPresented ??= presentOwnerSession(page, this.run).then((presented) => {
      if (presented && !presented.signedIn) {
        throw kitFault("pages", presented.reason);
      }
    });
    await this.#ownerPresented;
    return page;
  }

  /**
   * The kit's page session (`identities.owner.pageSession`) as the owner's browser holds it once the product took it: the
   * Cookie header that browser sends to the session's origin. Undefined when the run gives no page session.
   */
  private async pageSession(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    const inputs = ownerPageInputs(this.run);
    if (inputs.kind !== "inputs" || inputs.session === undefined) {
      return;
    }
    const { address, name } = inputs.session;
    const page = await this.ownerPage();
    const cookie = await page.cookieHeader(address);
    return cookie.includes(`${name}=`) ? { cookie, origin: new URL(address).origin } : undefined;
  }

  /** The owner's pages played with the run's signer shown to them, when the run has one, and taken away after. */
  private async asOwner<T>(play: (page: BrowserPage) => Promise<T>): Promise<T> {
    const page = await this.ownerPage();
    const signer = this.run.signer;
    if (!signer) {
      return await play(page);
    }
    const installed = await installOwnerSigner({ origins: declaredOrigins(this.run), page, signer });
    try {
      return await play(page);
    } finally {
      await installed.stop();
    }
  }

  private async authorize(
    selection: readonly ResourceStreamSelection[],
    options: AuthorizeOptions
  ): Promise<{ readonly kind: "granted"; readonly grant: ResourceGrant } | RefusedAuthorization> {
    const { run } = this;
    const origin = `http://127.0.0.1:${(this.listener.address() as AddressInfo).port}`;
    const clientId = options.client?.id ?? this.clientId;
    const redirectUri = options.client?.redirectUri ?? `${origin}/callback`;
    if (run.parameters.authorizationEntry?.flow === "api-approval") {
      if (options.preset !== undefined) throw kitFault("authorizationEntry", "a request by selection preset is sent through the product's consent pages, not the api-approval entry.");
      if (options.decision === "narrow") throw kitFault("authorizationEntry", "a narrowed approval is taken on the product's consent pages, not the api-approval entry.");
      const approved = await approveByApi(selection, {
        clientId,
        decision: options.decision ?? "approve",
        redirectUri,
        run,
        session: await this.ownerSessionInTurn(),
        sourceId: options.sourceId,
        handlesOf: grantedHandles,
      });
      if (approved.kind === "verifier-enforced") {
        throw new ProductAnswer("pkceVerifier", { status: 0, body: approved }); // not reachable: only `proveVerifier` returns it
      }
      return approved;
    }
    const state = randomBytes(12).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const details = [
      {
        type: DATA_ACCESS,
        purpose_code: PURPOSE_EXPORT,
        access_mode: "continuous",
        // The product may know the source by the kit's alias (an absolute URI) for the suite's fixture source.
        source: { id: productSourceId(run, options.sourceId) },
        // A request by preset names the preset and no streams (Core: exactly one of the two).
        ...(options.preset !== undefined && { selection_preset: options.preset }),
        ...(options.preset === undefined && { streams: selection.map((stream) => ({
          name: stream.name,
          fields: stream.fields,
          ...(stream.instanceIds.length > 0 && { instance_ids: stream.instanceIds }),
          ...(stream.necessity && { necessity: stream.necessity }),
          ...(stream.resources && { resources: stream.resources }),
          ...(stream.timeRange && { time_range: stream.timeRange }),
        })) }),
      },
    ];
    // The kit's own entry parameters go first and the suite's go last: the request the owner is asked about is the one
    // the case set. `validateKit` already refused a kit that names a reserved parameter.
    const parameters = new URLSearchParams({
      ...run.parameters.authorizationEntry?.parameters,
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      authorization_details: JSON.stringify(details),
    });
    const owner = run.parameters.identities?.owner;
    const decision = options.decision ?? "approve";
    // A product that takes the request by push gets it from the suite first; the owner then opens the product's consent
    // entry with the reference it answered and decides on its own pages, as in the plain flow.
    const startUrl =
      run.parameters.authorizationEntry?.flow === "pushed-authorization-request"
        ? await pushedStartUrl({
            authorizeUrl: this.authorizeUrl,
            authorizationDetails: details,
            clientId,
            codeChallenge: parameters.get("code_challenge") ?? "",
            redirectUri,
            run,
            state,
          })
        : `${this.authorizeUrl}?${parameters}`;
    // The review the product's own page asks for is the one a refusal can be read back from: note each session it names.
    const observedSessions: string[] = [];
    let observedFinalDecision = false;
    const arrivedBefore = this.arrivalLog.length;
    const arrivalForRequest = () => matchingOwnerCallback(this.arrivalLog, arrivedBefore, { state, redirectUri });
    const outcome = await this.asOwner(async (page) => {
      await page.send("Network.enable").catch(() => undefined);
      const stopListening = page.onEvent((method, params) => {
        const url = method === "Network.requestWillBeSent" ? (params.request as { url?: unknown } | undefined)?.url : undefined;
        const session = typeof url === "string" ? sessionOfRequestUrl(run, url) : undefined;
        if (session !== undefined) observedSessions.push(session);
      });
      try {
        return await playOwner({
      decision,
      origins: declaredOrigins(run),
      page,
      returned: () => arrivalForRequest() !== undefined,
      ...(run.parameters.refusalNotice !== undefined && { refusalNotice: run.parameters.refusalNotice }),
      ...(run.parameters.endingNotice !== undefined && { endingNotice: run.parameters.endingNotice }),
      ...(decision !== "deny" && {
        decisionEvidence: {
          streams: selection.map(({ name }) => name),
          check: (shown: FinalDecisionPage) => {
            const issue = finalConsentProblem(
              shown, selection.map(({ name }) => name), options.sourceId,
              run.parameters.sourceAliases?.[options.sourceId] ?? options.sourceId,
            );
            if (issue !== undefined) throw new SuiteStepError(issue);
            observedFinalDecision = true;
          },
        },
      }),
      lists: { ...instancePickLists(options.instancePicks), ...options.choice?.lists },
      script: run.parameters.pages ?? [],
      secrets: run.secrets,
      startUrl,
      values: {
        ...run.bases,
        request: new URL(startUrl).origin,
        "actor.login": owner?.login ?? "",
        "actor.secret": secretOf(owner?.secret, run.secrets) ?? "",
      },
        });
      } finally {
        stopListening();
      }
    });
    const arrivalUrl = arrivalForRequest();
    const arrival = arrivalUrl?.searchParams;
    if (arrivalUrl !== undefined) recordProductExchange({ method: "GET", url: arrivalUrl.href, status: 200 });
    if (outcome.kind !== "returned" || arrival === undefined) {
      if (!declaredOrigins(run).has(outcome.finalOrigin)) {
        // An origin refusal is final. Do not start another page action or a review read from that page.
        const place = URL.parse(redirectUri)?.origin === outcome.finalOrigin
          ? "the app's own callback address" : "an origin that is not one of the origins the product declared";
        throw kitFault("pages", `The browser ended on ${place}. ${arrivalSummary(this.arrivalLog.slice(arrivedBefore), { state, redirectUri })}`);
      }
      // A product that refuses the request itself answers with an OAuth error, not a page the owner can act on.
      // That is the product's answer to the request, which the suite judges; it is not a failure of the owner's pages.
      const refusal = await this.refusalShown();
      if (
        refusal !== undefined &&
        (refusal.code !== "invalid_request" ||
          !selection.some(({ instanceIds }) => instanceIds.length > 1))
      ) {
        throw new OwnerPageRefusal("issueGrant", refusal);
      }
      // A request the product refused by name that its page could only show generically is read back through the kit's review route.
      const named = await reviewRefusalAfterPage({
        run, selection, pagePath: outcome.finalPath, observedSessions, session: () => this.ownerSessionInTurn(),
      });
      if (named !== undefined) throw named;
      if (refusal !== undefined) {
        throw new OwnerPageRefusal("issueGrant", refusal);
      }
      // Otherwise the kit's page tasks did not take the decision on the product's own pages: an arrangement fault.
      const reason = outcome.kind === "stuck" ? outcome.reason : "The owner was never sent back to the client";
      throw kitFault("pages", `page tasks did not take the owner's decision on the product's own pages: ${reason}.`);
    }
    const error = arrival.get("error");
    const code = arrival.get("code");
    if (error !== null || code === null) {
      // The product sent the owner back with an error. After a deny that is the decision taking effect; after an
      // approve it is the product refusing. The caller knows which it asked for.
      return { kind: "refused", error: error ?? "no_code", ran: outcome.ran, ...(arrival.get("error_description") && { description: arrival.get("error_description") as string }) };
    }
    if (!observedFinalDecision) {
      throw kitFault("pages", "No final approval control was observed before the product issued a code.");
    }
    const issued = await request(this.tokenUrl, "", {
      method: "POST",
      headers: { "content-type": FORM },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      }).toString(),
    });
    const body = object(issued.json);
    const token = text(body.access_token);
    const grantId = text(body.grant_id);
    if (issued.status !== 200 || !(token && grantId)) {
      throw new ProductAnswer("issueGrant", { status: issued.status, body: issued.json, ...(issued.evidence && { exchange: issued.evidence }) });
    }
    // Core returns the complete grant as the `grant` member of an authorization detail. A product that returns
    // something else leaves no issued grant, and the cases that read it say so.
    const issuedDetails = Array.isArray(body.authorization_details) ? body.authorization_details : [];
    const issuedGrant = issuedDetails.map((detail) => object(detail).grant).find((grant) => Object.keys(object(grant)).length > 0);
    const handles = grantedHandles(selection.length === 0 ? pickedSelection(options.instancePicks) : selection, issuedDetails);
    return {
      kind: "granted",
      grant: {
        grantId,
        token,
        issuanceCapture: issued,
        ...(handles !== undefined && { handles }),
        ...(issuedGrant !== undefined && { issuedGrant }),
        ownerPages: { captures: outcome.captures, finalOrigin: outcome.finalOrigin, ran: outcome.ran },
      },
    };
  }

  /** Read the configured notice first. A legacy JSON page can supply a code, but not a wire response. */
  private async refusalShown(): Promise<OwnerPageNotice | undefined> {
    const page = await this.page();
    const selector = this.run.parameters.refusalNotice;
    if (selector !== undefined) {
      const notice = await readOwnerPageNotice((expression) => page.evaluate<unknown>(expression), selector, this.run.parameters);
      if (notice !== undefined) return notice;
    }
    const raw = await page.evaluate<string>("document.body ? document.body.innerText.slice(0, 8192) : ''").catch(() => "");
    try {
      const shown = object(JSON.parse(raw));
      // A refusal in the OAuth form (`error` is the code) or in the Core envelope (`error.code`).
      const code = typeof shown.error === "string" ? shown.error : object(shown.error).code;
      const notice = ownerPageNotice({ code });
      return notice.code === undefined ? undefined : notice;
    } catch {
      return undefined;
    }
  }

  /**
   * The product's bring-up gave the owner a new page session (a restart): forget the browser that holds the old one, so the
   * next use opens one with the run's current values. Waits for the request being played, if any.
   */
  async renewOwnerSession(): Promise<void> {
    await this.queue;
    await this.browser?.close();
    this.browser = undefined;
    this.signedIn = undefined;
    this.#ownerPresented = undefined;
  }

  async close(): Promise<void> {
    try {
      await this.browser?.close();
    } finally {
      this.browser = undefined;
      try {
        await this.hosted?.close();
      } finally {
        await new Promise<void>((resolve) => {
          this.listener.close(() => resolve());
          this.listener.closeAllConnections();
        });
      }
    }
  }
}

/**
 * What an owner can read on a page: the markup, scripts, styles and comments of a page are not shown to them, so a
 * name that appears only there does not show the owner what they decide on.
 */
export function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/<(script|style|template|noscript|head)\b[\s\S]*?<\/\1\s*>/giu, " ")
    .replace(/<[^>]*>/gu, " ")
    .replace(/&nbsp;/gu, " ")
    .replace(/&amp;/gu, "&")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'");
}

/** The values of the attributes of the page's own elements, leaving out comments, scripts and styles. */
export function attributeValues(html: string): string[] {
  const markup = html
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/giu, " ");
  return [...markup.matchAll(/<[a-z][^>]*>/giu)].flatMap(([tag]) =>
    [...(tag ?? "").matchAll(/\s[\w:.-]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)].map((match) => match[1] ?? match[2] ?? "")
  );
}

/** True when `name` stands alone in `text`: `notes` is not shown by `notes_archive` or `footnotes`. */
export function namesWord(text: string, name: string): boolean {
  const needle = name.toLowerCase();
  if (needle === "") {
    return false;
  }
  const word = /[a-z0-9_]/u;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
    const before = text[at - 1];
    const after = text[at + needle.length];
    if ((before === undefined || !word.test(before)) && (after === undefined || !word.test(after))) {
      return true;
    }
  }
  return false;
}

/**
 * The handle a client is served for a cast instance (Core 1429, 2183), read from the grant the product itself issued:
 * a stream the suite selected with exactly one instance whose issued detail lists exactly one handle names that
 * instance. The streams are read from the detail's `grant` member (Core) or from the detail itself. Nothing is matched by position, so a selection of several instances, or two streams that disagree on the
 * handle of one instance, leaves that instance without an entry and the cases fall back to the cast's own handle.
 */
/** The accounts a preset request's owner picked, as a selection, so the grant's handle for each is read from the issued grant. */
export const pickedSelection = (picks: readonly InstancePick[] = []): readonly ResourceStreamSelection[] =>
  picks.map(({ stream, instance }) => ({ name: stream, fields: [], instanceIds: [instance] }));

export function grantedHandles(
  selection: readonly ResourceStreamSelection[],
  issuedDetails: readonly unknown[]
): Readonly<Record<string, string>> | undefined {
  const found = new Map<string, string | null>();
  for (const chosen of selection) {
    const [castInstance] = chosen.instanceIds;
    if (chosen.instanceIds.length !== 1 || castInstance === undefined) {
      continue;
    }
    for (const detail of issuedDetails) {
      // Core 2001: a token response element is `{ type, grant }` and the grant holds the streams; an element that carries
      // `streams` itself is the grant's own shape.
      const granted = object(detail).grant;
      const streams = object(granted).streams ?? object(detail).streams;
      for (const stream of Array.isArray(streams) ? streams : []) {
        const listed = object(stream);
        const ids = Array.isArray(listed.instance_ids) ? listed.instance_ids : [];
        const [handle] = ids;
        if (listed.name !== chosen.name || ids.length !== 1 || typeof handle !== "string" || handle === "") {
          continue;
        }
        const before = found.get(castInstance);
        found.set(castInstance, before === undefined || before === handle ? handle : null);
      }
    }
  }
  const named = [...found].filter((entry): entry is [string, string] => entry[1] !== null);
  return named.length === 0 ? undefined : Object.fromEntries(named);
}

/**
 * The handle of each instance of the streams that were granted with several. A handle `learn` gives counts only when the
 * grant lists it; the last instance of a stream has the one handle that is left. Nothing is matched by position.
 */
export async function fanInHandles(
  selection: readonly ResourceStreamSelection[],
  grant: Pick<ResourceGrant, "issuedGrant">,
  learn: (stream: ResourceStreamSelection, instance: string) => Promise<string | undefined>
): Promise<Readonly<Record<string, string>>> {
  const rows = object(grant.issuedGrant).streams;
  const found: Record<string, string> = {};
  for (const stream of selection) {
    const row = (Array.isArray(rows) ? rows : []).map(object).find(({ name }) => name === stream.name);
    const listed = Array.isArray(row?.instance_ids) ? row.instance_ids.filter((id): id is string => typeof id === "string") : [];
    if (stream.instanceIds.length < 2 || listed.length !== stream.instanceIds.length || stream.instanceIds.every((id) => listed.includes(id))) {
      continue;
    }
    const left = new Set(listed);
    const mine: Record<string, string> = {};
    for (const [at, instance] of stream.instanceIds.entries()) {
      const last = at === stream.instanceIds.length - 1 && left.size === 1;
      // biome-ignore lint/performance/noAwaitInLoops: one owner approves one request at a time.
      const handle = last ? [...left][0] : (found[instance] ?? (await learn(stream, instance)));
      if (handle === undefined || !left.delete(handle)) {
        break;
      }
      mine[instance] = handle;
    }
    if (left.size === 0) Object.assign(found, mine);
  }
  return found;
}

/** Evaluate the page just before the final approval action, never the first screen. */
export function finalConsentProblem(
  decided: FinalDecisionPage, streams: readonly string[], sourceId: string, alias: string,
): string | undefined {
  const page = decided.visible.toLowerCase();
  const labels = decided.boundLabels;
  if (streams.some((name) => labels !== undefined ? !labels.includes(name) : !namesWord(page, name))) {
    return "The final decision page did not show a label for every requested stream.";
  }
  const bound = new Set(attributeValues(decided.html).map((value) => value.toLowerCase()));
  return namesWord(page, sourceId) || namesWord(page, alias) || bound.has(sourceId.toLowerCase()) || bound.has(alias.toLowerCase())
    ? undefined : "The final decision page did not identify the requested source.";
}
