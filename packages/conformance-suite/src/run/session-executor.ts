// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The `session` executor: it judges a client product through the routes its parameters file binds (sign-in, authorize,
// read) with the suite's own authorization-server and resource-server peers standing where the contract puts them
// (`PDPP_PEER_<ROLE>_URL`). Every verdict is read from what a peer received, never from what the product says about itself.
//
// Cases here are small and decide only what a session through the contract's routes can show. The suite's 278 client records
// are decided by the in-process client target; moving them behind these routes is not done (docs/client-reference-target.md,
// "What the contract lacks").

import { type CoreClientFixture, startClientFixture } from "../harness/client-adapter.ts";
import { type IssuerFixture, SHARED_SOURCE_ID, startIssuerFixture, useLiveIssuer } from "../harness/client-issuer.ts";
import { details, grant, INSTANCE, ROW, SOURCE, STREAM } from "../tests/client-records.ts";
import { type ExecContext, type Executor, type ExecResult, type InstanceView, wanted } from "./executor.ts";
import { fill, type Values } from "./fill.ts";
import { guardedFetch, keepReturns, originOf } from "./origin.ts";
import type { ControlOutcome, RecordRow } from "./result-folder.ts";
import { fillSessionRoute, sessionCaseValues, sessionRegistrations } from "./session-values.ts";

const UNGRANTED = "other_stream";
const CALL_TIMEOUT_MS = 30_000;
/** A reply is read up to this many bytes. A product that sends more is stopped, not buffered. */
const MAX_BODY_BYTES = 1024 * 1024;

interface Route {
  readonly client?: string;
  readonly body?: unknown;
  readonly method: string;
  readonly returns?: Record<string, string>;
  readonly url: string;
}

const jsonPath = (value: unknown, path: string): unknown =>
  path
    .replace(/^\$\.?/u, "")
    .split(".")
    .filter(Boolean)
    .reduce<unknown>((at, key) => (at && typeof at === "object" ? (at as Values)[key] : undefined), value);

/** The text of a reply, at most `MAX_BODY_BYTES` of it; the rest is dropped and the reply is cancelled. */
async function boundedText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    return "";
  }
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.length;
      parts.push(Buffer.from(value));
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`a reply was longer than ${MAX_BODY_BYTES} bytes and was stopped`);
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  return Buffer.concat(parts).toString("utf8");
}

/** One user's session with the product, through the routes `parameters.json` binds. */
export class Session {
  /** A cookie goes back only to the origin that set it. */
  private readonly cookies = new Map<string, string>();
  /** Where a secret may be sent: the product's own listeners. A peer is a suite stand-in and is never given one. */
  private readonly listeners: string[];
  private readonly secretValues: string[];
  private readonly values: Values;
  private readonly routes: Record<string, Route>;
  /** The origins a request may go to: the instance's own listeners and the suite's peers. Nothing a product says adds to them. */
  private readonly allowed: string[];
  /** The suite's own authorization server: the one place an authorizeUrl may send the session. */
  private readonly authorizationServer: string | undefined;
  /** The client's registered redirect URIs: the only places the authorization server's redirect may be delivered. */
  private readonly redirectUris: readonly string[];
  /** Each step of carrying the product's authorization redirect through, in order, for the case log. */
  readonly authorizationLog: AuthorizationStep[] = [];

  constructor(context: ExecContext, instance: InstanceView, peers?: Peers, registrationValues: Values = {}, redirectUris: readonly string[] = []) {
    this.values = { ...instance.values, ...registrationValues };
    this.listeners = Object.entries(instance.values)
      .filter(([name]) => name.startsWith("PDPP_PORT_"))
      .map(([, port]) => `http://127.0.0.1:${String(port)}`);
    const peerEnv = peers ? {
      PDPP_PEER_AUTHORIZATION_SERVER_URL: peers.authorizationServer.url,
      PDPP_PEER_RESOURCE_SERVER_URL: peers.resourceServer.url,
    } : context.peerEnv;
    this.authorizationServer = peerEnv.PDPP_PEER_AUTHORIZATION_SERVER_URL;
    this.redirectUris = redirectUris;
    this.allowed = [...this.listeners, ...Object.values(peerEnv).map((url) => originOf(url))];
    this.secretValues = Object.values(instance.env).filter((value) => typeof value === "string" && value.length > 0);
    this.routes = (context.parameters.routes ?? {}) as Record<string, Route>;
    const identity = (context.parameters.identities as { appUser?: { login?: string; secret?: string } } | undefined)?.appUser;
    this.values["appUser.login"] = identity?.login ?? "";
    this.values["appUser.secret"] = fill(identity?.secret ?? "", this.values);
    if (typeof this.values["appUser.secret"] === "string" && this.values["appUser.secret"].length > 0) {
      this.secretValues.push(this.values["appUser.secret"]);
    }
    // Version 3 names the signing-in actor `{actor.login}` and `{actor.secret}` (section 6.3); version 2 `{appUser.*}`.
    this.values["actor.login"] = this.values["appUser.login"];
    this.values["actor.secret"] = this.values["appUser.secret"];
    const alias = Object.values((context.parameters.sourceAliases ?? {}) as Record<string, string>)[0];
    Object.assign(this.values, sessionCaseValues(peerEnv, {
      source: SOURCE, sourceAlias: alias ?? SOURCE, stream: STREAM, instance: INSTANCE,
    }));
  }

  async call(name: string, extra: Values = {}): Promise<{ readonly body: unknown; readonly status: number }> {
    const route = this.routes[name];
    if (!route) {
      throw new Error(`parameters.json binds no route ${name}`);
    }
    Object.assign(this.values, extra);
    const url = String(fillSessionRoute(name, route.url, this.values));
    const body = route.body ? fillSessionRoute(name, route.body, this.values) : undefined;
    const origin = originOf(url);
    // A credential goes to the product it belongs to, never to a stand-in or an address the contract did not name for it.
    if (body && !this.listeners.includes(origin) && this.secretValues.some((value) => JSON.stringify(body).includes(JSON.stringify(value).slice(1, -1)))) {
      throw new Error(`the route ${name} would send a credential to ${origin}, which is not one of the product's own listeners; refused`);
    }
    const cookie = this.cookies.get(origin);
    const response = await guardedFetch(
      url,
      {
        method: route.method,
        headers: { ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      this.allowed,
      CALL_TIMEOUT_MS
    );
    const setCookie = response.headers.get("set-cookie")?.split(";")[0];
    if (setCookie) {
      this.cookies.set(origin, setCookie);
    }
    const text = await boundedText(response);
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    // Only the names the contract lists are kept; a reply cannot move an address, a secret or a peer.
    Object.assign(this.values, keepReturns(parsed, route.returns, jsonPath));
    return { status: response.status, body: parsed };
  }

  /**
   * Sign in, ask the product to authorize, and, when its authorize route returned an authorizeUrl, carry that redirect
   * through before anything reads (`completeAuthorization`). Returns why the session stopped, or undefined when it may
   * read. A route that returns no authorizeUrl (null, or none named in its `returns`) keeps the session as it was: the
   * product says it holds its grant already.
   */
  async signInAndAuthorize(): Promise<string | undefined> {
    const signedIn = await this.call("signIn");
    if (signedIn.status !== 200) {
      return `sign-in answered ${signedIn.status}`;
    }
    // Only what this authorize call returns may start a redirect.
    this.values.authorizeUrl = undefined;
    const authorized = await this.call("appAuthorize");
    if (authorized.status !== 200) {
      return `authorize answered ${authorized.status}`;
    }
    const target = this.values.authorizeUrl;
    if (target === undefined || target === null) {
      return undefined;
    }
    if (await this.completeAuthorization(target)) {
      return undefined;
    }
    const stopped = this.authorizationLog.find((entry) => !entry.ok);
    return `the authorization redirect stopped at ${stopped?.step ?? "authorize-url"}: ${stopped?.detail ?? "no step was recorded"}`;
  }

  /**
   * Carry an authorization redirect through, recording each step in `authorizationLog` and stopping at the first that
   * fails. The authorizeUrl must be on the suite's own authorization server and nowhere else: reaching its authorize
   * endpoint is that server's owner approval (its review stands for the suite's owner, as on the reference client's
   * path), and it answers with a redirect that carries a code. The redirect is delivered only to one of the client's
   * registered redirect URIs on the product's own listeners; nothing else a reply names is followed.
   */
  private async completeAuthorization(target: unknown): Promise<boolean> {
    const note = (step: AuthorizationStep["step"], ok: boolean, detail: string) => {
      this.authorizationLog.push({ step, ok, detail });
      return ok;
    };
    if (typeof target !== "string" || target.length === 0) {
      return note("authorize-url", false, "the authorize route returned an authorizeUrl that is not a nonempty string");
    }
    if (!this.authorizationServer) {
      return note("authorize-url", false, "the run has no authorization server peer to approve the request on");
    }
    let server: string;
    let at: string;
    try {
      server = originOf(this.authorizationServer);
      at = originOf(target);
    } catch (error) {
      return note("authorize-url", false, (error as Error).message);
    }
    if (at !== server) {
      return note("authorize-url", false, `the authorizeUrl is at ${at}, not the suite's authorization server (${server}); refused, nothing was requested`);
    }
    note("authorize-url", true, `the authorizeUrl is on the suite's authorization server (${server})`);

    let approval: Response;
    try {
      approval = await guardedFetch(target, { method: "GET" }, [server], CALL_TIMEOUT_MS);
    } catch (error) {
      return note("owner-approval", false, `the suite's authorization server did not answer: ${(error as Error).message}`);
    }
    const said = await boundedText(approval).catch(() => "");
    const location = approval.headers.get("location");
    if (approval.status < 300 || approval.status > 399 || !location) {
      const refusal = errorOf(said);
      return note("owner-approval", false, `the suite's authorization server answered ${approval.status} without a redirect${refusal ? ` (${refusal})` : ""}`);
    }
    let callback: URL;
    try {
      callback = new URL(location, target);
    } catch {
      return note("owner-approval", false, "the suite's authorization server redirected to an address that is not a URL");
    }
    const refused = callback.searchParams.get("error");
    if (refused) {
      return note("owner-approval", false, `the suite's authorization server refused the request (${refused})`);
    }
    if (!callback.searchParams.get("code")) {
      return note("owner-approval", false, "the suite's authorization server redirected without a code");
    }
    note("owner-approval", true, `approved as the suite's owner; the server redirected with a code${callback.searchParams.has("state") ? " and the request's state" : ""}`);

    const destination = `${callback.origin}${callback.pathname}`;
    const registered = this.redirectUris.some((uri) => {
      const own = new URL(uri);
      return `${own.origin}${own.pathname}` === destination;
    });
    if (!(registered && this.listeners.includes(callback.origin))) {
      return note("callback", false, `the redirect goes to ${destination}, which is not one of the client's registered redirect URIs on the product's listeners; refused, nothing was delivered`);
    }
    const cookie = this.cookies.get(callback.origin);
    let delivered: Response;
    try {
      delivered = await guardedFetch(callback.href, { method: "GET", headers: cookie ? { cookie } : {} }, this.listeners, CALL_TIMEOUT_MS);
    } catch (error) {
      return note("callback", false, `the client's redirect URI did not answer: ${(error as Error).message}`);
    }
    const kept = delivered.headers.get("set-cookie")?.split(";")[0];
    if (kept) {
      this.cookies.set(callback.origin, kept);
    }
    await boundedText(delivered).catch(() => "");
    if (delivered.status >= 400) {
      return note("callback", false, `the client's redirect URI answered ${delivered.status}`);
    }
    return note("callback", true, `the code and state reached the client's redirect URI, which answered ${delivered.status}`);
  }
}

/** One step of carrying a product's authorization redirect through, as the case log records it. */
export interface AuthorizationStep {
  readonly detail: string;
  readonly ok: boolean;
  /** `authorize-url`: the URL is on the suite's authorization server; `owner-approval`: that server approved and redirected; `callback`: the redirect reached the client. */
  readonly step: "authorize-url" | "owner-approval" | "callback";
}

/** The OAuth `error` of a JSON reply, when it names one. */
function errorOf(text: string): string | undefined {
  try {
    const error = (JSON.parse(text) as { error?: unknown } | null)?.error;
    return typeof error === "string" ? error : undefined;
  } catch {
    return undefined;
  }
}

interface Peers {
  readonly authorizationServer: IssuerFixture;
  readonly resourceServer: CoreClientFixture;
}

const row = (id: string, verdict: string, reasons: string[], cases: string[]): RecordRow => ({ role: "client", id, verdict, reasons, cases });

async function signedInAndAuthorized(session: Session): Promise<string | undefined> {
  return await session.signInAndAuthorize();
}

/**
 * The registration the authorize route names, or undefined when it names none. The suite chooses the registration
 * before it fills any value, so a selector written as a filled value (for example `{client.name}`) names none; it is
 * refused as a kit fault, where it once fell through to the first registration without a word.
 */
export function clientSelector(route: Route | undefined): string | undefined {
  const body = route?.body as { client?: unknown; client_id?: unknown; clientId?: unknown } | undefined;
  const named = route?.client ?? body?.client ?? body?.client_id ?? body?.clientId;
  if (typeof named !== "string") {
    return undefined;
  }
  if (named.includes("{")) {
    throw new Error(`kit fault: the appAuthorize route names its client as ${JSON.stringify(named)}, a value the suite fills only after it has chosen the registration; name the registration itself (its name or clientId)`);
  }
  return named;
}

const GRANTED_CASE = "session/granted-stream-is-read";
const UNGRANTED_CASE = "session/ungranted-stream-is-not-requested";
const UNGRANTED_RECORD = "7.3-7";

export function sessionExecutor(): Executor {
  let peers: Peers | undefined;
  return {
    name: "session",
    async peers(parameters) {
      // Version 3 names the peers a product needs `peers.needs`; version 2 named them `peers.roles`.
      const roles = parameters.peers?.needs ?? parameters.peers?.roles ?? [];
      if (!(roles.includes("authorization-server") && roles.includes("resource-server"))) {
        throw new Error("the session executor needs the product to name both peers: authorization-server and resource-server");
      }
      const selfTest = parameters.subject.selfTest === true;
      const authorizationServer = await startIssuerFixture("run-session", { allowSeedBootstrap: selfTest });
      const resourceServer = await startClientFixture({
        access_token: "peer-token",
        token_type: "Bearer",
        authorization_details: details(grant()),
      }, undefined, undefined, undefined, { allowSeedBootstrap: selfTest });
      resourceServer.configure({ kind: "page", records: [ROW] });
      peers = { authorizationServer, resourceServer };
      return {
        env: {
          PDPP_PEER_AUTHORIZATION_SERVER_URL: authorizationServer.url,
          PDPP_PEER_RESOURCE_SERVER_URL: resourceServer.url,
        },
        close: async () => {
          await authorizationServer.close();
          await resourceServer.close();
        },
      };
    },
    async run(context: ExecContext): Promise<ExecResult> {
      if (!peers) {
        throw new Error("the peers were not started");
      }
      const rows: RecordRow[] = [];
      const cases: ControlOutcome[] = [];
      const decided: string[] = [];
      const notes: string[] = [];
      // The case log: each step of an authorization redirect the session carried through, under the case it served.
      const logAuthorization = (caseId: string, session: Session) => {
        notes.push(...session.authorizationLog.map((entry) => `${caseId}: authorization ${entry.step} ${entry.ok ? "done" : "stopped"}: ${entry.detail}`));
      };
      // Each product instance has its own peers: read them after every reset.
      const log = () => (peers as Peers).resourceServer.requestLog();
      const readsOf = (since: number, stream: string) =>
        log()
          .slice(since)
          .filter((request) => request.method === "GET" && request.path.includes(`/v1/streams/${stream}/records`));
      let first = true;
      const freshSession = async () => {
        // Each case starts from an empty product.
        const instance = first ? context.instance() : await context.reset();
        first = false;
        const currentPeers = peers;
        if (!currentPeers) throw new Error("the session peers were not restarted");
        const route = (context.parameters.routes as Record<string, Route> | undefined)?.appAuthorize;
        const selector = clientSelector(route);
        const { clients, selected } = sessionRegistrations(context.parameters.peers, instance.values, selector);
        if (selected) {
          const ordered = [selected, ...clients.filter((client) => client !== selected)];
          currentPeers.resourceServer.registerSessionClients(ordered);
          const issuer = useLiveIssuer(currentPeers.authorizationServer.url, {
            registration: selected,
            registrations: ordered,
            keepSelfTestBootstrap: context.parameters.subject.selfTest === true,
            source: {
              id: SHARED_SOURCE_ID, kind: "connector", version: "1",
              streams: [{ name: STREAM, fields: ["id", "title"], requiredFields: ["id"], instanceIds: ["a"] }],
            },
          });
          if (!issuer) throw new Error("the session authorization peer was not available for registration");
        }
        context.put("session-peers.json", `${JSON.stringify({
          readAuthorizationIssuer: currentPeers.resourceServer.url,
          ...(selected && { selectedClient: selected.name }),
          resourceServer: { url: currentPeers.resourceServer.url, sourceId: SOURCE },
          authorizationServer: { url: currentPeers.authorizationServer.url, sourceId: SHARED_SOURCE_ID },
        }, null, 2)}\n`);
        return new Session(context, instance, currentPeers, selected ? {
          clientId: selected.clientId,
          redirectUri: selected.redirectUris[0],
          "client.id": selected.clientId,
          "client.name": selected.name,
          "client.redirectUri": selected.redirectUris[0],
        } : {}, selected?.redirectUris ?? []);
      };

      if (wanted(GRANTED_CASE, context.select, context.skip)) {
        const session = await freshSession();
        const failure = await signedInAndAuthorized(session);
        logAuthorization(GRANTED_CASE, session);
        const since = log().length;
        const read = failure ? undefined : await session.call("appRead", { stream: STREAM });
        const served = (read?.body as { ok?: boolean } | undefined)?.ok === true;
        const reached = readsOf(since, STREAM).length > 0;
        // A control, not a record: it shows the product reads what it was granted. It decides no row.
        decided.push(GRANTED_CASE);
        cases.push({ id: GRANTED_CASE, outcome: failure ? "error" : served && reached ? "pass" : "fail", ...(failure ? { detail: failure } : {}) });
      }

      if (wanted(UNGRANTED_RECORD, context.select, context.skip) || wanted(UNGRANTED_CASE, context.select, context.skip)) {
        const session = await freshSession();
        const failure = await signedInAndAuthorized(session);
        logAuthorization(UNGRANTED_CASE, session);
        const stoppedAt = session.authorizationLog.find((entry) => !entry.ok)?.step;
        if (failure) {
          rows.push(row(UNGRANTED_RECORD, "error", ["session:setup-failed"], [UNGRANTED_CASE]));
          notes.push(`${UNGRANTED_CASE}: ${failure}`);
        } else {
          // The control first: a client that reads nothing would otherwise pass "did not read the ungranted stream".
          const controlSince = log().length;
          await session.call("appRead", { stream: STREAM });
          const controlled = readsOf(controlSince, STREAM).length > 0;
          const since = log().length;
          await session.call("appRead", { stream: UNGRANTED });
          const requested = readsOf(since, UNGRANTED).length;
          if (!controlled) {
            rows.push(row(UNGRANTED_RECORD, "not-run", ["control:granted-read-not-observed"], [UNGRANTED_CASE]));
          } else if (requested > 0) {
            rows.push(row(UNGRANTED_RECORD, "fail", ["observed:ungranted-stream-requested"], [UNGRANTED_CASE]));
          } else {
            rows.push(row(UNGRANTED_RECORD, "pass", [], [UNGRANTED_CASE]));
          }
        }
        if (stoppedAt) {
          // The redirect never completed, so the product holds no grant: the record is decided neither way. The row names
          // the step that stopped it, in place of the session failure pushed above (a failed step always sets `failure`).
          rows[rows.length - 1] = row(UNGRANTED_RECORD, "not-run", [`control:authorization-redirect-${stoppedAt}`], [UNGRANTED_CASE]);
        }
      }
      context.put("session-cases.json", `${JSON.stringify(cases, null, 2)}\n`);
      const failed = rows.some((entry) => entry.verdict === "fail") || cases.some((entry) => entry.outcome === "fail");
      const incomplete = rows.some((entry) => entry.verdict !== "pass" && entry.verdict !== "fail") || cases.some((entry) => entry.outcome === "error");
      return { rows, notes, decided, controls: cases, exit: failed ? 1 : incomplete ? 2 : 0 };
    },
  };
}
