// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite acts as an ordinary client app and gets an owner's approval itself (adapter contract: slots `clients` and
// `owner-review`, form `page`). It starts an authorization request, plays the owner on the product's own sign-in and
// approval pages in a browser, receives the redirect on its own loopback listener, and redeems the code at the token
// endpoint. The product supplies only the client's registration, the pages' controls and the credentials by reference.
// There is no approval shortcut inside the product, and a product whose pages cannot be driven gets "not run", never
// a verdict.

import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type BrowserPage, HeadlessBrowser } from "../browser/cdp-browser.ts";
import { type OwnerDecision, type OwnerOutcome, playOwner, signInOwner } from "../browser/owner-pages.ts";
import { stop } from "../case-stop.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import { request } from "../http.ts";
import { baseValues, type KitRun, routeContext, secretOf } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";

const PURPOSE_EXPORT = "https://pdpp.dev/purpose/export";
const FORM = "application/x-www-form-urlencoded";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export class AuthorizationJourney {
  private browser: HeadlessBrowser | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly arrivals: Map<string, URLSearchParams>;
  /** Every arrival at the suite's callback, in order: a case that cannot know the request's state reads the newest. */
  private readonly arrivalLog: URLSearchParams[];
  private readonly listener: Server;
  private readonly run: KitRun;
  private readonly clientId: string;
  private readonly authorizeUrl: string;
  private readonly tokenUrl: string;
  private readonly discoveryUrl: string;
  private signedIn: Promise<{ readonly cookie: string; readonly origin: string } | undefined> | undefined;

  private constructor(init: {
    arrivalLog: URLSearchParams[];
    arrivals: Map<string, URLSearchParams>;
    authorizeUrl: string;
    clientId: string;
    listener: Server;
    discoveryUrl: string;
    run: KitRun;
    tokenUrl: string;
  }) {
    this.discoveryUrl = init.discoveryUrl;
    this.run = init.run;
    this.arrivals = init.arrivals;
    this.arrivalLog = init.arrivalLog;
    this.clientId = init.clientId;
    this.listener = init.listener;
    this.authorizeUrl = init.authorizeUrl;
    this.tokenUrl = init.tokenUrl;
  }

  /** Open the suite's loopback listener, read the authorization server's metadata and register the suite's client. */
  static async open(run: KitRun): Promise<AuthorizationJourney> {
    const arrivals = new Map<string, URLSearchParams>();
    const arrivalLog: URLSearchParams[] = [];
    const authorizationServer = run.bases.as;
    const { routes = {}, clients = [], addresses = {}, authorizationEntry } = run.parameters;
    if (authorizationServer === undefined || run.parameters.pages === undefined) {
      throw stop.control("owner-review", "The product's authorization server address and its page tasks");
    }
    if (authorizationEntry !== undefined && authorizationEntry.flow !== "authorization-code") {
      throw stop.control("owner-review", `An authorization entry the suite can start (${authorizationEntry.flow} is not built yet)`);
    }
    const listener = createServer((incoming, outgoing) => {
      const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
      const state = url.searchParams.get("state");
      if (state !== null) {
        arrivals.set(state, url.searchParams);
      }
      if (url.pathname === "/callback") {
        arrivalLog.push(url.searchParams);
      }
      outgoing.writeHead(200, { "content-type": "text/plain" }).end("PDPP conformance client: authorization received.");
    });
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    });
    const origin = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
    try {
      const discovery = addresses.authorizationServerDiscovery?.replace("{as}", authorizationServer) ??
        `${authorizationServer.replace(/\/$/u, "")}/.well-known/oauth-authorization-server`;
      const metadata = await request(discovery, "");
      const document = object(metadata.json);
      const authorizeUrl = text(document.authorization_endpoint);
      const tokenUrl = text(document.token_endpoint);
      if (metadata.status !== 200 || !authorizeUrl || !tokenUrl) {
        throw new ProductAnswer("authorizationServerMetadata", { status: metadata.status });
      }
      const client = clients.find(({ name }) => name === "client");
      let clientId = client?.clientId;
      if (client?.registration === "route") {
        const register = routes.clientRegister;
        if (!register) {
          throw stop.control("clients.client", "The route that registers the suite's client app");
        }
        const registered = await callRoute(
          register,
          { ...baseValues(run), client: { name: "PDPP conformance client" }, peer: { client: origin } },
          routeContext(run)
        );
        if (registered.reply.status < 200 || registered.reply.status >= 300) {
          throw new ProductAnswer("clientRegister", { status: registered.reply.status, body: registered.reply.json });
        }
        clientId = text(registered.returned.clientId);
      }
      if (clientId === undefined) {
        throw stop.control("clients.client", "A registered client id for the suite's client app");
      }
      return new AuthorizationJourney({ arrivalLog, arrivals, authorizeUrl, clientId, discoveryUrl: discovery, listener, run, tokenUrl });
    } catch (error) {
      listener.close();
      throw error;
    }
  }

  /**
   * The owner's signed-in session, from the product's own sign-in page, when the run names one (`addresses.ownerSignIn`).
   * Undefined when the product's owner routes take the bearer alone.
   */
  ownerSession(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    this.signedIn ??= this.signInOwnerPage();
    return this.signedIn;
  }

  private async signInOwnerPage(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    const { run } = this;
    const entry = run.parameters.addresses?.ownerSignIn;
    const authorizationServer = run.bases.as;
    if (entry === undefined || authorizationServer === undefined) {
      return;
    }
    const owner = run.parameters.identities?.owner;
    const startUrl = entry.replace("{as}", authorizationServer);
    const signIn = this.queue.then(async () => {
      const page = await this.page();
      const outcome = await signInOwner({
        page,
        script: run.parameters.pages ?? [],
        secrets: run.secrets,
        startUrl,
        values: { ...run.bases, "actor.login": owner?.login ?? "", "actor.secret": secretOf(owner?.secret, run.secrets) ?? "" },
      });
      if (!outcome.signedIn) {
        throw stop.control("identities.owner", `The owner could not sign in on the product's own page: ${outcome.reason ?? "the page did not move on"}`);
      }
      return { cookie: await page.cookieHeader(startUrl), origin: new URL(startUrl).origin };
    });
    this.queue = signIn.catch(() => undefined);
    return signIn;
  }

  /** Where the product's authorization server publishes its RFC 8414 metadata, as the product's parameters name it. */
  metadataUrl(): string {
    return this.discoveryUrl;
  }

  /** The address the owner's browser is sent to for an authorization request. */
  authorizationEndpoint(): string {
    return this.authorizeUrl;
  }

  /** The owner's signed-in session (opened once, kept for the run). */
  signedInOwner(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    return this.ownerSession();
  }

  /** The client the suite registered, and the address on its own listener that the product sends the owner back to. */
  client(): { readonly id: string; readonly redirectUri: string } {
    return { id: this.clientId, redirectUri: `http://127.0.0.1:${(this.listener.address() as AddressInfo).port}/callback` };
  }

  /**
   * Take the owner to a request the suite already sent (the product's own reply named where the owner goes next):
   * sign in and open the product's review page, then stop before any decision. One owner at a time.
   */
  openReview(location: string): Promise<{ readonly outcome: OwnerOutcome; readonly arrivedBefore: number }> {
    const next = this.queue.then(async () => {
      const arrivedBefore = this.arrivalLog.length;
      const outcome = await this.playOwnerOn(location, "none", arrivedBefore);
      return { outcome, arrivedBefore };
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Decide on the page `openReview` stopped at. The product's redirect to the client is what the suite's listener received. */
  decide(decision: OwnerDecision, arrivedBefore: number): Promise<{ readonly outcome: OwnerOutcome; readonly arrival?: URLSearchParams }> {
    const next = this.queue.then(async () => {
      const outcome = await this.playOwnerOn(undefined, decision, arrivedBefore);
      return { outcome, ...(this.arrivalLog.length > arrivedBefore && { arrival: this.arrivalLog[this.arrivalLog.length - 1] as URLSearchParams }) };
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async playOwnerOn(startUrl: string | undefined, decision: OwnerDecision | "none", arrivedBefore: number): Promise<OwnerOutcome> {
    const owner = this.run.parameters.identities?.owner;
    return playOwner({
      decision,
      page: await this.page(),
      returned: () => this.arrivalLog.length > arrivedBefore,
      script: this.run.parameters.pages ?? [],
      secrets: this.run.secrets,
      ...(startUrl !== undefined && { startUrl }),
      values: {
        ...this.run.bases,
        "actor.login": owner?.login ?? "",
        "actor.secret": secretOf(owner?.secret, this.run.secrets) ?? "",
      },
    });
  }

  /** What the product last sent the owner back to the client with, as the suite's listener received it. */
  lastArrival(): URLSearchParams | undefined {
    return this.arrivalLog.at(-1);
  }

  /** The OAuth error the product's page is showing in the browser, when it shows one (see `refusalShown`). */
  async shownRefusal(): Promise<Record<string, unknown> | undefined> {
    return this.refusalShown();
  }

  /** Get one grant by ordinary authorization: the owner approves on the product's own pages. */
  grant(
    selection: readonly ResourceStreamSelection[],
    options: { readonly decision?: OwnerDecision; readonly sourceId: string }
  ): Promise<ResourceGrant> {
    // One browser, one owner at a time: requests are played in order.
    const next = this.queue.then(() => this.authorize(selection, options));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async page(): Promise<BrowserPage> {
    this.browser ??= await HeadlessBrowser.launch();
    return this.browser.page;
  }

  private async authorize(
    selection: readonly ResourceStreamSelection[],
    options: { readonly decision?: OwnerDecision; readonly sourceId: string }
  ): Promise<ResourceGrant> {
    const { run } = this;
    const origin = `http://127.0.0.1:${(this.listener.address() as AddressInfo).port}`;
    const state = randomBytes(12).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const details = [
      {
        type: DATA_ACCESS,
        purpose_code: PURPOSE_EXPORT,
        access_mode: "continuous",
        source: { id: options.sourceId },
        streams: selection.map((stream) => ({
          name: stream.name,
          fields: stream.fields,
          ...(stream.instanceIds.length > 0 && { instance_ids: stream.instanceIds }),
          ...(stream.resources && { resources: stream.resources }),
          ...(stream.timeRange && { time_range: stream.timeRange }),
        })),
      },
    ];
    const parameters = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: `${origin}/callback`,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      authorization_details: JSON.stringify(details),
      ...run.parameters.authorizationEntry?.parameters,
    });
    const owner = run.parameters.identities?.owner;
    const outcome = await playOwner({
      decision: options.decision ?? "approve",
      page: await this.page(),
      returned: () => this.arrivals.has(state),
      script: run.parameters.pages ?? [],
      secrets: run.secrets,
      startUrl: `${this.authorizeUrl}?${parameters}`,
      values: {
        ...run.bases,
        "actor.login": owner?.login ?? "",
        "actor.secret": secretOf(owner?.secret, run.secrets) ?? "",
      },
    });
    const arrival = this.arrivals.get(state);
    this.arrivals.delete(state);
    if (outcome.kind !== "returned" || arrival === undefined) {
      // A product that refuses the request itself answers with an OAuth error, not a page the owner can act on.
      // That is the product's answer to the request, which the suite judges; it is not a failure of the owner's pages.
      const refusal = await this.refusalShown();
      if (refusal !== undefined) {
        throw new ProductAnswer("issueGrant", { status: 400, body: refusal });
      }
      const reason = outcome.kind === "stuck" ? outcome.reason : "The owner was never sent back to the client";
      throw stop.control("owner-review", `The product's own pages did not take the owner's decision: ${reason}`);
    }
    const code = arrival.get("code");
    if (code === null) {
      throw stop.control(
        "owner-review",
        `The product sent the owner back with ${arrival.get("error") ?? "no code"}, not an authorization code`
      );
    }
    const issued = await request(this.tokenUrl, "", {
      method: "POST",
      headers: { "content-type": FORM },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: `${origin}/callback`,
        client_id: this.clientId,
        code_verifier: verifier,
      }).toString(),
    });
    const body = object(issued.json);
    const token = text(body.access_token);
    const grantId = text(body.grant_id);
    if (issued.status !== 200 || !(token && grantId)) {
      throw new ProductAnswer("issueGrant", { status: issued.status, body: issued.json });
    }
    // Core returns the complete grant as the `grant` member of an authorization detail. A product that returns
    // something else leaves no issued grant, and the cases that read it say so.
    const issuedDetails = Array.isArray(body.authorization_details) ? body.authorization_details : [];
    const issuedGrant = issuedDetails.map((detail) => object(detail).grant).find((grant) => Object.keys(object(grant)).length > 0);
    return { grantId, token, issuanceCapture: issued, ...(issuedGrant !== undefined && { issuedGrant }) };
  }

  /** The OAuth error the product's authorization endpoint is showing in the browser, when it shows one. */
  private async refusalShown(): Promise<Record<string, unknown> | undefined> {
    const page = await this.page();
    const text = await page.evaluate<string>("document.body ? document.body.innerText : ''").catch(() => "");
    try {
      const shown = object(JSON.parse(text));
      return typeof shown.error === "string" ? shown : undefined;
    } catch {
      return undefined;
    }
  }

  async close(): Promise<void> {
    await this.browser?.close();
    this.browser = undefined;
    this.listener.closeAllConnections();
    await new Promise<void>((resolve) => this.listener.close(() => resolve()));
  }
}
