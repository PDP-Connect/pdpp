// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// UU API's ordinary authorization, driven through the suite's Account-shaped peer (uu-account-peer.ts).
//
// An application opens a UU API connect session (`POST /app/api/v1/connect/sessions`). UU API pushes the request to
// the Account origin it was started with, the owner's browser follows Account to the callback, and UU API redeems
// the code at the suite's AS stand-in. This module is that application plus the owner's browser: it creates the
// session, takes the owner step at the peer, delivers the callback and reads UU API's own answer. Nothing here
// decides a verdict; the cases read the stand-in's request log.
//
// UU API can name only sources of its own catalog, and it refuses a grant for any other source. So one catalog
// source is chosen at run time, the stand-in AS declares exactly that source, and the cases are handed a selection
// that names it (`ClientUnderTest.selection`). What UU API pushed reaches the stand-in unchanged.

import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientActionResult, ClientSelection } from "../harness/client-adapter.ts";
import { FIXTURE_SELECTION } from "../harness/client-oauth.ts";
import type { ClientFixtureSource } from "../harness/client-selection.ts";
import type { AccountPeer } from "./uu-account-peer.ts";
import { ACCOUNT_AUTHORIZE_PATH } from "./uu-account-peer.ts";

const DATA_ACCESS = "https://pdpp.dev/data-access";
/** UU API test mode allows 25 connect sessions per account per day; a hosted target is stopped well before it. */
const HOSTED_SESSION_BUDGET = 20;
/** The answer UU API gives when an account has used its day's test connect sessions (src/server/connect/test-connect-limit.ts). */
const SESSION_LIMIT_CODE = "test_session_limit_reached";
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "[::1]", "localhost"]);

/**
 * How many sessions the suite lets one application open before asking UU API. A hosted target keeps a margin under
 * the daily limit because its account is shared and its count outlives the run. A target on this machine has a
 * database made for the run, so its own count is the whole truth: the suite opens sessions until UU API says the
 * day's are used, and that answer is a named missing input, never a verdict.
 */
export function sessionBudgetFor(baseUrl: string): number {
  return LOOPBACK_HOSTS.has(new URL(baseUrl).hostname) ? Number.POSITIVE_INFINITY : HOSTED_SESSION_BUDGET;
}
const CATALOG_ATTEMPTS = 6;
const SESSION_TERMS = [
  "purpose_code",
  "purpose_description",
  "access_mode",
  "retention",
  "processing_permissions",
] as const;
const STREAM_MEMBERS = ["name", "fields", "necessity", "time_range", "resources", "processing_permissions"];
const REFUSED_BY_CATALOG = ["unknown_source", "source_not_collectable", "stream_not_collectable", "unknown_stream"];

export const FIXTURE_CLIENT_ID = "fixture-client";

const SESSION_LIMIT =
  "Another UU API connect session: test mode allows 25 sessions per account per day and this application has used its share.";

type Json = Record<string, unknown>;

/** What UU API pushed as its OAuth client: the identity the stand-in AS must register to answer it. */
export interface PushedRegistration {
  readonly clientId: string;
  readonly redirectUri: string;
}

/** Register independently from the document an AS would retrieve for this app. */
export async function loadCimdRegistration(baseUrl: string, appId: string): Promise<PushedRegistration> {
  const expected = new URL(`/app/api/pdpp/clients/${encodeURIComponent(appId)}`, baseUrl);
  const response = await fetch(expected, { redirect: "manual" });
  const body: unknown = await response.json().catch(() => undefined);
  if (
    !(response.ok && isObject(body)) ||
    typeof body.client_id !== "string" ||
    !Array.isArray(body.redirect_uris) ||
    body.redirect_uris.length !== 1 ||
    typeof body.redirect_uris[0] !== "string" ||
    body.token_endpoint_auth_method !== "none"
  ) {
    throw new PreconditionFailed("UU's public client metadata for the test application and its callback.");
  }
  const client = URL.parse(body.client_id);
  const callback = URL.parse(body.redirect_uris[0]);
  if (
    !(client && callback) ||
    client.protocol !== expected.protocol ||
    client.pathname !== expected.pathname ||
    client.search ||
    client.hash ||
    client.username ||
    client.password ||
    !LOOPBACK_HOSTS.has(client.hostname) ||
    client.port !== expected.port ||
    callback.origin !== client.origin ||
    callback.search ||
    callback.hash ||
    callback.username ||
    callback.password ||
    callback.pathname !== "/app/connect/callback"
  ) {
    throw new PreconditionFailed(
      "A UU client metadata document with this application's identity and the local UU callback."
    );
  }
  return { clientId: client.href, redirectUri: callback.href };
}

/** The catalog source one run authorizes against, chosen once and shared by every application the run opens. */
export interface CatalogChoice extends CatalogRow {
  /** The client id and redirect URI UU API pushed for it, read from the pushed request and not assumed. */
  readonly registration: PushedRegistration;
}

/** A catalog source and stream UU API accepted, as the stand-in declares it and the cases name it. */
interface CatalogRow {
  /** The stand-in AS's declaration of this source. */
  readonly declaration: ClientFixtureSource;
  /** The selection the cases hand `authorize`. */
  readonly selection: ClientSelection;
  readonly source: string;
  readonly sourceUri: string;
  readonly stream: string;
  /** Every stream the catalog offers for the source: one authorization request names them all. */
  readonly streams: readonly string[];
}

const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function errorCodeOf(body: unknown): string | undefined {
  if (isObject(body) && isObject(body.error) && typeof body.error.code === "string") {
    return body.error.code;
  }
  return isObject(body) && typeof body.error === "string" ? body.error : undefined;
}

/** UU API's session route refuses a processing permission with a 400 that names the member. */
function refusedPermissions(status: number, body: unknown): boolean {
  const message = isObject(body) && typeof body.message === "string" ? body.message : "";
  return status === 400 && message.includes("processing_permissions");
}

function unsupported(member: string): PreconditionFailed {
  return new PreconditionFailed(
    `A UU API session request that can carry ${member}: the connect session route takes a catalog source, its streams, a purpose and an access mode, so this selection cannot be arranged through it.`
  );
}

/** The selection members UU API's session route can carry for the chosen source; anything else is a named missing input. */
function checkExpressible(selection: ClientSelection, choice: Pick<CatalogRow, "sourceUri" | "streams">): void {
  const allowed = ["type", "source", "streams", ...SESSION_TERMS];
  for (const member of Object.keys(selection)) {
    if (!allowed.includes(member)) {
      throw unsupported(member);
    }
  }
  const { source, streams } = selection as { source?: unknown; streams?: unknown };
  if (
    selection.type !== DATA_ACCESS ||
    !isObject(source) ||
    Object.keys(source).join() !== "id" ||
    source.id !== choice.sourceUri
  ) {
    throw unsupported("a source other than the catalog source this run chose");
  }
  const chosen = Array.isArray(streams) ? streams : [];
  if (
    chosen.length === 0 ||
    !chosen.every((stream) => isObject(stream) && choice.streams.includes(stream.name as string))
  ) {
    throw unsupported("a stream selection other than streams the catalog offers for the chosen source");
  }
  for (const stream of chosen as Json[]) {
    for (const member of Object.keys(stream)) {
      if (!STREAM_MEMBERS.includes(member)) {
        throw unsupported(`the stream member ${member}`);
      }
    }
  }
}

/** The suite's fixture source as UU API's test catalog names it (`UU_PDPP_TEST_CATALOG_SOURCE`), not listed in `GET /sources`. */
export interface TestCatalogSource {
  readonly source: string;
  readonly sourceUri: string;
  readonly streams: readonly { readonly fields: readonly string[]; readonly name: string }[];
}

/** An authorization's answer, with the connection UU API opened for it when it did. */
export type AuthorizedResult = ClientActionResult & { readonly connectionId?: string };

export interface AccountAuthorizerInput {
  readonly appKey: string;
  readonly baseUrl: string;
  /** Receives private run diagnostics: shapes only, never a credential or a body. */
  readonly diagnose?: (event: Readonly<Record<string, boolean | number | string | undefined>>) => void;
  readonly loadRegistration?: () => Promise<PushedRegistration>;
  readonly peer: AccountPeer;
  /** A catalog choice an earlier application of this run already made; UU API's catalog does not depend on the app. */
  readonly shared?: { choice?: Promise<CatalogChoice> };
  /** The one source this run names, when UU API's test catalog has it; otherwise the first collectable catalog source is chosen. */
  readonly testSources?: readonly TestCatalogSource[];
}

export interface AccountAuthorizer {
  readonly authorize: (selection: ClientSelection, options?: undefined) => Promise<AuthorizedResult>;
  readonly authorizeMany: (selections: readonly ClientSelection[]) => Promise<AuthorizedResult>;
  /** The catalog source this run authorizes against, as the stand-in AS declares it and as the cases name it. */
  readonly catalog: () => Promise<{
    readonly declaration: ClientFixtureSource;
    readonly registration: PushedRegistration;
    readonly selection: ClientSelection;
  }>;
  readonly completeRecovery: (requestUri: string) => Promise<AuthorizedResult>;
  /** Deliver the last callback to UU API again, as a browser reload or an attacker's replay would. */
  readonly replayLastCallback: () => Promise<ClientActionResult>;
}

export function createAccountAuthorizer({
  appKey,
  baseUrl,
  diagnose = () => undefined,
  peer,
  loadRegistration,
  shared = {},
  testSources = [],
}: AccountAuthorizerInput): AccountAuthorizer {
  const [testSource] = testSources;
  const sessionBudget = sessionBudgetFor(baseUrl);
  let sessions = 0;
  let configuredRegistration: Promise<PushedRegistration> | undefined;
  let lastCallback: string | undefined;
  const auth = { Authorization: `Bearer ${appKey}` };

  const termsOf = (selection: ClientSelection) =>
    Object.fromEntries(
      SESSION_TERMS.flatMap((member) => (selection[member] === undefined ? [] : [[member, selection[member]]]))
    );

  function sessionBody(selection: ClientSelection, choice: Pick<CatalogRow, "source">): string {
    return JSON.stringify({
      ...termsOf(selection),
      sources: [{ source: choice.source, streams: selection.streams }],
    });
  }

  async function sessionFor(selections: readonly ClientSelection[]): Promise<string> {
    const choice = await catalogChoice();
    const chosen = selections.map((selection) => {
      const sourceUri = isObject(selection.source) ? selection.source.id : undefined;
      const source = testSources.find((candidate) => candidate.sourceUri === sourceUri);
      const catalog = source ? { ...source, streams: source.streams.map(({ name }) => name) } : choice;
      checkExpressible(selection, catalog);
      return { catalog, selection };
    });
    if (chosen.length === 1 && chosen[0]) {
      return sessionBody(chosen[0].selection, chosen[0].catalog);
    }
    return JSON.stringify({
      sources: chosen.map(({ catalog, selection }) => ({
        ...termsOf(selection),
        source: catalog.source,
        streams: selection.streams,
      })),
    });
  }

  const postSession = (body: string) =>
    fetch(new URL("/app/api/v1/connect/sessions", baseUrl), {
      body,
      headers: { ...auth, "Content-Type": "application/json" },
      method: "POST",
    });

  /** Choose the first catalog source UU API will open a session for; a refused attempt opens none. */
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one pass reads the catalog, shapes the stand-in declaration and tries each candidate in order.
  async function choose(): Promise<CatalogChoice> {
    const listed = testSource ? undefined : await fetch(new URL("/app/api/v1/sources", baseUrl), { headers: auth });
    const body: unknown = await listed?.json().catch(() => undefined);
    const listedRows = isObject(body) && Array.isArray(body.sources) ? body.sources : [];
    const rows = testSource ? [{ ...testSource, collectable: true }] : listedRows;
    const candidates = rows
      .filter(isObject)
      .filter((row) => row.collectable === true && typeof row.source === "string" && typeof row.sourceUri === "string")
      .sort((a, b) => String(a.source).localeCompare(String(b.source)))
      .slice(0, CATALOG_ATTEMPTS);
    for (const row of candidates) {
      const offered = (Array.isArray(row.streams) ? row.streams : []).filter(
        (candidate): candidate is Json =>
          isObject(candidate) &&
          typeof candidate.name === "string" &&
          Array.isArray(candidate.fields) &&
          candidate.fields.length > 0 &&
          candidate.fields.every((field) => typeof field === "string")
      );
      const [stream] = offered;
      if (!stream) {
        continue;
      }
      const declared = offered.map((candidate) => {
        const fields = candidate.fields as string[];
        const key = fields.includes("id") ? "id" : (fields[0] as string);
        return {
          defaultViewFields: [key],
          fields,
          instanceIds: ["instance-a"],
          name: candidate.name as string,
          requiredFields: [key],
        };
      });
      const choice: CatalogRow = {
        declaration: { id: row.sourceUri as string, kind: "connector", streams: declared, version: "1" },
        selection: {
          access_mode: FIXTURE_SELECTION.access_mode,
          purpose_code: FIXTURE_SELECTION.purpose_code,
          source: { id: row.sourceUri },
          streams: offered.map((candidate) => ({ fields: ["*"], name: candidate.name })),
          type: DATA_ACCESS,
        },
        source: row.source as string,
        sourceUri: row.sourceUri as string,
        stream: stream.name as string,
        streams: offered.map((candidate) => candidate.name as string),
      };
      sessions += 1;
      // biome-ignore lint/performance/noAwaitInLoops: the next catalog source is tried only after this one was refused.
      const attempt = await postSession(sessionBody(choice.selection, choice));
      if (attempt.ok) {
        // UU API pushed its OAuth client to the peer before it answered: that is the identity the stand-in registers.
        const pushed = peer.pushes().at(-1);
        if (pushed) {
          return { ...choice, registration: { clientId: pushed.clientId, redirectUri: pushed.redirectUri } };
        }
        throw new PreconditionFailed(
          "A pushed authorization request from UU API at the Account origin it was started with (the session was accepted but nothing reached the peer)."
        );
      }
      const code = errorCodeOf(await attempt.json().catch(() => undefined));
      if (!REFUSED_BY_CATALOG.includes(code ?? "")) {
        break;
      }
    }
    throw new PreconditionFailed(
      "A collectable source and stream in UU API's catalog (GET /app/api/v1/sources) that its session route accepts, to name in an authorization."
    );
  }

  async function catalogChoice(): Promise<CatalogChoice> {
    shared.choice ??= choose();
    configuredRegistration ??= loadRegistration?.();
    const [catalog, configured] = await Promise.all([shared.choice, configuredRegistration]);
    return configured ? { ...catalog, registration: configured } : catalog;
  }

  /** Deliver one callback as the owner's browser and read UU API's own answer. */
  async function deliver(location: string): Promise<AuthorizedResult> {
    lastCallback = location;
    const callback = await fetch(location, { headers: { Accept: "application/json" }, redirect: "manual" });
    const body: unknown = await callback.json().catch(() => undefined);
    const status = isObject(body) ? body.status : undefined;
    const failure = isObject(body) && typeof body.failure_code === "string" ? body.failure_code : undefined;
    const errorCode = failure ?? errorCodeOf(body);
    diagnose({
      callbackStatus: callback.status,
      event: "callback-answered",
      failure,
      sessionStatus: typeof status === "string" ? status : undefined,
    });
    return await answered(callback, body, status, errorCode);
  }

  /** What UU API's callback said, with the connection it opened and the `source.kind` it shows for it. */
  async function answered(
    callback: Response,
    body: unknown,
    status: unknown,
    errorCode: string | undefined
  ): Promise<AuthorizedResult> {
    const ok = callback.ok && status === "ready";
    const connectionId = isObject(body) && typeof body.connection_id === "string" ? body.connection_id : undefined;
    const sourceKindRead = ok && connectionId ? await grantSourceKind(connectionId) : undefined;
    return {
      ...(connectionId === undefined ? {} : { connectionId }),
      ...(errorCode === undefined ? {} : { errorCode }),
      ok,
      ...(sourceKindRead === undefined ? {} : { sourceKindRead }),
      status: callback.status,
    };
  }

  /** The `source.kind` UU API shows the application for the grant it accepted, read from the connection's own detail. */
  async function grantSourceKind(connectionId: string): Promise<string | undefined> {
    const detail = await fetch(new URL(`/app/api/v1/connections/${encodeURIComponent(connectionId)}`, baseUrl), {
      headers: auth,
    });
    const body: unknown = await detail.json().catch(() => undefined);
    const grants = isObject(body) && Array.isArray(body.grants) ? body.grants : [];
    const kinds = grants
      .filter(isObject)
      .flatMap((grant) => (typeof grant.source_kind === "string" ? [grant.source_kind] : []));
    return kinds.length === 1 ? kinds[0] : undefined;
  }

  async function authorizeMany(selections: readonly ClientSelection[]): Promise<AuthorizedResult> {
    const body = await sessionFor(selections);
    const { registration: expected } = await catalogChoice();
    if (sessions >= sessionBudget) {
      throw new PreconditionFailed(SESSION_LIMIT);
    }
    sessions += 1;
    const pushedBefore = peer.pushes().length;
    const created = await postSession(body);
    const createdBody: unknown = await created.json().catch(() => undefined);
    if (created.status === 429 && errorCodeOf(createdBody) === SESSION_LIMIT_CODE) {
      throw new PreconditionFailed(SESSION_LIMIT);
    }
    if (!created.ok) {
      return {
        errorCode: errorCodeOf(createdBody),
        ok: false,
        // UU API's session route names the member it refused; it answered before anything went to the peer.
        ...(selections.some((selection) => selection.processing_permissions !== undefined) &&
        refusedPermissions(created.status, createdBody)
          ? { refusedMember: "processing_permissions" }
          : {}),
        status: created.status,
      };
    }
    const push = peer
      .pushes()
      .slice(pushedBefore)
      .find(
        (candidate) =>
          candidate.clientId === expected.clientId &&
          candidate.redirectUri === expected.redirectUri &&
          candidate.sourceIds.length === selections.length &&
          selections.every(
            (selection, index) => isObject(selection.source) && selection.source.id === candidate.sourceIds[index]
          )
      );
    if (!push) {
      return { errorCode: "no_pushed_request", ok: false, status: created.status };
    }
    return await approveAtAccount(push.clientId, push.requestUri);
  }

  async function approveAtAccount(clientId: string, requestUri: string): Promise<AuthorizedResult> {
    // The owner's browser: Account's authorize endpoint for the pushed request, then the callback it redirects to.
    const owner = await fetch(
      `${peer.origin}${ACCOUNT_AUTHORIZE_PATH}?${new URLSearchParams({ client_id: clientId, request_uri: requestUri })}`,
      { redirect: "manual" }
    );
    const location = owner.headers.get("location");
    if (owner.status !== 302 || !location) {
      return { errorCode: errorCodeOf(await owner.json().catch(() => undefined)), ok: false, status: owner.status };
    }
    return await deliver(location);
  }

  return {
    authorize: (selection) => authorizeMany([selection]),
    authorizeMany,
    completeRecovery: async (requestUri) => approveAtAccount((await catalogChoice()).registration.clientId, requestUri),
    async catalog() {
      const { declaration, registration, selection } = await catalogChoice();
      return { declaration, registration, selection };
    },
    async replayLastCallback() {
      if (!lastCallback) {
        throw new PreconditionFailed("A completed callback to deliver again.");
      }
      return await deliver(lastCallback);
    },
  };
}
