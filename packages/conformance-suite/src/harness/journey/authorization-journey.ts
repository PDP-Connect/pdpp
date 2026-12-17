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
import { type OwnerDecision, type OwnerOutcome, type PageCapture, playOwner } from "../browser/owner-pages.ts";
import { signOwnerIn } from "../browser/owner-sign-in.ts";
import { installOwnerSigner } from "../browser/owner-signer.ts";
// flip:pages — the owner's page session, presented before the owner is taken to a request.
import { ownerPageInputs, presentOwnerSession } from "../browser/flip-pages-owner-browser.ts";
import { stop } from "../case-stop.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import { type PdppResponse, request } from "../http.ts";
import { baseValues, declaredOrigins, type KitClient, type KitRun, routeContext, secretOf, validateKit } from "../kit/kit-config.ts";
import { callRoute, declaredAddress, declaredEndpoint, kitFault } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";
import { approveByApi } from "./api-approval.ts";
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

/** A review `openReview` left open for the owner's decision, and how many redirects had come back before it. */
export interface OpenedReview {
  readonly outcome: OwnerOutcome;
  readonly arrivedBefore: number;
}

type ClientName = KitClient["name"];
type Registration = {
  readonly id: string;
  readonly redirectUri: string;
  readonly secret?: string;
  readonly registeredName?: string;
};

export class AuthorizationJourney {
  private browser: HeadlessBrowser | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly arrivals: Map<string, URLSearchParams>;
  /** Every arrival at the suite's callback, in order: a case that cannot know the request's state reads the newest. */
  private readonly arrivalLog: URL[];
  private signedIn: Promise<{ readonly cookie: string; readonly origin: string } | undefined> | undefined;
  private readonly listener: Server;
  private readonly run: KitRun;
  private readonly registrations: ReadonlyMap<ClientName, Registration>;
  private readonly authorizeUrl: string;
  private readonly tokenUrl: string;
  private readonly introspectionUrl: string | undefined;
  private readonly discoveryUrl: string;
  // flip:hosted
  private readonly hosted: HostedClients | undefined;

  private constructor(init: {
    arrivalLog: URL[];
    arrivals: Map<string, URLSearchParams>;
    authorizeUrl: string;
    discoveryUrl: string;
    registrations: ReadonlyMap<ClientName, Registration>;
    listener: Server;
    run: KitRun;
    tokenUrl: string;
    introspectionUrl: string | undefined;
    hosted?: HostedClients | undefined;
  }) {
    this.run = init.run;
    this.arrivals = init.arrivals;
    this.arrivalLog = init.arrivalLog;
    this.discoveryUrl = init.discoveryUrl;
    this.registrations = init.registrations;
    this.introspectionUrl = init.introspectionUrl;
    this.listener = init.listener;
    this.authorizeUrl = init.authorizeUrl;
    this.tokenUrl = init.tokenUrl;
    this.hosted = init.hosted;
  }

  /** Open the suite's loopback listener, read the authorization server's metadata and register the suite's client. */
  static async open(run: KitRun): Promise<AuthorizationJourney> {
    validateKit(run);
    const arrivals = new Map<string, URLSearchParams>();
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
    if (clients.some(({ callbackHost }) => callbackHost) && run.clientCallbackPort === undefined) {
      throw stop.control("clients.callback", "A callback port allocated to the suite before the client registrations are installed");
    }
    const listener = createServer((incoming, outgoing) => {
      const port = (listener.address() as AddressInfo).port;
      const host = incoming.headers.host;
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
        outgoing.writeHead(400).end();
        return;
      }
      const url = new URL(`http://${host}${incoming.url ?? "/"}`);
      if (url.pathname === "/callback") {
        const state = url.searchParams.get("state");
        if (state !== null) arrivals.set(state, url.searchParams);
        arrivalLog.push(url);
      }
      outgoing.writeHead(200, { "content-type": "text/plain" }).end("Conformance suite client: authorization received.");
    });
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(run.clientCallbackPort ?? 0, "127.0.0.1", resolve);
    });
    const port = (listener.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;
    let hosted: HostedClients | undefined;
    try {
      const origins = declaredOrigins(run);
      // Adapter contract /3 section 1.6: discovery is read at the RFC 8414 well-known path under the issuer; a kit names
      // no discovery address.
      const discovery = declaredAddress(`${authorizationServer.replace(/\/$/u, "")}/.well-known/oauth-authorization-server`, origins, "authorization server discovery address");
      // A product whose owner approves by its own routes names its endpoints in those routes, not in a metadata document.
      let authorizeUrl = "";
      let tokenUrl = "";
      let introspectionUrl: string | undefined;
      // The suite reads the well-known metadata in every flow. In the page flow it must be there. A product that approves
      // by its own routes need not publish it: when it answers no document, no metadata was observed and nothing below
      // pretends it was (rule K-d). A document it does publish is judged as in the page flow, the endpoints then optional.
      const metadata = await request(discovery, "");
      const observed = !byApi || (metadata.status === 200 && Object.keys(object(metadata.json)).length > 0);
      if (observed) {
        const document = object(metadata.json);
        authorizeUrl = text(document.authorization_endpoint) ?? "";
        tokenUrl = text(document.token_endpoint) ?? "";
        if (run.parameters.introspectionAuth === "owner") introspectionUrl = text(document.introspection_endpoint);
        if (metadata.status !== 200 || (!byApi && !(authorizeUrl && tokenUrl))) {
          throw new ProductAnswer("authorizationServerMetadata", { status: metadata.status });
        }
        // The product's discovery document is the product's own, but the suite sends the owner and the client's code
        // only to origins the kit declared for this product.
        if (authorizeUrl) declaredEndpoint(authorizeUrl, origins, "authorization endpoint named by the product's discovery document");
        if (tokenUrl) declaredEndpoint(tokenUrl, origins, "token endpoint named by the product's discovery document");
      }
      hosted = await registerMetadataClients(run, `${origin}/callback`);
      const registrations = new Map<ClientName, Registration>();
      for (const client of clients) {
        const clientOrigin = client.callbackHost === undefined ? origin : `http://${client.callbackHost}:${port}`;
        const redirectUri = `${clientOrigin}/callback`;
        let id = client.clientId;
        let secret = secretOf(client.secret, run.secrets);
        if (client.registration === "route") {
          const register = routes.clientRegister;
          if (!register) throw stop.control(`clients.${client.name}`, "The route that registers the suite's client app");
          const registered = await callRoute(register, {
            ...baseValues(run),
            client: { name: client.name === "client" ? "Conformance suite client" : `Conformance suite ${client.name}`, redirectUri },
            peer: { client: clientOrigin },
          }, routeContext(run));
          if (registered.reply.status < 200 || registered.reply.status >= 300) {
            throw new ProductAnswer("clientRegister", { status: registered.reply.status, body: registered.reply.json });
          }
          id = text(registered.returned.clientId);
          if (client.type === "confidential") secret = text(registered.returned.clientSecret);
        } else if (client.registration === "metadata-document") {
          id = hosted?.byName.get(client.name)?.clientId;
        }
        if (id === undefined || (client.type === "confidential" && secret === undefined)) continue;
        if ([...registrations.values()].some((entry) => entry.id === id)) {
          throw kitFault("clients", "client registrations must resolve to distinct client IDs.");
        }
        registrations.set(client.name, {
          id,
          redirectUri,
          ...(client.type === "confidential" && secret !== undefined && { secret }),
          ...(client.registeredName && { registeredName: client.registeredName }),
        });
      }
      if (!registrations.has("client")) throw stop.control("clients.client", "A registered client id for the suite's client app");
      return new AuthorizationJourney({ arrivalLog, arrivals, authorizeUrl, registrations, hosted, discoveryUrl: observed ? discovery : "", listener, run, tokenUrl, introspectionUrl });
    } catch (error) {
      listener.close();
      await hosted?.close();
      throw error;
    }
  }

  /**
   * The owner's signed-in session, from the product's own sign-in page, when the run names one (`addresses.signIn`), or
   * the kit's page session (`identities.owner.pageSession`). Undefined when the product's owner routes take the bearer alone.
   */
  ownerSession(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    // Once per run: a second sign-in finds the browser already signed in and its sign-in page with nothing left to ask.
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
    const signIn = this.queue.then(async () => {
      const page = await this.page();
      const result = await signOwnerIn({
        address,
        identity: owner,
        origins,
        page,
        script: run.parameters.pages ?? [],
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
    });
    this.queue = signIn.catch(() => undefined);
    return signIn;
  }

  /** Where the product's authorization server publishes its RFC 8414 metadata, as the product's parameters name it. */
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

  /** The owner's signed-in session (opened once, kept for the run). */
  signedInOwner(): Promise<{ readonly cookie: string; readonly origin: string } | undefined> {
    return this.ownerSession();
  }

  /** The primary client and its callback address. */
  client(): { readonly id: string; readonly redirectUri: string } {
    return this.namedClient("client") as NonNullable<ReturnType<AuthorizationJourney["namedClient"]>>;
  }

  namedClient(name: ClientName): Omit<Registration, "secret"> | undefined {
    const entry = this.registrations.get(name);
    if (!entry) return undefined;
    const { secret: _secret, ...client } = entry;
    return client;
  }

  tokenClient(confidential: boolean) {
    const name = confidential ? "confidential" : "client";
    const client = this.namedClient(name);
    if (!client) return undefined;
    const secret = this.registrations.get(name)?.secret;
    if (!secret) return { ...client, authentication: "public" as const };
    // OAuth Basic encodes both components using the form encoding before base64.
    const encode = (value: string) => new URLSearchParams({ value }).toString().slice("value=".length);
    return { ...client, authentication: "confidential" as const, headers: {
      authorization: `Basic ${Buffer.from(`${encode(client.id)}:${encode(secret)}`).toString("base64")}`,
    } };
  }

  hasOwnerIntrospection(): boolean {
    return this.introspectionUrl !== undefined;
  }

  async introspect(token: string, credential: () => Promise<string | undefined>): Promise<PdppResponse> {
    if (this.introspectionUrl === undefined) throw stop.control("introspection", "An introspection endpoint advertised by the authorization server");
    const endpoint = declaredEndpoint(this.introspectionUrl, declaredOrigins(this.run), "introspection endpoint named by the product's discovery document");
    const owner = await credential();
    if (!owner) throw stop.control("introspection", "A credential the authorization server accepts for token introspection");
    return request(endpoint, "", {
      method: "POST",
      token: owner,
      headers: { "content-type": FORM },
      body: new URLSearchParams({ token }).toString(),
    });
  }

  /**
   * Take the owner to a request the suite already sent (the product's own reply named where the owner goes next):
   * sign in and open the product's review page, then stop before any decision. One owner at a time.
   */
  openReview(location: string): Promise<OpenedReview> {
    const next = this.queue.then(async () => {
      const arrivedBefore = this.arrivalLog.length;
      const outcome = await this.playOwnerOn(declaredAddress(location, declaredOrigins(this.run), "owner review address"), "none", arrivedBefore);
      return { outcome, arrivedBefore };
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * Decide on the page `openReview` stopped at. The product's redirect to the client is what the suite's listener received.
   * The owner has one tab: when another request's review was opened on it since, the owner goes back to this request's
   * review page first, so the decision and the redirect that answers it belong to this request.
   */
  decideOpenReview(decision: OwnerDecision, opened: OpenedReview): Promise<{ readonly outcome: OwnerOutcome; readonly arrival?: URLSearchParams }> {
    const next = this.queue.then(async () => {
      const reviewUrl = opened.outcome.kind === "awaiting-decision" ? opened.outcome.url : undefined;
      const page = await this.ownerPage();
      let here = "";
      try {
        here = await page.url();
      } catch {
        // A page that cannot say where it is is treated as elsewhere: the owner goes back to the review.
      }
      // Redirects that came back since the review was opened answered other requests, not this one.
      const arrivedBefore = this.arrivalLog.length;
      const outcome = await this.playOwnerOn(reviewUrl !== undefined && here !== reviewUrl ? reviewUrl : undefined, decision, arrivedBefore);
      return { outcome, ...(this.arrivalLog.length > arrivedBefore && { arrival: this.lastArrival() as URLSearchParams }) };
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async playOwnerOn(startUrl: string | undefined, decision: OwnerDecision | "none", arrivedBefore: number): Promise<OwnerOutcome> {
    const owner = this.run.parameters.identities?.owner;
    return await this.asOwner((page) => playOwner({
      decision,
      origins: declaredOrigins(this.run),
      page,
      returned: () => this.arrivalLog.length > arrivedBefore,
      script: this.run.parameters.pages ?? [],
      secrets: this.run.secrets,
      ...(startUrl !== undefined && { startUrl }),
      values: {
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

  lastCallback(): string | undefined {
    return this.arrivalLog.at(-1)?.href;
  }

  /**
   * The addresses the owner's page fetched since it last loaded, oldest first (the browser's resource timing). A product
   * whose page reads its review from a route with the session in the path names the session only here (flip:auth).
   */
  async pageAddresses(): Promise<readonly string[]> {
    const page = await this.page();
    return await page.evaluate<string[]>("performance.getEntriesByType('resource').map((entry) => entry.name)").catch(() => []);
  }

  /** The OAuth error the product's page is showing in the browser, when it shows one. */
  async shownRefusal(): Promise<Record<string, unknown> | undefined> {
    return this.refusalShown();
  }

  /**
   * Get one grant by ordinary authorization: the owner approves on the product's own pages. A product that answers the
   * approved request with an error is a product answer (`issueGrant`), never a missing grant of the suite's own making.
   */
  async grant(
    selection: readonly ResourceStreamSelection[],
    options: { readonly sourceId: string }
  ): Promise<ResourceGrant> {
    const decided = await this.decide(selection, { ...options, decision: "approve" });
    if (decided.kind === "refused") {
      throw new ProductAnswer("issueGrant", {
        status: 302,
        body: { error: decided.error, ...(decided.description && { error_description: decided.description }) },
      });
    }
    return decided.grant;
  }

  /**
   * Take one decision on one request. A deny that ends in an error redirect is the owner's decision taking effect; an
   * approve that ends in an error redirect is the product refusing a request the owner approved. Both come back as
   * `refused` with the error the product sent, and the caller says which one it expected.
   */
  decide(
    selection: readonly ResourceStreamSelection[],
    options: { readonly decision?: OwnerDecision; readonly sourceId: string }
  ): Promise<{ readonly kind: "granted"; readonly grant: ResourceGrant } | { readonly kind: "refused"; readonly error: string; readonly description?: string }> {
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
    options: { readonly decision?: OwnerDecision; readonly sourceId: string }
  ): Promise<{ readonly kind: "granted"; readonly grant: ResourceGrant } | { readonly kind: "refused"; readonly error: string; readonly description?: string }> {
    const { run } = this;
    const { id, redirectUri } = this.client();
    if (run.parameters.authorizationEntry?.flow === "api-approval") {
      return approveByApi(selection, {
        clientId: id,
        decision: options.decision ?? "approve",
        redirectUri,
        run,
        session: await this.ownerSession(),
        sourceId: options.sourceId,
        handlesOf: grantedHandles,
      });
    }
    const state = randomBytes(12).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const details = [
      {
        type: DATA_ACCESS,
        purpose_code: PURPOSE_EXPORT,
        access_mode: "continuous",
        // The product knows the source by the kit's alias for the suite's fixture source, so the request names that.
        source: { id: run.parameters.sourceAliases?.[options.sourceId] ?? options.sourceId },
        streams: selection.map((stream) => ({
          name: stream.name,
          fields: stream.fields,
          ...(stream.instanceIds.length > 0 && { instance_ids: stream.instanceIds }),
          ...(stream.resources && { resources: stream.resources }),
          ...(stream.timeRange && { time_range: stream.timeRange }),
        })),
      },
    ];
    // The kit's own entry parameters go first and the suite's go last: the request the owner is asked about is the one
    // the case set. `validateKit` already refused a kit that names a reserved parameter.
    const parameters = new URLSearchParams({
      ...run.parameters.authorizationEntry?.parameters,
      client_id: id,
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
            clientId: id,
            codeChallenge: parameters.get("code_challenge") ?? "",
            redirectUri,
            run,
            state,
          })
        : `${this.authorizeUrl}?${parameters}`;
    const outcome = await this.asOwner((page) => playOwner({
      decision,
      origins: declaredOrigins(run),
      page,
      returned: () => this.arrivals.has(state),
      script: run.parameters.pages ?? [],
      secrets: run.secrets,
      startUrl,
      values: {
        ...run.bases,
        request: new URL(startUrl).origin,
        "actor.login": owner?.login ?? "",
        "actor.secret": secretOf(owner?.secret, run.secrets) ?? "",
      },
    }));
    const arrival = this.arrivals.get(state);
    this.arrivals.delete(state);
    if (outcome.kind !== "returned" || arrival === undefined) {
      // A product that refuses the request itself answers with an OAuth error, not a page the owner can act on.
      // That is the product's answer to the request, which the suite judges; it is not a failure of the owner's pages.
      const refusal = await this.refusalShown();
      if (refusal !== undefined) {
        throw new ProductAnswer("issueGrant", { status: 400, body: refusal });
      }
      // Otherwise the kit's page tasks did not take the decision on the product's own pages: an arrangement fault.
      const reason = outcome.kind === "stuck" ? outcome.reason : "The owner was never sent back to the client";
      throw kitFault("pages", `page tasks did not take the owner's decision on the product's own pages: ${reason} (browser ended on ${outcome.finalOrigin}).`);
    }
    const error = arrival.get("error");
    const code = arrival.get("code");
    if (error !== null || code === null) {
      // The product sent the owner back with an error. After a deny that is the decision taking effect; after an
      // approve it is the product refusing. The caller knows which it asked for.
      return { kind: "refused", error: error ?? "no_code", ...(arrival.get("error_description") && { description: arrival.get("error_description") as string }) };
    }
    const shown = this.consentShows(outcome.captures, selection, options.sourceId);
    if (shown !== undefined) {
      throw kitFault("pages", `page tasks approved a page that does not show what the case asked for: ${shown}`);
    }
    const issued = await request(this.tokenUrl, "", {
      method: "POST",
      headers: { "content-type": FORM, ...this.tokenClient(false)?.headers },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: id,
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
    const handles = grantedHandles(selection, issuedDetails);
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

  /**
   * The consent page the owner decided on must show each stream the case asked for. A page that does not is one the
   * suite cannot tell the decision on, so the approval is not used. Returns what was missing, or undefined.
   */
  private consentShows(captures: readonly PageCapture[], selection: readonly ResourceStreamSelection[], sourceId: string): string | undefined {
    const decided = captures.find(({ phase, task }) => phase === "before" && (task === "approve" || task === "deny"));
    if (decided === undefined) {
      return "no capture of the consent page was taken";
    }
    const page = visibleText(decided.html).toLowerCase();
    const missing = selection.map(({ name }) => name).filter((name) => !namesWord(page, name));
    const alias = this.run.parameters.sourceAliases?.[sourceId] ?? sourceId;
    if (missing.length > 0) {
      return `the page does not name the stream${missing.length > 1 ? "s" : ""} ${missing.join(", ")}`;
    }
    // A product often shows the source by a display name the suite cannot know, and binds the decision to the source
    // itself in an attribute of its own markup (`data-source-id`). That binding counts; a script, a comment or text that
    // merely contains the name does not.
    const bound = new Set(attributeValues(decided.html).map((value) => value.toLowerCase()));
    const named = namesWord(page, sourceId) || namesWord(page, alias) || bound.has(sourceId.toLowerCase()) || bound.has(alias.toLowerCase());
    return named ? undefined : `the page names neither the source ${alias} nor its id`;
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
    await this.hosted?.close();
    this.listener.closeAllConnections();
    await new Promise<void>((resolve) => this.listener.close(() => resolve()));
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
 * instance. Nothing is matched by position, so a selection of several instances, or two streams that disagree on the
 * handle of one instance, leaves that instance without an entry and the cases fall back to the cast's own handle.
 */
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
      const streams = object(detail).streams;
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
