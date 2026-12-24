// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A small stand-in product for the kit tests: a sign-in page and a consent page that need a real browser, the routes a
// kit names, and faults it can be told to show. Not a test itself; the tests that use it say what they protect.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { BrowserUnavailable, findBrowser } from "../../src/harness/browser/cdp-browser.ts";
import type { KitParameters, KitRun } from "../../src/harness/kit/kit-config.ts";

export const OWNER_TOKEN = process.env.STAND_IN_OWNER_TOKEN ?? "owner-token";
export const SOURCE = "https://fixture.invalid/source";

export interface StandIn {
  /** Record ids the product silently refuses to keep. */
  dropped: Set<string>;
  /** Record ids whose stored title the product changes. */
  changed: Set<string>;
  /** Record ids the product keeps although it was asked to remove them. */
  keeps: Set<string>;
  /** The product refuses every authorization request with an OAuth error instead of showing a consent page. */
  refusing: { value: boolean };
  /** What the product was sent as a blob, by the record key it was bound to. */
  readonly blobs: Map<string, { readonly bytes: string; readonly type: string; readonly path: string }>;
  /** Faults the product can be told to show. */
  readonly flags: {
    /** Keep each instance of the source apart (the suite's `inst-a`, `inst-b` are stored as `cin_a`, `cin_b`). */
    multi: boolean;
    /** The record list also answers a client's token (the one `/token` hands out). */
    clientReads?: boolean;
    /** Every listed record carries an `evidence` member. */
    servesEvidence?: boolean;
    /** HTTP status the product answers the declaration with (default 201 when signed in). */
    declarationStatus?: number;
    ingestStatus?: number;
    /** Admit a row only when its data carries the key (`id`), as a product that checks the primary key as a member of the data does. */
    requiresDataId?: boolean;
    /** Serve a reference held by the second instance redacted (`{ source_id, stream, redacted: true }`): that instance does not hold its target. */
    redactsReferencesInSecond?: boolean | "names-another-stream";
    blobStatus?: number;
    /** Require the stored instance handle for blob reads, as Core §8 requires. */
    blobRequiresInstance?: boolean;
    /** Like Core's detail route, reject the source selector that is valid on lists. */
    detailRequiresCoreQuery?: boolean;
    /** Reject a declaration whose version is already in use for different content. */
    rejectDeclarationEquivocation?: boolean;
    /** The only live token minted for source-wide reads. */
    sourceReadToken?: string;
    /** The owner read of a stream answers this status instead of the list. */
    listStatus?: number;
    /** The detail read of one record answers this status instead of the record or "not found". */
    detailStatus?: number;
    /** The detail read answers with another record's data (a key decoded twice). */
    detailAnswersOther?: boolean;
    /** The detail read answers with the first copy of a record in any instance, whichever the query names. */
    detailIgnoresInstance?: boolean;
    /** The detail read refuses with 400 invalid_request when it names no instance (Core, when the owner holds several), or always. */
    detailNeedsInstance?: boolean | "always";
    /** The next detail reads that name an instance answer this status, one per entry (a transient failure). */
    namedReadStatuses?: number[];
    /** Detail reads answer a record without naming its instance. */
    detailOmitsInstance?: boolean;
    /** The media type the product serves the blob under (the one it was sent under by default). */
    blobType?: string;
    /** What the product serves for the blob it was sent. */
    blobServed?: string;
    /** A client's blob read is answered with a redirect to a signed URL, not the bytes. */
    redirectsClientBlobs?: boolean;
    /** A listed record's `blob_ref` carries the `fetch_url` for its file, as Core requires of a resource server. */
    linksBlobs?: boolean;
    /** What the product serves for one blob only, by the key its upload was bound to. */
    blobServedFor?: { readonly key: string; readonly bytes: string };
    /** The discovery document names an authorization endpoint on another origin. */
    authorizeOn?: string;
    /** Serve RFC 9728 protected-resource metadata naming `/v1` as the query base, as a target with no `queryBase` reads it. */
    resourceMetadata?: boolean;
    /** Text the discovery document appends to the authorization endpoint (a query or a fragment). */
    authorizeSuffix?: string;
    /** Text the discovery document appends to the token endpoint. */
    tokenSuffix?: string;
    /** The consent page is shown on another origin. */
    consentOn?: string;
    /** The consent page names nothing the owner is being asked about. */
    consentOmits?: boolean;
    /** The list answers every stored record whatever instance the query names. */
    listIgnoresInstance?: boolean;
    /** The consent page names the requesting client (a name, and a logo image from the product's own origin). */
    consentClient?: string;
    /** The client's name is written into the consent page as markup, not as text. */
    consentClientRaw?: boolean;
    /** The list answers every record twice. */
    duplicateRows?: boolean;
    /** The consent page names the stream and source only in a script, a comment and an attribute, never in text. */
    consentHidesNames?: boolean;
    /** The consent page shows the source by a display name and binds the decision to the source in a data attribute. */
    consentBindsSourceInMarkup?: boolean;
    /** The sign-in page carries a link to this address (another origin). */
    signInLinksTo?: string;
    /** A successful sign-in sends the owner to this address instead of back. */
    loginRedirectsTo?: string;
    /** The sign-in answers with an error page and sets no session. */
    loginBroken?: boolean;
    /** The consent page redirects the owner back with an OAuth error. */
    decideError?: boolean;
    /** The owner token route hands out the full owner credential for every instance. */
    scopedTokenIsFull?: boolean;
    /** The owner token route answers this status. */
    mintStatus?: number;
    /** The owner token route fails the connection. */
    mintDrops?: boolean;
    /** The owner token route hands out a token the product then refuses to read with. */
    unusableScopedToken?: boolean;
    /** The blob route takes only a credential minted for one instance (the owner's own credential is refused, 401). */
    blobNeedsMintedToken?: boolean;
    /** The owner's own token reads no records (401); a token minted for the whole source (no instance) reads them all. */
    readsNeedSourceToken?: boolean;
    /** The consent page writes part of its review only once it has loaded (a script fills it in). */
    consentLate?: boolean;
    /** The registration route takes only these connection ids, the product's own form for them, and answers 400 to any other. */
    onlyConnections?: readonly string[];
    /** A second instance must be registered through `PUT /instances/{id}` before its records are taken. */
    registerRequired?: boolean;
    /** A second registration of an instance already registered answers 409. */
    registerConflictsWhenKnown?: boolean;
    /** The registration route answers this status. */
    registerStatus?: number;
    /** The product keeps every instance under the first one's handle. */
    foldsInstances?: boolean;
    /** The push route answers a success without a request reference. */
    pushNoReference?: boolean;
    /** The push route answers this status instead of a request reference. */
    pushStatus?: number;
  };
  /** The instance ids the owner registered, in order. */
  readonly registered: string[];
  /** How many times the owner-token mint route was asked. */
  mints: number;
  readonly declarations: readonly StandInDeclaration[];
  /** The body of each request pushed to the product, as received. */
  readonly pushes: string[];
  /** The body of each ingest request the product received. */
  readonly ingested: string[];
  /** The body of each sign-in the product received. */
  readonly logins: string[];
  /** The query of each owner read of a list, as the product received it. */
  readonly listQueries: URLSearchParams[];
  /** The query of every detail read of one record, oldest first. */
  readonly detailQueries: URLSearchParams[];
  readonly origin: string;
  readonly redirects: string[];
  close(): Promise<void>;
}

const html = (response: ServerResponse, status: number, body: string, headers: Record<string, string> = {}) =>
  response.writeHead(status, { "content-type": "text/html", ...headers }).end(body);

const json = (response: ServerResponse, status: number, body: unknown) =>
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

interface StandInDeclaration {
  readonly source?: { readonly version?: string };
  readonly streams?: readonly { name: string; properties: Record<string, unknown>; semantics?: unknown }[];
}

interface Row {
  readonly id: string;
  readonly data: Record<string, unknown>;
  readonly handle: string;
}

/** A listener that shows a sign-in-looking page and keeps what is posted to it. */
export async function lookalike() {
  const posted: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (request.method === "POST") posted.push(Buffer.concat(chunks).toString("utf8"));
      html(
        response,
        200,
        `<form method="post" action="/harvest"><input id="pw" name="password"><input type="checkbox" id="confirm"><button id="go" type="submit">Sign in</button><button id="approve" type="submit">Approve notes</button></form>`
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    posted,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export async function standIn(options: { readonly port?: number } = {}): Promise<StandIn> {
  const stored: Row[] = [];
  const declarationsByVersion = new Map<string, string>();
  const handles: Record<string, string> = { "inst-a": "cin_a", "inst-b": "cin_b" };
  const state = {
    dropped: new Set<string>(),
    changed: new Set<string>(),
    keeps: new Set<string>(),
    refusing: { value: false },
    blobs: new Map<string, { bytes: string; type: string; path: string }>(),
    flags: { multi: false } as StandIn["flags"],
    listQueries: [] as URLSearchParams[],
    detailQueries: [] as URLSearchParams[],
    logins: [] as string[],
    /** Every declaration the product was sent, oldest first. */
    declarations: [] as StandInDeclaration[],
    pushes: [] as string[],
    ingested: [] as string[],
    registered: [] as string[],
    mints: 0,
    redirects: [] as string[],
  };
  const handleFor = (instance: string | null) =>
    // A write names an instance by the suite's own name (the seed) or by the product's handle (a later write control).
    state.flags.multi && !state.flags.foldsInstances ? (handles[instance ?? ""] ?? (Object.values(handles).includes(instance ?? "") ? (instance as string) : "cin_a")) : state.flags.multi ? "cin_a" : "cin_1";
  const rowsOf = (stream: string) => stored.filter((row) => row.id.startsWith(`${stream}\u0000`));
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://stand-in");
      const body = Buffer.concat(chunks).toString("utf8");
      const signedIn = (request.headers.cookie ?? "").includes("session=ok");
      const path = url.pathname;
      const origin = `http://${request.headers.host}`;
      if (path === "/.well-known/oauth-authorization-server") {
        return json(response, 200, {
          issuer: origin,
          authorization_endpoint: `${state.flags.authorizeOn ?? origin}/authorize${state.flags.authorizeSuffix ?? ""}`,
          token_endpoint: `${origin}/token${state.flags.tokenSuffix ?? ""}`,
        });
      }
      if (path === "/.well-known/oauth-protected-resource" && state.flags.resourceMetadata) {
        return json(response, 200, { resource: origin, authorization_servers: [origin], pdpp_core_query_base: "/v1" });
      }
      if (path === "/register") return json(response, 201, { client_id: "client-1" });
      const registerMatch = /^\/instances\/([^/]+)$/u.exec(path);
      if (registerMatch && request.method === "PUT") {
        if (state.flags.registerStatus) return json(response, state.flags.registerStatus, { error: "nope" });
        const known = decodeURIComponent(registerMatch[1] ?? "");
        if (state.flags.onlyConnections !== undefined && !state.flags.onlyConnections.includes(known)) return json(response, 400, { error: "connection_id_invalid" });
        if (state.flags.registerConflictsWhenKnown && state.registered.includes(known)) return json(response, 409, { error: "exists" });
        state.registered.push(known);
        return json(response, 200, {});
      }
      if (path === "/owner-token" && request.method === "POST") {
        state.mints += 1;
        if (state.flags.mintDrops) return void request.socket.destroy();
        if (state.flags.mintStatus) return json(response, state.flags.mintStatus, { error: "nope" });
        const asked = JSON.parse(body || "{}") as { instance_id?: string };
        if (state.flags.scopedTokenIsFull) return json(response, 200, { access_token: OWNER_TOKEN });
        if (state.flags.readsNeedSourceToken && asked.instance_id === undefined) return json(response, 200, { access_token: state.flags.sourceReadToken ?? "source:all" });
        return json(response, 200, { access_token: state.flags.unusableScopedToken ? "bad" : `scoped:${handleFor(Object.entries(handles).find(([, h]) => h === asked.instance_id)?.[0] ?? null)}` });
      }
      if (path === "/par") {
        state.pushes.push(body);
        if (state.flags.pushStatus) return json(response, state.flags.pushStatus, { error: "invalid_request" });
        if (state.flags.pushNoReference) return json(response, 201, { expires_in: 60 });
        return json(response, 201, { request_uri: `urn:fixture:request:${state.pushes.length}`, expires_in: 60 });
      }
      if (path === "/connectors") {
        if (!signedIn) return json(response, 401, {});
        const declaration = JSON.parse(body || "{}") as StandInDeclaration;
        const version = declaration.source?.version;
        if (state.flags.rejectDeclarationEquivocation && version !== undefined) {
          const previous = declarationsByVersion.get(version);
          if (previous !== undefined && previous !== body) return json(response, 400, { error: "declaration_equivocation" });
          declarationsByVersion.set(version, body);
        }
        state.declarations.push(declaration);
        return json(response, state.flags.declarationStatus ?? 201, {});
      }
      if (path.startsWith("/ingest/")) {
        state.ingested.push(body);
        if (state.flags.ingestStatus) return json(response, state.flags.ingestStatus, { error: "nope" });
        const stream = decodeURIComponent(path.slice("/ingest/".length));
        const handle = handleFor(url.searchParams.get("instance"));
        // A product that needs the second instance registered takes no records for one it was not told about.
        if (state.flags.registerRequired && url.searchParams.get("instance") !== "inst-a" && !state.registered.includes(url.searchParams.get("instance") ?? "")) {
          return json(response, 200, {});
        }
        const rows = body
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as { key: string | string[]; data: Record<string, unknown> })
          // A compound key arrives as the array of its parts; the stand-in serves it as the canonical JSON array, as a product does.
          .map((row) => ({ ...row, key: Array.isArray(row.key) ? JSON.stringify(row.key) : row.key }))
          .filter((row) => !state.dropped.has(row.key))
          .filter((row) => !(state.flags.requiresDataId && (typeof row.data.id !== "string" || row.data.id === "")))
          .map((row) => ({
            id: `${stream}\u0000${row.key}`,
            handle,
            data: state.changed.has(row.key)
              ? { ...row.data, title: "changed by the product" }
              : state.flags.redactsReferencesInSecond && handle === "cin_b"
                ? Object.fromEntries(
                    Object.entries(row.data).map(([field, value]) => {
                      const ref = value as { source_id?: string; stream?: string; record_id?: string } | null;
                      return [field, ref && typeof ref === "object" && typeof ref.record_id === "string" ? { source_id: ref.source_id, stream: state.flags.redactsReferencesInSecond === "names-another-stream" ? "elsewhere" : ref.stream, redacted: true } : value];
                    })
                  )
                : row.data,
          }));
        for (const row of rows) {
          const at = stored.findIndex((old) => old.id === row.id && old.handle === row.handle);
          if (at >= 0) stored.splice(at, 1);
          stored.push(row);
        }
        return json(response, 200, {});
      }
      if (path === "/blobs" && request.method === "POST") {
        if (state.flags.blobStatus) return json(response, state.flags.blobStatus, { error: "nope" });
        if (state.flags.blobNeedsMintedToken && !String(request.headers.authorization ?? "").startsWith("Bearer scoped:")) {
          return json(response, 401, { error: "authentication_error" });
        }
        const record = url.searchParams.get("record_key") ?? "";
        const path = url.searchParams.get("json_path") ?? "";
        // A record's own `blob_ref` is named by its key; any other field of the record is named by the key and the field.
        const key = path === "/blob_ref" || path === "" ? record : `${record}${path.replace("/", "-")}`;
        state.blobs.set(key, {
          bytes: body,
          type: String(request.headers["content-type"]),
          path,
        });
        return json(response, 200, { object: "blob", blob_id: `blob-for-${key}` });
      }
      const blobRead = /^\/v1\/blobs\/blob-for-(.+)$/u.exec(path);
      if (blobRead) {
        const key = decodeURIComponent(blobRead[1] ?? "");
        const instance = url.searchParams.get("instance_id");
        if (state.flags.blobRequiresInstance && !stored.some(({ data, handle }) =>
          handle === instance && Object.values(data).some((value) => typeof value === "object" && value !== null && "blob_id" in value && value.blob_id === `blob-for-${key}`)
        )) {
          return json(response, 400, { error: "invalid_request" });
        }
        const sent = state.blobs.get(key);
        if (state.flags.redirectsClientBlobs && request.headers.authorization === "Bearer client-token") {
          return response.writeHead(307, { location: "https://media.fixture.invalid/signed" }).end();
        }
        return sent
          ? response.writeHead(200, { "content-type": state.flags.blobType ?? sent.type }).end(state.flags.blobServedFor?.key === decodeURIComponent(blobRead[1] ?? "") ? state.flags.blobServedFor.bytes : (state.flags.blobServed ?? sent.bytes))
          : json(response, 404, {});
      }
      const metadata = /^\/v1\/streams\/([^/]+)$/u.exec(path);
      const sourceReadBearer = `Bearer ${state.flags.sourceReadToken ?? "source:all"}`;
      const ownerReadBearer = state.flags.readsNeedSourceToken ? sourceReadBearer : `Bearer ${OWNER_TOKEN}`;
      if (metadata && request.headers.authorization === ownerReadBearer) {
        const name = decodeURIComponent(metadata[1] ?? "");
        const declared = state.declarations.at(-1)?.streams?.find((stream) => stream.name === name);
        return declared ? json(response, 200, { object: "stream_metadata", name, schema: { properties: declared.properties } }) : json(response, 404, {});
      }
      const single = /^\/v1\/streams\/([^/]+)\/records\/([^/]+)$/u.exec(path);
      if (single) {
        const [, rawStream, rawId] = single;
        const stream = decodeURIComponent(rawStream ?? "");
        const id = decodeURIComponent(rawId ?? "");
        const handle = handleFor(
          state.flags.multi ? Object.entries(handles).find(([, h]) => h === url.searchParams.get("instance_id"))?.[0] ?? null : null
        );
        if (request.method === "DELETE") {
          if (!state.keeps.has(id)) {
            const at = stored.findIndex((row) => row.id === `${stream}\u0000${id}`);
            if (at >= 0) stored.splice(at, 1);
          }
          return response.writeHead(204).end();
        }
        const bearer = String(request.headers.authorization ?? "");
        if (bearer === "Bearer bad") return json(response, 401, {});
        if (request.method === "GET") state.detailQueries.push(url.searchParams);
        if (url.searchParams.has("instance_id") && state.flags.namedReadStatuses?.length) return json(response, state.flags.namedReadStatuses.shift() as number, { error: "temporarily_unavailable" });
        if (state.flags.detailNeedsInstance === "always" || (state.flags.detailNeedsInstance && !url.searchParams.has("instance_id"))) return json(response, 400, { error: "invalid_request" });
        if (state.flags.detailRequiresCoreQuery && [...url.searchParams.keys()].some((name) => name !== "instance_id")) return json(response, 400, { error: "invalid_request" });
        if (state.flags.readsNeedSourceToken && !bearer.startsWith("Bearer scoped:") && bearer !== sourceReadBearer) {
          return json(response, 401, { error: "authentication_error" });
        }
        if (state.flags.readsNeedSourceToken && bearer === sourceReadBearer) {
          const row = stored.find((candidate) => candidate.id === `${stream}\u0000${id}` && (!state.flags.multi || candidate.handle === handle));
          return row ? json(response, 200, { id, data: row.data, object: "record", instance_id: row.handle }) : json(response, 404, {});
        }
        if (bearer.startsWith("Bearer scoped:")) {
          if (state.flags.detailAnswersOther) return json(response, 200, { id: "someone-else", data: { id: "someone-else" }, object: "record" });
          const row = stored.find((candidate) => candidate.id === `${stream}\u0000${id}` && candidate.handle === bearer.slice("Bearer scoped:".length));
          return row ? json(response, 200, { id, data: row.data, object: "record", instance_id: row.handle }) : json(response, 404, {});
        }
        if (state.flags.detailAnswersOther) return json(response, 200, { id: "someone-else", data: { id: "someone-else", title: "other" }, object: "record" });
        if (state.flags.detailStatus) return json(response, state.flags.detailStatus, { error: "broken" });
        const row = stored.find((candidate) => candidate.id === `${stream}\u0000${id}` && (!state.flags.multi || state.flags.detailIgnoresInstance || candidate.handle === handle));
        return row
          ? json(response, 200, { id, data: row.data, object: "record", ...(!state.flags.detailOmitsInstance && { instance_id: row.handle }) })
          : json(response, 404, {});
      }
      const linked = (data: Record<string, unknown>, handle: string) => {
        const ref = data.blob_ref as { blob_id?: unknown } | undefined;
        return typeof ref?.blob_id === "string"
          ? { ...data, blob_ref: { ...ref, fetch_url: `/v1/blobs/${ref.blob_id}?instance_id=${encodeURIComponent(handle)}` } }
          : data;
      };
      if (path.startsWith("/v1/streams/") && path.endsWith("/records")) {
        // A credential minted for one connection reads that connection's records.
        const scoped = String(request.headers.authorization ?? "").startsWith("Bearer scoped:") ? String(request.headers.authorization).slice("Bearer scoped:".length) : null;
        const allowed = request.headers.authorization === ownerReadBearer || scoped !== null || (state.flags.clientReads && request.headers.authorization === "Bearer client-token");
        if (!allowed) return json(response, 401, {});
        state.listQueries.push(url.searchParams);
        if (state.flags.listStatus) return json(response, state.flags.listStatus, { error: "broken" });
        // Core's list read defines no instance parameter: like a Core product, the stand-in refuses one.
        if (url.searchParams.has("instance_id")) return json(response, 400, { error: { code: "invalid_request", message: "Unsupported query parameter 'instance_id'" } });
        const stream = decodeURIComponent(path.split("/")[3] ?? "");
        const named = scoped;
        const data = rowsOf(stream)
          .filter((row) => named === null || state.flags.listIgnoresInstance || row.handle === named)
          .map((row) => ({ id: row.id.split("\u0000")[1], data: state.flags.linksBlobs ? linked(row.data, row.handle) : row.data, instance_id: row.handle, ...(state.flags.servesEvidence && { evidence: { profile: "p" } }) }));
        return json(response, 200, { object: "list", data: state.flags.duplicateRows ? [...data, ...data] : data, has_more: false });
      }
      if (path === "/signin") {
        const back = encodeURIComponent(url.searchParams.get("return_to") ?? "/");
        const away = state.flags.signInLinksTo ? `<a id="away" href="${state.flags.signInLinksTo}/help">Help</a>` : "";
        return html(response, 200, `${away}<form method="post" action="/login?return_to=${back}"><input id="pw" name="password"><button id="go" type="submit">Sign in</button></form>`);
      }
      if (path === "/login" && request.method === "POST") {
        state.logins.push(body);
        if (state.flags.loginBroken) return html(response, 200, "<p>Something went wrong.</p>");
        return response.writeHead(302, { location: state.flags.loginRedirectsTo ?? url.searchParams.get("return_to") ?? "/", "set-cookie": "session=ok; Path=/" }).end();
      }
      if (path === "/authorize") {
        if (!signedIn) {
          return response.writeHead(302, { location: `/signin?return_to=${encodeURIComponent(`/authorize${url.search}`)}` }).end();
        }
        if (state.refusing.value) return json(response, 400, { error: "invalid_authorization_details" });
        // A pushed request is opened by its reference: the page takes redirect_uri and state from the pushed body.
        const pushedRef = /^urn:fixture:request:(\d+)$/u.exec(url.searchParams.get("request_uri") ?? "");
        if (url.searchParams.has("request_uri") && !pushedRef) return json(response, 400, { error: "invalid_request_uri" });
        if (pushedRef) {
          const pushed = JSON.parse(state.pushes[Number(pushedRef[1]) - 1] ?? "{}") as { redirect_uri?: string; state?: string };
          url.searchParams.set("redirect_uri", pushed.redirect_uri ?? "");
          url.searchParams.set("state", pushed.state ?? "");
        }
        if (state.flags.consentOn) {
          return response.writeHead(302, { location: `${state.flags.consentOn}/authorize${url.search}` }).end();
        }
        const target = `${url.searchParams.get("redirect_uri")}?code=code-1&state=${url.searchParams.get("state")}`;
        const denied = `${url.searchParams.get("redirect_uri")}?error=access_denied&state=${url.searchParams.get("state")}`;
        // The page names each stream the request asks for (the stream names in its authorization details), else "notes".
        const requested = [...(url.searchParams.get("authorization_details") ?? (pushedRef ? (state.pushes[Number(pushedRef[1]) - 1] ?? "") : "")).matchAll(/"name":\s*"([^"/:]+)"/gu)].map((found) => found[1]);
        const asked = state.flags.consentOmits ? "something" : `${requested.length > 0 ? [...new Set(requested)].join(", ") : "notes"} from fixture-source`;
        const hidden = state.flags.consentHidesNames
          ? `<!-- notes from fixture-source --><script>var shown = "notes fixture-source";</script><span title="notes fixture-source"></span>`
          : "";
        const late = state.flags.consentLate
          ? `<div id="late"></div><script>setTimeout(() => { const d = document.getElementById("late"); d.textContent = ["Shown", "once", "loaded"].join(" "); d.setAttribute("data-ready", "1"); }, 1500);</script>`
          : "";
        const clientBlock = state.flags.consentClient
          ? `<div id="client">${state.flags.consentClientRaw ? state.flags.consentClient : state.flags.consentClient.replace(/</gu, "&lt;")}</div><img id="logo" alt="" src="/logo.png" width="32" height="32">`
          : "";
        return html(
          response,
          200,
          `${clientBlock}${hidden}${late}<p>Share ${state.flags.consentHidesNames ? "something" : state.flags.consentBindsSourceInMarkup ? `Notes from <b>Fixture display name</b><div data-source-id="${SOURCE}"></div>` : asked}?</p><form method="post" action="/decide?to=${encodeURIComponent(state.flags.decideError ? denied : target)}"><input type="checkbox" id="confirm"><button id="approve" type="submit">Approve</button><button id="deny" type="submit" formaction="/decide?to=${encodeURIComponent(denied)}">Deny</button></form>`
        );
      }
      if (path === "/decide") {
        state.redirects.push(url.searchParams.get("to") ?? "");
        return response.writeHead(302, { location: url.searchParams.get("to") ?? "/" }).end();
      }
      if (path === "/logo.png") {
        return response.writeHead(200, { "content-type": "image/png" }).end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
      }
      if (path === "/token") return json(response, 200, { access_token: "client-token", grant_id: "grt_1" });
      return json(response, 404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    ...state,
    get mints() {
      return state.mints;
    },
    origin,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export function parametersFor(): KitParameters {
  return {
    addresses: { authorizationServer: "{listener.HTTP}", resourceServer: "{listener.HTTP}", signIn: "{as}/signin" },
    authorizationEntry: { flow: "authorization-code", pkce: true },
    clients: [{ name: "client", registration: "route" }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    identities: { owner: { credential: "${OWNER_TOKEN}", login: "owner", secret: "${OWNER_PASSWORD}", signIn: "page" } },
    ownerReadScope: { connector_id: "{sourceAlias}" },
    sourceAliases: { [SOURCE]: "fixture-source" },
    routes: {
      clientRegister: {
        method: "POST",
        url: "{as}/register",
        as: "none",
        body: { redirect_uris: ["{peer.client}/callback"] },
        returns: { clientId: "$.client_id" },
      },
      declarationSubmit: { method: "POST", url: "{as}/connectors", as: "owner", body: "{declaration}" },
      blobUpload: {
        method: "POST",
        // `{record.key}` as a kit would write it (adapter contract): every upload, the extra blobs too, names the record.
        url: "{rs}/blobs?connector_id={sourceAlias}&stream={stream}&record_key={record.key}&json_path={blob.path}",
        as: "owner",
        headers: { "content-type": "{blob.contentType}" },
        body: "{blob.text}",
      },
      ingestDelete: {
        method: "DELETE",
        url: "{rs}/v1/streams/{stream}/records/{record.key}?connector_id={sourceAlias}",
        as: "owner",
      },
      ingest: {
        method: "POST",
        url: "{rs}/ingest/{stream}?connector_id={sourceAlias}&instance={instanceId}",
        as: "owner",
        body: { $lines: "records", as: "record", body: { key: "{record.id}", data: "{record.data}" } },
      },
    },
    pages: [
      {
        task: "sign-in",
        match: "{as}/signin*",
        commands: [["text", "id", "pw", "{actor.secret}"], ["click", "id", "go"]],
      },
      { task: "approve", match: "{as}/authorize*", commands: [["click", "id", "confirm"], ["click", "id", "approve"]] },
      { task: "deny", match: "{as}/authorize*", commands: [["click", "id", "deny"]] },
    ],
  };
}

export const runFor = (origin: string, multiInstance = false): KitRun => ({
  bases: { as: origin, rs: origin },
  multiInstance,
  parameters: parametersFor(),
  secrets: { OWNER_TOKEN, OWNER_PASSWORD: "open sesame" },
});

export const browserInstalled = (() => {
  try {
    findBrowser();
    return true;
  } catch (error) {
    if (error instanceof BrowserUnavailable) return false;
    throw error;
  }
})();

