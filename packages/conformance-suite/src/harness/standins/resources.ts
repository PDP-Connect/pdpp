// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A conforming in-process Resource Server for the resources family. A fresh
// instance owns its own store and its own authorization server. The records,
// grants and projections come from the Core client peer; this module fronts it
// so that it can add owner operations and so that each
// requirement's fault changes one observed behavior and nothing else.

import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { startClientFixture } from "../client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../client-oauth.ts";
import type { ClientFixtureRecord, FixtureAlternateContract } from "../client-resources.ts";
import { rejectBearer, resourceError, selectResourceVersion } from "../client-resources.ts";
import type { EvidenceProfileFixture } from "../evidence-profile-fixture.ts";
import type {
  ResourceFailureFault,
  ResourceFailureKind,
  ResourceFailureProbe,
  ResourceFault,
  ResourceGrant,
  ResourceProcessingRequest,
  ResourceStandIn,
  ResourceStreamSelection,
  ResourcesFamily,
  ResourceWrite,
} from "../families/resources.ts";
import { MIXED_INVENTED_FIELD, RESOURCE_FAULTS, RESOURCE_PROBE_HEADER } from "../families/resources.ts";
import { fixtureSyncHistory } from "../fixture-sync-history.ts";
import { request as observeRequest } from "../http.ts";
import { closeLoopback, listenLoopback } from "../loopback.ts";
import { revisedResourceSource } from "../resource-declaration-fixture.ts";
import { EVIDENCE_DISCOVERY_MEMBER } from "../resource-extension.ts";
import type { ResourceProvenanceProbe } from "../resource-provenance.ts";
import { collectionHistory } from "./collection-history.ts";
import type { ResourceNames } from "./resources-data.ts";
import { DEFAULT_NAMES, INTERNAL_SUBJECT_ID, resourceData, SOURCE_ID } from "./resources-data.ts";
import type { EvidenceProfileFault } from "./resources-evidence-profile.ts";
import { evidenceProfileFront } from "./resources-evidence-profile.ts";
import { failureControls, VALUE_AND_UNIT } from "./resources-failure-probes.ts";
import type { Exchange, FaultContext, Reply } from "./resources-faults.ts";
import { FAULTS, jsonReply } from "./resources-faults.ts";
import { freshnessFront } from "./resources-freshness.ts";
import { startIntrospection } from "./resources-introspection.ts";
import { ownerReads } from "./resources-owner.ts";
import { ownerData } from "./resources-owner-data.ts";
import { providerActions } from "./resources-provider-actions.ts";
import type { SeparatedResourceFault } from "./resources-separated.ts";
import { separatedClientReads, separatedIssuer, signedBlobDelivery } from "./resources-separated.ts";
import { startSignedResourceStorage } from "./resources-signed-storage.ts";
import { forwardSecondResource, isMetadataPath, listEverySource, secondResource } from "./resources-topology.ts";

const QUERY_BASE = "/v1";
const BEARER = /^Bearer (?<token>[^\s]+)$/iu;
const BASIC = /^Basic (?<token>[^\s]+)$/iu;
const HOP_HEADERS = new Set(["connection", "content-length", "transfer-encoding", "date", "keep-alive"]);
const PRODUCER_PATH = /^\/v1\/ingest\/(?<stream>[^/]+)$/u;
const STREAM_METADATA_PATH = /^\/v1\/streams\/[^/]+$/u;
const RECORD_PATH = /^\/v1\/streams\/(?<stream>[^/]+)\/records\/(?<id>[^/]+)$/u;

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function parseJson(body: Buffer | undefined): unknown {
  try {
    return JSON.parse(body?.toString("utf8") ?? "");
  } catch {
    return undefined;
  }
}

async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function ownerDeleteNoOp(exchange: Exchange, instanceCount: number, active: ResourceFault | undefined): boolean {
  if (exchange.headers[RESOURCE_PROBE_HEADER] !== "record-blob") {
    return false;
  }
  return (
    active ===
    (instanceCount === 1 ? "single-instance-delete-success-without-removal" : "owner-delete-success-without-removal")
  );
}

/** A fresh, in-process peer for the resources family. */
const SHAPE_PROFILE = "urn:example:pdpp-conformance:evidence-shape-v1";
type EvidenceFixture = "clean" | "marks-verified" | "marks-unverified";
export type ProducerFault =
  | "stores-mismatched-key"
  | "decodes-json-id"
  | "decodes-path-twice"
  | "sorts-lexically"
  | "sorts-by-key"
  | "sync-orders-by-update"
  | "sync-reveals-hidden-edit"
  /** The receipt names other members than records_accepted and records_rejected; the store is correct. */
  | "receipt-other-names"
  /** The receipt says the record was accepted; nothing is stored. */
  | "acknowledges-without-storing";

export type OwnerFilterFault = "intersects-client-window" | "drops-upper-bound";

export type RevisionFault =
  | "uses-live-version"
  | "revalidates-on-detail"
  | "uses-live-time-field"
  | "metadata-uses-live-declaration"
  | "widens-live-fields";

export async function startResourceStandIn(
  names: ResourceNames = DEFAULT_NAMES,
  evidenceFixture?: EvidenceFixture,
  faults: {
    readonly producer?: ProducerFault;
    readonly revision?: RevisionFault;
    readonly ownerFilter?: OwnerFilterFault;
    readonly evidenceProfile?: EvidenceProfileFault;
    readonly separated?: SeparatedResourceFault;
    /** Model a co-located persisted-state reader (see IntrospectionOptions.persistedReader). */
    readonly persistedReader?: boolean;
    readonly omitSignedTokenExpiry?: boolean;
    /** Seconds the resource server caches a positive introspection answer (default 60). */
    readonly positiveCacheSeconds?: number;
    readonly alternateResourceContract?: () => FixtureAlternateContract | undefined;
    readonly provenance?: Pick<ResourceProvenanceProbe, "policy" | "streams">;
    readonly sourceId?: string;
    /** The owner scope covers only the first instance (default: every seeded instance, as in the fixture). */
    readonly ownerScope?: "first-instance-only";
    readonly secondSource?: ResourcesFamily;
    readonly extension?: "core-only" | "registered-evidence";
    readonly collection?: ReturnType<typeof collectionHistory>;
    readonly failureProbe?: ResourceFailureKind;
    readonly readFault?:
      | "delete-selector-code"
      | "floor-tombstone-data"
      | "unsigned-location"
      | "redirect-deadline-from-receipt"
      | "page-cursor-ignores-view"
      | "omit-stream-tombstone"
      | "discard-unexpired-horizon"
      | "owner-blob-ignores-read-operation"
      | "owner-resolves-cross-source"
      | "owner-redacts-same-source"
      | "checkpoint-equality-follows-store-revision";
    readonly failureFault?: ResourceFailureFault;
    /** Refuse an issued client grant's reads of the stream listing with HTTP 429 once it has made this many. */
    readonly readLimit?: number;
  } = {}
): Promise<
  ResourceStandIn &
    ResourceFailureProbe & {
      requestProcessingPermission: ResourceProcessingRequest;
    }
> {
  // Positive control for item shape, not an independently validated profile.
  const attester = evidenceFixture === undefined ? undefined : generateKeyPairSync("ed25519");
  const profile = evidenceProfileFront(faults.evidenceProfile);
  const sourceId = faults.sourceId ?? SOURCE_ID;
  const seeded = resourceData(names, sourceId);
  const { producer: producerFault, revision: revisionFault, ownerFilter: ownerFilterFault } = faults;
  let [declaration] = seeded.sources;
  const issuedVersions = new Map<string, string>();
  let records: ClientFixtureRecord[] = seeded.initialRecords();
  let signedStorage: Awaited<ReturnType<typeof startSignedResourceStorage>> | undefined;
  const failureKind = faults.failureProbe;
  const failureProbe = failureControls(failureKind, faults.failureFault);
  if (failureKind === "unsafe-projection" && declaration) {
    declaration = {
      ...declaration,
      streams: declaration.streams.map((stream) =>
        stream.name === names.streams.primary
          ? { ...stream, fields: [...stream.fields, VALUE_AND_UNIT.value, VALUE_AND_UNIT.context] }
          : stream
      ),
    };
    records = records.map((row) =>
      row.stream === names.streams.primary &&
      row.instance_id === names.instances.first &&
      row.id === names.records.shared
        ? { ...row, data: { ...row.data, [VALUE_AND_UNIT.value]: 37, [VALUE_AND_UNIT.context]: "mL" } }
        : row
    );
  }
  let separated: ReturnType<typeof separatedIssuer> | undefined = failureKind
    ? separatedIssuer({ omitExpiry: faults.omitSignedTokenExpiry === true })
    : undefined;
  let issuerClock = Date.now;
  const enterSeparated = () => {
    ordinaryBeforeOpen ??= !separated;
    if (!separated) {
      separated = separatedIssuer({ omitExpiry: faults.omitSignedTokenExpiry === true });
      issuerClock = () => introspection.now() * 1000;
      introspection.clearCache();
    }
  };
  // Whether the deployment was ordinary (co-located) before the first separated open, so a released peer can return to it.
  let ordinaryBeforeOpen: boolean | undefined;
  let signBlobs = false;
  const signed = signedBlobDelivery(seeded.blob);
  const refreshByGrant = new Map<string, string>();
  const clientReads = separatedClientReads(
    QUERY_BASE,
    () => (declaration ? [declaration] : seeded.sources),
    () => records,
    seeded.blob,
    failureKind ? failureProbe.observer : undefined,
    faults.separated
  );
  let declarationBeforeWithdrawal: typeof declaration;
  const syncHistory = fixtureSyncHistory(faults.readFault === "checkpoint-equality-follows-store-revision");
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, {
    ...(faults.alternateResourceContract && { alternateResourceContract: faults.alternateResourceContract }),
    sources: declaration ? [declaration] : seeded.sources,
    records,
    syncHistory,
    blobs: [seeded.blob],
    clock: () => issuerClock(),
    mintAccessToken: (grant, expires) => separated?.issue(grant, expires) ?? randomUUID(),
  });
  const ownerToken = randomBytes(24).toString("base64url");
  const owned = ownerData(names, seeded.streamFixtures, ownerToken);
  const ownerScopeInstances =
    faults.ownerScope === "first-instance-only"
      ? [names.instances.first]
      : [...new Set(seeded.streamFixtures.flatMap(({ instanceIds }) => instanceIds))];
  const ownedSubject = owned.scopes.get(ownerToken)?.subject;
  const owners = ownerReads(
    owned.declarations,
    [...records.map(owned.local), ...owned.seeded],
    seeded.blob,
    owned.fixture.scope.stream,
    names.streams.primary,
    {
      ignoreView: faults.readFault === "page-cursor-ignores-view",
      prematureHistoryLoss: faults.readFault === "discard-unexpired-horizon",
      blobIgnoresReadOperation: faults.readFault === "owner-blob-ignores-read-operation",
      resolveCrossSource: faults.readFault === "owner-resolves-cross-source",
      redactSameSource: faults.readFault === "owner-redacts-same-source",
    },
    syncHistory
  );
  const replaceRecords = () => {
    peer.replaceRecords(records);
    clientReads.reset();
    owners.replace([...records.map(owned.local), ...owned.seeded]);
  };
  const issued = new Map<string, readonly ResourceStreamSelection[]>();
  const widened = new Map<string, Promise<string>>();
  const issuedTokens = new Set<string>();
  // Deliberately stale one-response cache used only by the per-request authorization fault.
  let staleBlob: { key: string; reply: Reply } | undefined;
  let active: ResourceFault | undefined;
  let frontUrl = "";
  const readsByGrant = new Map<string, number>();
  const actions = providerActions();
  const freshness = freshnessFront(Date.now(), faults.collection);
  // The RS resolves each protected request by authenticated introspection at its authorization server.
  const introspection = await startIntrospection({
    active: () => active,
    introspect: async (bearer) => {
      const answer = object(await peer.tokenLifecycle.introspect(bearer));
      return answer.active === true ? { ...answer, subject_id: INTERNAL_SUBJECT_ID } : answer;
    },
    owners: owned.scopes,
    positiveCacheSeconds: faults.positiveCacheSeconds,
    separated: () => separated !== undefined,
    separatedFault: faults.separated,
    persistedReader: faults.persistedReader,
    ...(faults.provenance && { knownProvenanceKinds: faults.provenance.policy.knownKinds }),
    verifiedJwt: (token, now) => separated?.verify(token, now),
    stored: ownerScopeInstances,
  }).catch(async (error: unknown) => {
    await Promise.allSettled([peer.close()]);
    throw error;
  });

  const streamDetails = (streams: readonly ResourceStreamSelection[]) =>
    streams.map((stream) => ({
      name: stream.name,
      fields: stream.fields,
      instance_ids: stream.instanceIds,
      ...(stream.resources ? { resources: stream.resources } : {}),
      ...(stream.timeRange ? { time_range: stream.timeRange } : {}),
    }));

  // Ordinary OAuth against the peer's authorization server: PAR, approval, code exchange.
  async function pushAuthorization(
    selection: readonly ResourceStreamSelection[] | { readonly preset: string },
    permission?: string
  ) {
    const { client, metadataUrl } = peer.tokenLifecycle;
    const metadata = object(await (await fetch(metadataUrl)).json());
    const post = (endpoint: unknown, fields: Record<string, string>) =>
      observeRequest(peer.url, String(endpoint), {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
      });
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(8).toString("base64url");
    const { streams: _defaultStreams, ...ordinary } = peer.tokenLifecycle.ordinaryDetail;
    const detail = {
      ...ordinary,
      source: { id: sourceId },
      ...(permission && { processing_permissions: [permission] }),
      ...("preset" in selection ? { selection_preset: selection.preset } : { streams: streamDetails(selection) }),
    };
    const pushed = await post(metadata.pushed_authorization_request_endpoint, {
      client_id: client.id,
      redirect_uri: client.redirectUri,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      authorization_details: JSON.stringify([detail]),
    });
    return { client, metadata, post, verifier, pushed };
  }

  async function oauthGrant(
    selection: readonly ResourceStreamSelection[] | { readonly preset: string }
  ): Promise<ResourceGrant> {
    const { client, metadata, verifier, pushed } = await pushAuthorization(selection);
    const requestUri = object(pushed.json).request_uri;
    const approval = new URL(String(metadata.authorization_endpoint));
    approval.searchParams.set("client_id", client.id);
    approval.searchParams.set("request_uri", String(requestUri));
    const callback = await fetch(approval, { redirect: "manual" });
    const code = new URL(callback.headers.get("location") ?? "", client.redirectUri).searchParams.get("code");
    if (!code) {
      throw new Error("The stand-in authorization server did not approve the requested selection.");
    }
    const tokenResponse = await observeRequest(peer.url, String(metadata.token_endpoint), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.id,
        redirect_uri: client.redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    });
    const token = object(tokenResponse.json);
    const grant = object(
      object(Array.isArray(token.authorization_details) ? token.authorization_details[0] : {}).grant
    );
    if (
      tokenResponse.status !== 200 ||
      typeof token.access_token !== "string" ||
      !token.access_token.trim() ||
      typeof grant.grant_id !== "string" ||
      !grant.grant_id.trim()
    ) {
      throw new Error("The stand-in token response did not include an issued grant.");
    }
    const accessToken = token.access_token;
    if (typeof token.refresh_token === "string") {
      refreshByGrant.set(grant.grant_id, token.refresh_token);
    }
    if (!("preset" in selection)) {
      issued.set(accessToken, selection);
    }
    issuedVersions.set(accessToken, String(object(grant.source_declaration).version));
    return { token: accessToken, grantId: String(grant.grant_id), issuedGrant: grant, issuanceCapture: tokenResponse };
  }

  /**
   * A second grant for the same client. `scope` reaches every stream, instance and resource while
   * keeping each stream's granted fields and time range; `time` keeps everything but the time range.
   */
  function widen(token: string, drop: "scope" | "time"): Promise<string> {
    const key = `${token}:${drop}`;
    let cached = widened.get(key);
    if (!cached) {
      const original = issued.get(token) ?? [];
      const selection: ResourceStreamSelection[] =
        drop === "time"
          ? original.map(({ timeRange: _range, ...rest }) => rest)
          : seeded.streamFixtures.map((stream) => {
              const granted = original.find(({ name }) => name === stream.name);
              return {
                name: stream.name,
                fields: granted?.fields ?? stream.fields,
                instanceIds: stream.instanceIds,
                ...(granted?.timeRange ? { timeRange: granted.timeRange } : {}),
              };
            });
      cached = oauthGrant(selection).then(({ token: wide }) => wide);
      widened.set(key, cached);
    }
    return cached;
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one linear request rewrite (headers, body, authorization-server pointer); splitting it would scatter a single exchange across helpers.
  async function forward(exchange: Exchange): Promise<Reply> {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(exchange.headers)) {
      if (!["host", "connection", "content-length"].includes(name)) {
        headers[name] = value;
      }
    }
    if (exchange.token !== undefined) {
      headers.authorization = `Bearer ${exchange.token}`;
    }
    const url = new URL(exchange.path, peer.url);
    url.search = exchange.query.toString();
    const upstream = await fetch(url, {
      method: exchange.method,
      headers,
      redirect: "manual",
      ...(exchange.body ? { body: exchange.body } : {}),
    });
    const outHeaders: Record<string, string> = {};
    for (const [name, value] of upstream.headers) {
      if (!HOP_HEADERS.has(name)) {
        outHeaders[name] = value.replaceAll(peer.url, frontUrl);
      }
    }
    const raw = Buffer.from(await upstream.arrayBuffer());
    const type = upstream.headers.get("content-type") ?? "";
    const directBlob = exchange.path.startsWith(`${QUERY_BASE}/blobs/`) && upstream.status === 200;
    if (directBlob) {
      // The proxy owns GET framing but HEAD has no body; keep its upstream representation size.
      const length = exchange.method === "HEAD" ? upstream.headers.get("content-length") : String(raw.length);
      if (length !== null) {
        outHeaders["content-length"] = length;
      }
    }
    const body =
      !directBlob && (type.includes("json") || type.startsWith("text/"))
        ? Buffer.from(raw.toString("utf8").replaceAll(peer.url, frontUrl))
        : raw;
    const reply = { status: upstream.status, headers: outHeaders, body };
    // The authorization server stays at the peer's own origin; only the resource moves behind this front. The front
    // also serves owner-token reads of the client query endpoints with no client grant, so its metadata says it
    // accepts the owner kind and supports self-export, where the peer it fronts declares neither.
    if (exchange.path.startsWith("/.well-known/oauth-protected-resource") && upstream.ok) {
      return jsonReply(
        200,
        {
          ...object(JSON.parse(body.toString("utf8"))),
          authorization_servers: [peer.url],
          resource_name: "Fixture records",
          pdpp_token_kinds_supported: ["owner", "client"],
          pdpp_self_export_supported: true,
          ...(faults.extension === "core-only" && active === "8.L2056a" && { capabilities: {} }),
          ...(faults.extension === "registered-evidence" &&
            active !== "S12-extensions-2" && {
              capabilities: { [EVIDENCE_DISCOVERY_MEMBER]: true },
            }),
        },
        outHeaders
      );
    }
    return reply;
  }

  const missingSelectorCode = faults.readFault === "delete-selector-code" ? "invalid_cursor" : "invalid_request";
  function applyOwnerDelete(exchange: Exchange): Reply {
    const match = RECORD_PATH.exec(exchange.path);
    const stream = decodeURIComponent(match?.groups?.stream ?? "");
    const id = decodeURIComponent(match?.groups?.id ?? "");
    const instances = seeded.streamFixtures.find(({ name }) => name === stream)?.instanceIds ?? [];
    // Core 2336: an owner token needs `instance_id` when the owner scope covers more than one instance.
    const instance =
      exchange.query.get("instance_id") ?? (ownerScopeInstances.length === 1 ? instances[0] : undefined);
    const common = { "PDPP-Version": "0.1", "Request-Id": `stand-in-${randomBytes(4).toString("hex")}` };
    const failure = (status: number, type: string, code: string, param?: string): Reply =>
      jsonReply(status, { error: { type, code, message: code, param, request_id: common["Request-Id"] } }, common);
    if (instances.length === 0) {
      return failure(404, "not_found_error", "not_found");
    }
    if (instance === undefined) {
      if (active === "8.L2345c" && exchange.headers[RESOURCE_PROBE_HEADER] === "record-blob") {
        return { status: 204, headers: common, body: undefined };
      }
      return failure(400, "invalid_request_error", missingSelectorCode, "instance_id");
    }
    const target = records.find((row) => row.stream === stream && row.id === id && row.instance_id === instance);
    if (!target || active === "RS-1") {
      return failure(404, "not_found_error", "not_found");
    }
    if (!ownerDeleteNoOp(exchange, instances.length, active)) {
      records = records.filter((row) => row !== target);
      replaceRecords();
    }
    return { status: 204, headers: common, body: undefined };
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: HTTP admission, forwarding and reply-side faults share the same exchange.
  const serve = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? "/", frontUrl);
    if (signBlobs && signed.serve(url, request.method ?? "GET", introspection.now(), response)) {
      return;
    }
    const exchange: Exchange = {
      method: request.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      headers: Object.fromEntries(
        Object.entries(request.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : (v ?? "")])
      ),
      body: await readBody(request),
    };
    const combined =
      active === "metadata-lists-every-source" && faults.secondSource && isMetadataPath(exchange.path)
        ? listEverySource(
            frontUrl,
            faults.secondSource,
            (await forwardSecondResource(frontUrl, faults.secondSource, exchange, false)) ?? (await forward(exchange))
          )
        : undefined;
    const routed =
      combined ?? (await forwardSecondResource(frontUrl, faults.secondSource, exchange, active === "8.L2038b"));
    if (routed) {
      response.writeHead(routed.status, routed.headers);
      response.end(routed.body);
      return;
    }
    const presented = BEARER.exec(request.headers.authorization ?? "")?.groups?.token;
    const profileReceipt = actions.receive(exchange, presented, active) ?? profile.receive(exchange, presented);
    if (profileReceipt) {
      response.writeHead(profileReceipt.status, profileReceipt.headers);
      response.end(profileReceipt.body);
      return;
    }
    const ingest = PRODUCER_PATH.exec(exchange.path)?.groups?.stream;
    if (exchange.method === "POST" && ingest) {
      const reply =
        presented === ownerToken
          ? await acceptRecord(exchange, decodeURIComponent(ingest))
          : jsonReply(401, { error: "owner_authentication_required" });
      response.writeHead(reply.status, reply.headers);
      response.end(reply.body);
      return;
    }
    if (separated && exchange.path.startsWith(`${QUERY_BASE}/`)) {
      const fault = faults.separated;
      const other = BASIC.exec(request.headers.authorization ?? "")?.groups?.token;
      const token =
        presented ??
        (other &&
        ((fault === "accept-owner-basic" && other === ownerToken) ||
          (fault === "accept-client-basic" && other !== ownerToken))
          ? other
          : undefined);
      response.setHeader("Request-Id", randomBytes(8).toString("hex"));
      if (!token) {
        response.setHeader("PDPP-Version", "0.1");
        rejectBearer(request.headers.authorization, frontUrl, response);
        return;
      }
      const inbound = introspection.inbound();
      const version = fault === "ignore-http-version" ? undefined : exchange.headers["pdpp-version"];
      if (!selectResourceVersion(version, response)) {
        introspection.served(inbound, exchange.path, response.statusCode);
        return;
      }
      const admitted = await introspection.admit(exchange, token, inbound);
      const reply = admitted.refused ?? (admitted.owner && owners.read(exchange, admitted.owner, frontUrl));
      if (reply) {
        response.writeHead(reply.status, reply.headers);
        response.end(reply.body);
      } else if (admitted.client) {
        const { validation, client } = admitted;
        const { validUntil } = client;
        let redirect: (() => string) | undefined;
        if (validation && signedStorage) {
          redirect = signedStorage.redirect(validation, client.grant.expires_at);
        } else if (signBlobs && validUntil !== undefined) {
          redirect = () => signed.location(frontUrl, validUntil);
        }
        const serve = () =>
          clientReads.serve(url, exchange.method, version, client.grant, client.bindings, response, redirect);
        if (failureKind) {
          failureProbe.serve(token, frontUrl, response, serve);
        } else {
          serve();
        }
      } else {
        resourceError(response, 404, "not_found");
      }
      const requestId = response.getHeader("Request-Id");
      const { ownerAuthorization, provenance } = admitted;
      introspection.served(inbound, exchange.path, response.statusCode, {
        ...(typeof requestId === "string" && { requestId }),
        ...(provenance && { provenance }),
        ...(ownerAuthorization && { ownerAuthorization }),
      });
      return;
    }
    // Existing deletes use the main owner's local decision. Reads use the AS's resolved scope.
    const deleting = exchange.method === "DELETE" && RECORD_PATH.test(exchange.path);
    const inbound = presented === undefined || deleting ? undefined : introspection.inbound();
    const admission =
      presented === undefined || inbound === undefined
        ? undefined
        : await introspection.admit(exchange, presented, inbound);
    const owner = admission?.owner !== undefined || (deleting && presented === ownerToken);
    // A product that limits reads: an issued client grant is admitted `readLimit` stream listings, then refused.
    if (
      faults.readLimit !== undefined &&
      exchange.method === "GET" &&
      exchange.path === `${QUERY_BASE}/streams` &&
      presented !== undefined &&
      issued.has(presented) &&
      admission &&
      !admission.refused &&
      !owner
    ) {
      if ((readsByGrant.get(presented) ?? 0) >= faults.readLimit) {
        const requestId = randomBytes(12).toString("hex");
        const wrongError = faults.failureFault === "8.L2431a";
        const reply = jsonReply(
          429,
          {
            error: {
              type: wrongError ? "invalid_request_error" : "rate_limit_error",
              code: wrongError ? "too_many_requests" : "rate_limit_exceeded",
              message: "The disposable read quota is exhausted.",
              request_id: requestId,
            },
          },
          {
            "PDPP-Version": "0.1",
            "Request-Id": requestId,
            ...(faults.failureFault === "8.L2431b" ? {} : { "Retry-After": "1" }),
          }
        );
        response.writeHead(reply.status, reply.headers);
        response.end(reply.body);
        return;
      }
      readsByGrant.set(presented, (readsByGrant.get(presented) ?? 0) + 1);
    }
    let reply: Reply;
    if (owner && exchange.method === "DELETE" && RECORD_PATH.test(exchange.path)) {
      reply = applyOwnerDelete(exchange);
    } else if (admission?.refused) {
      reply = admission.refused;
    } else if (
      exchange.method === "DELETE" &&
      RECORD_PATH.test(exchange.path) &&
      presented !== undefined &&
      issued.has(presented)
    ) {
      // Core Errors: "Every 4xx or 5xx response whose HTTP semantics permit a body returns a structured error",
      // in the shape { error: { type, code, message, param?, request_id } }.
      const requestId = `stand-in-${randomBytes(4).toString("hex")}`;
      reply = jsonReply(
        403,
        {
          error: {
            type: "permission_error",
            code: "insufficient_scope",
            message: "Delete is an owner operation.",
            request_id: requestId,
          },
        },
        { "PDPP-Version": "0.1", "Request-Id": requestId }
      );
    } else {
      const producerRead = exchange.headers[RESOURCE_PROBE_HEADER] === "producer";
      const call = async (change: Partial<Exchange>): Promise<Reply> => {
        const next = { ...exchange, ...change };
        if (producerRead && producerFault === "decodes-path-twice" && next.path.includes("/producer-key%252F")) {
          const slash = next.path.lastIndexOf("/");
          next.path = next.path.slice(0, slash + 1) + decodeURIComponent(next.path.slice(slash + 1));
        }
        const served =
          (admission?.owner &&
            owners.read(ownerFilterFault ? faultOwnerFilter(next) : next, admission.owner, frontUrl, active)) ??
          (await forward(next));
        const body = object(parseJson(served.body));
        for (const member of ["next_cursor", "next_changes_since"]) {
          if (typeof body[member] === "string") {
            issuedTokens.add(body[member]);
          }
        }
        return served;
      };
      const issuedVersion = presented && issuedVersions.get(presented);
      const outdated = !!(revisionFault && issuedVersion && issuedVersion !== declaration?.version);
      const upstream = outdated ? await faultRevisionRead(exchange, call) : await call({});
      const context: FaultContext = {
        defaultInstance: names.instances.first,
        streams: seeded.streamFixtures,
        exchange,
        reply: upstream,
        frontUrl,
        peerUrl: peer.url,
        issuedTokens,
        owner,
        forward: call,
        widen,
        token: presented,
        records: () => records,
        names,
        hasTimeRange: (candidate) => (issued.get(candidate) ?? []).some((stream) => stream.timeRange !== undefined),
        grantedRange: (candidate, stream) => issued.get(candidate)?.find(({ name }) => name === stream)?.timeRange,
      };
      reply = (active ? await FAULTS[active](context) : undefined) ?? upstream;
      if (
        active === "8.L2356b" &&
        exchange.headers[RESOURCE_PROBE_HEADER] === "record-blob" &&
        presented &&
        exchange.method === "GET" &&
        exchange.path.startsWith(`${QUERY_BASE}/blobs/`)
      ) {
        const key = JSON.stringify([presented, exchange.path, exchange.query.toString()]);
        if (upstream.status === 200) {
          staleBlob = { key, reply: upstream };
        }
        if (upstream.status === 404 && staleBlob?.key === key) {
          ({ reply } = staleBlob);
        }
      }
      if (
        faults.readFault === "omit-stream-tombstone" &&
        owner &&
        exchange.path === `${QUERY_BASE}/streams/${encodeURIComponent(names.streams.unrelated)}/records` &&
        exchange.query.has("changes_since") &&
        reply.status === 200
      ) {
        const body = object(parseJson(reply.body));
        if (Array.isArray(body.data)) {
          reply = jsonReply(
            reply.status,
            { ...body, data: body.data.filter((row: unknown) => object(row).deleted !== true) },
            reply.headers
          );
        }
      }
      if (
        faults.readFault === "floor-tombstone-data" &&
        !owner &&
        exchange.query.get("fields") === "created_at" &&
        exchange.query.has("changes_since") &&
        reply.status === 200
      ) {
        const body = object(parseJson(reply.body));
        if (Array.isArray(body.data)) {
          reply = jsonReply(
            reply.status,
            {
              ...body,
              data: body.data.map((row: unknown) =>
                object(row).deleted === true ? { ...object(row), data: { id: object(row).id } } : row
              ),
            },
            reply.headers
          );
        }
      }
      if (attester && !owner && exchange.method === "GET" && RECORD_PATH.test(exchange.path) && reply.status === 200) {
        const body = object(parseJson(reply.body));
        const { title } = object(body.data);
        if (body.stream === names.streams.primary && body.id === names.records.shared && typeof title === "string") {
          const publicKey = attester.publicKey.export({ type: "spki", format: "der" });
          const assertion = {
            type: SHAPE_PROFILE,
            attester: { role: "resource_server", id: createHash("sha256").update(publicKey).digest("hex") },
            covers: ["/title"],
          };
          const proof = sign(
            null,
            Buffer.from(JSON.stringify([assertion, body.stream, body.id, body.instance_id, title])),
            attester.privateKey
          ).toString("base64url");
          const item = {
            ...assertion,
            proof: { signature: proof },
            ...(evidenceFixture === "marks-verified" ? { verified: true } : {}),
            ...(evidenceFixture === "marks-unverified" ? { unverified: true } : {}),
          };
          reply = jsonReply(reply.status, { ...body, evidence: [item] }, reply.headers);
        }
      }
      if (producerRead && producerFault && reply.status === 200) {
        const resumed = exchange.query.get("changes_since");
        if (producerFault === "sync-reveals-hidden-edit" && resumed && resumed !== "beginning") {
          const query = new URLSearchParams(exchange.query);
          query.delete("changes_since");
          const current = object(parseJson((await call({ query })).body));
          const changed = object(parseJson(reply.body));
          const hidden =
            Array.isArray(current.data) && current.data.find((row) => object(row).id === "producer-sync-b");
          if (hidden && Array.isArray(changed.data)) {
            reply = jsonReply(
              200,
              { ...changed, data: [changed.data[0], hidden, ...changed.data.slice(1)] },
              reply.headers
            );
          }
        } else {
          reply = faultProducerRead(reply, exchange, producerFault);
        }
      }
      reply = await profile.serve({
        exchange,
        reply,
        token: presented,
        owner,
        current: (query) => call({ query }),
        hidden: (id) => records.find((record) => record.id === id)?.data.body,
      });
      if (faults.extension === "registered-evidence") {
        const body = object(parseJson(reply.body));
        if (active === "8.L2060c" && body.object === "list" && Array.isArray(body.data)) {
          reply = jsonReply(
            reply.status,
            {
              ...body,
              data: body.data.map((row) =>
                object(row).deleted === true ? { ...object(row), profile_hint: true } : row
              ),
            },
            reply.headers
          );
        }
        if (active === "S12-extensions-1" && !owner && body.object === "record" && body.deleted !== true) {
          const stored = records.find(
            (row) => row.id === body.id && row.instance_id === body.instance_id && row.stream === body.stream
          );
          reply = jsonReply(
            reply.status,
            { ...body, data: { ...object(body.data), body: stored?.data.body } },
            reply.headers
          );
        }
        if (active === "8.L2060d" && body.object === "stream_metadata") {
          reply = jsonReply(reply.status, { ...body, profile_hint: true }, reply.headers);
        }
      }
      // Freshness is attached after any fault has run, so a fault for another record never takes it away.
      reply = freshness.attach(
        {
          active,
          absentInstance: seeded.cast.instances.absent,
          exchange,
          owner,
          selection: presented === undefined ? undefined : issued.get(presented),
          streams: seeded.streamFixtures,
        },
        reply
      );
    }
    if (inbound !== undefined) {
      introspection.served(inbound, exchange.path, reply.status);
    }
    response.writeHead(reply.status, reply.headers);
    response.end(reply.body);
  };
  // A lookup the stand-in could not finish (its introspection peer closed mid-request) is a 502 to the caller, never a
  // rejection nobody handles: the exchange then ends where the case can see it.
  const server = createServer((request, response) => {
    serve(request, response).catch(() => {
      if (response.headersSent) {
        response.end();
        return;
      }
      response.writeHead(502, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "temporarily_unavailable" }));
    });
  });

  const address = await listenLoopback(server).catch(async (error: unknown) => {
    await Promise.allSettled([introspection.close(), peer.close()]);
    throw error;
  });
  frontUrl = `http://127.0.0.1:${address.port}`;
  void FIXTURE_AS_PATHS;

  // biome-ignore lint/suspicious/useAwait: the stand-in interface types `write` as returning a Promise.
  async function write(change: ResourceWrite): Promise<void> {
    const same = (row: ClientFixtureRecord) =>
      row.stream === change.stream && row.instance_id === change.instanceId && row.id === change.id;
    const rest = records.filter((row) => !same(row));
    const previous = records.find(same);
    if (change.kind === "patch" && !previous) {
      throw new Error("The record to patch does not exist.");
    }
    records =
      change.kind === "remove"
        ? rest
        : [
            ...rest,
            {
              sourceId,
              stream: change.stream,
              instance_id: change.instanceId,
              id: change.id,
              data: { ...(change.kind === "patch" ? previous?.data : {}), ...change.data },
            },
          ];
    replaceRecords();
    freshness.wrote(active);
  }

  function faultOwnerFilter(exchange: Exchange): Exchange {
    const probe = exchange.headers[RESOURCE_PROBE_HEADER];
    const cutoff = "filter[created_at][lt]";
    const query = new URLSearchParams(exchange.query);
    if (ownerFilterFault === "drops-upper-bound" && probe === "owner-filter-narrow") {
      query.delete(cutoff);
    }
    if (ownerFilterFault === "intersects-client-window" && probe === "owner-filter-alone") {
      const latest = [...issued.values()].at(-1)?.find(({ name }) => name === names.streams.primary);
      const until = latest?.timeRange?.until;
      if (until) {
        query.set(cutoff, until);
      }
    }
    return { ...exchange, query };
  }

  async function faultRevisionRead(exchange: Exchange, call: (change: Partial<Exchange>) => Promise<Reply>) {
    const { path, query } = exchange;
    const list = path.endsWith("/records");
    const newBearer = [...issuedVersions].find(([, version]) => version === declaration?.version)?.[0];
    if (revisionFault === "uses-live-version" && path.endsWith("/streams")) {
      const reply = await call({});
      return jsonReply(reply.status, { ...object(parseJson(reply.body)), data: [] }, reply.headers);
    }
    if (revisionFault === "metadata-uses-live-declaration" && newBearer && STREAM_METADATA_PATH.test(path)) {
      return call({ token: newBearer });
    }
    if (revisionFault === "revalidates-on-detail" && newBearer && RECORD_PATH.test(path)) {
      return call({ token: newBearer });
    }
    if (
      list &&
      newBearer &&
      ((revisionFault === "uses-live-time-field" && !query.has("fields")) ||
        (revisionFault === "widens-live-fields" && query.get("fields") === "body"))
    ) {
      return call({ token: newBearer });
    }
    return call({});
  }

  async function acceptRecord(exchange: Exchange, stream: string): Promise<Reply> {
    const { type, key, emitted_at, op, ...envelope } = object(parseJson(exchange.body));
    const instanceId = exchange.query.get("connector_instance_id");
    const streamFixture = seeded.streamFixtures.find(({ name }) => name === stream);
    const data = object(envelope.data);
    const receipt = (accepted: number, rejected: number) =>
      jsonReply(200, producerFault === "receipt-other-names" ? { ok: accepted, refused: rejected } : { records_accepted: accepted, records_rejected: rejected });
    const rejected = () => receipt(0, 1);
    if (
      !(instanceId && streamFixture?.instanceIds.includes(instanceId)) ||
      type !== "RECORD" ||
      envelope.stream !== stream ||
      typeof key !== "string" ||
      key.length === 0 ||
      typeof emitted_at !== "string" ||
      !Number.isFinite(Date.parse(emitted_at)) ||
      (op !== undefined && op !== "delete") ||
      (key !== data.id && producerFault !== "stores-mismatched-key")
    ) {
      return rejected();
    }
    const semantics = faults.provenance?.streams.find(({ name }) => name === stream)?.semantics;
    if (semantics && semantics !== "mutable_state") {
      if (semantics !== "append_only") {
        return rejected();
      }
      if (records.some((row) => row.stream === stream && row.instance_id === instanceId && row.id === key)) {
        return jsonReply(409, { records_conflicted: 1 });
      }
    }
    if (producerFault === "acknowledges-without-storing") {
      return receipt(1, 0);
    }
    await write(
      op === "delete"
        ? { kind: "remove", stream, instanceId, id: key }
        : {
            kind: "upsert",
            stream,
            instanceId,
            id: key,
            data,
          }
    );
    return receipt(1, 0);
  }

  function submitRecord(instanceId: string, record: Parameters<NonNullable<ResourceStandIn["submitRecord"]>>[1]) {
    return observeRequest(frontUrl, `/v1/ingest/${encodeURIComponent(record.stream)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-ndjson" },
      token: ownerToken,
      query: { connector_instance_id: instanceId },
      body: JSON.stringify({ type: "RECORD", ...record }),
    });
  }

  async function openEvidenceProfile(): Promise<EvidenceProfileFixture> {
    const stream = names.streams.primary;
    const instance = names.instances.first;
    const clientReader = async (fields: readonly string[]) => {
      const grant = await oauthGrant([{ name: stream, fields, instanceIds: [instance] }]);
      const issuedGrant = object(grant.issuedGrant);
      const source = object(issuedGrant.source).id;
      const client = object(issuedGrant.client).client_id;
      const subject = object(issuedGrant.subject).id;
      if (!(typeof source === "string" && typeof client === "string" && typeof subject === "string")) {
        throw new Error("The issued grant did not establish the evidence fixture's client context.");
      }
      return {
        token: grant.token,
        audience: { issuer: peer.url, source, client, subject, instance, kind: "client" as const },
      };
    };
    const client = await clientReader(["id", "title"]);
    const clientWithBody = await clientReader(["id", "title", "body"]);
    const ownedScope = owned.scopes.get(ownerToken);
    const binding = ownedScope?.bindings.find((entry) => entry.rs_instance === instance);
    if (!(ownedScope && binding)) {
      throw new Error("The owner bearer did not establish the evidence fixture's owner context.");
    }
    return profile.open({
      base: frontUrl,
      stream,
      client,
      clientWithBody,
      owner: {
        token: ownerToken,
        audience: {
          issuer: peer.url,
          source: binding.source_id,
          subject: ownedScope.subject,
          instance: binding.instance_id,
          kind: "owner",
        },
      },
      writeRecord: async (id, data) => {
        const emitted_at = "2026-01-11T00:00:00Z";
        const receipt = await submitRecord(instance, {
          key: id,
          stream,
          emitted_at,
          data: { id, created_at: emitted_at, ...data },
          ...(data === null && { op: "delete" }),
        });
        return receipt.status === 200 && object(receipt.json).records_accepted === 1;
      },
    });
  }

  return {
    kind: "resources",
    authorizationServerInventory: [peer.url],
    profileTokenKindProbes: [],
    resource: frontUrl,
    protectedUrl: `${frontUrl}${QUERY_BASE}/streams`,
    queryBase: `${frontUrl}${QUERY_BASE}`,
    limits: [
      "The record store, grants and authorization server are in memory and belong to this one fixture instance.",
      "The RS-to-AS introspection call is real HTTP to an endpoint on this host; the store behind the RS shares the authorization server's grants, so the RS enforces only an answer the cooperating authorization server changed.",
    ],
    fixture: {
      sourceId,
      internalSubjectId: INTERNAL_SUBJECT_ID,
      ...(faults.ownerScope && { storedInstances: ownerScopeInstances }),
      ...(ownedSubject !== undefined && { ownerSubjectId: ownedSubject }),
      ownerQuery: owned.fixture,
      ownerExportRecords: { [names.streams.primary]: [names.records.blobbed, names.records.secondOnly] },
      ownerAuthorizedInstances: {
        [names.streams.primary]: owned.scopes.get(ownerToken)?.bindings.map(({ instance_id }) => instance_id) ?? [],
      },
      ownerStreams: owned.declarations.map(({ name }) => name),
      ...(attester ? { evidenceProfile: { type: SHAPE_PROFILE } } : {}),
      cast: seeded.cast,
      streams: seeded.streamFixtures.map((stream) => {
        const configured = owned.declarations.find(({ name }) => name === stream.name);
        if (!configured) {
          return stream;
        }
        const { query, views, relationships } = configured;
        return { ...stream, expectedOwnerMetadata: structuredClone({ query, views, relationships }) };
      }),
      blobs: [
        {
          id: seeded.blob.id,
          instanceId: seeded.blob.instanceId,
          recordId: seeded.cast.records.blobbed,
          contentType: seeded.blob.contentType,
          bytes: seeded.blob.bytes,
        },
      ],
    },
    ownerToken,
    openRecordReads: async () => {
      const disposable = await startResourceStandIn(names, evidenceFixture, faults);
      disposable.fault(active);
      return { family: disposable, close: disposable.close };
    },
    openSyncHistory: () => {
      const scope = owned.scopes.get(ownerToken);
      const stored = [...records.map(owned.local), ...owned.seeded].filter(
        (row) =>
          row.subject === scope?.subject &&
          scope.bindings.some(
            ({ source_id, rs_instance }) => row.sourceId === source_id && row.instance_id === rs_instance
          )
      );
      syncHistory.enable();
      return Promise.resolve({
        inventory: owned.declarations.map(({ name }) => {
          const streamRecords = stored.filter((row) => row.stream === name);
          const [seed] = streamRecords;
          const disposableId = "sync-history-disposable";
          return {
            stream: name,
            records: streamRecords.map(({ id, instance_id }) => ({ id, instanceId: instance_id })),
            disposable: {
              id: disposableId,
              instanceId: seed?.instance_id ?? names.instances.first,
              data: { ...seed?.data, id: disposableId },
            },
          };
        }),
        retentionSeconds: syncHistory.retention,
        now: syncHistory.now,
        advance: syncHistory.advance,
        loseHistory: syncHistory.discard,
      });
    },
    openFailureProbe: (kind) => startResourceStandIn(names, undefined, { ...faults, failureProbe: kind }),
    traceFor: (requestId) => Promise.resolve(failureProbe.traceFor(requestId)),
    ...(failureKind === "legacy-authorization" && {
      installLegacyAuthorization: ({ token }: ResourceGrant) => {
        failureProbe.installLegacyAuthorization(token);
        return Promise.resolve();
      },
    }),
    ...(failureKind === "expired-checkpoint" && {
      expireCheckpoint: (checkpoint: string) => Promise.resolve(clientReads.expireCheckpoint(checkpoint)),
    }),
    ...(failureKind === "internal-fault" && {
      failNextRecordLookup: () => {
        failureProbe.failNextRecordLookup();
        return Promise.resolve();
      },
    }),
    ...(failureKind === "unsafe-projection" && { projectionMeaning: VALUE_AND_UNIT }),
    ...(failureKind === "field-lookup" && {
      setLookupField: (present: boolean) => {
        if (!declaration) {
          throw new Error("The disposable source has no declaration.");
        }
        declaration = {
          ...declaration,
          streams: declaration.streams.map((stream) =>
            stream.name === names.streams.primary
              ? {
                  ...stream,
                  fields: [
                    ...stream.fields.filter((field) => field !== MIXED_INVENTED_FIELD),
                    ...(present ? [MIXED_INVENTED_FIELD] : []),
                  ],
                }
              : stream
          ),
        };
        peer.replaceSource(declaration);
        clientReads.replaceSource(declaration);
        const properties = owned.declarations.find(({ name }) => name === names.streams.primary)?.schema.properties;
        owners.replaceProperties(
          names.streams.primary,
          present ? { ...properties, [MIXED_INVENTED_FIELD]: { type: "string" } } : (properties ?? {})
        );
        return Promise.resolve();
      },
    }),
    withdrawStream: (stream, withdrawn) => {
      if (!declaration) {
        throw new Error("The disposable source has no declaration.");
      }
      // The declaration as it stood before the first withdrawal, so a restore puts the stream back where it was.
      const whole = declarationBeforeWithdrawal ?? declaration;
      declarationBeforeWithdrawal = withdrawn ? whole : undefined;
      declaration = withdrawn
        ? { ...declaration, streams: declaration.streams.filter(({ name }) => name !== stream) }
        : whole;
      peer.replaceSource(declaration);
      clientReads.replaceSource(declaration);
      return Promise.resolve(declaration.streams.map(({ name }) => name));
    },
    publishTimeRevision: (revision) => {
      if (!declaration) {
        throw new Error("The disposable source has no declaration.");
      }
      const next = revisedResourceSource(declaration, names.streams.primary, revision);
      peer.replaceSource(next);
      declaration = next;
      clientReads.reset();
      return Promise.resolve();
    },
    ...(faults.extension !== "core-only" && { openEvidenceProfile }),
    async requestProcessingPermission(selection, permission) {
      return (await pushAuthorization(selection, permission)).pushed;
    },
    async openProvenanceProbe() {
      const policy = { knownKinds: ["connector"], unknownKind: "future-provenance" };
      const streams = [
        { name: names.streams.related, field: "name", semantics: "append_only" },
        { name: names.streams.primary, field: "title", semantics: "mutable_state" },
        { name: names.streams.unrelated, field: "label", semantics: "future-stream-semantics" },
      ];
      const deployment = await startResourceStandIn(names, undefined, { provenance: { policy, streams } });
      deployment.fault(
        active === "RS-17" ||
          active === "serves-unknown-kind-labelled-unknown" ||
          active === "serves-unknown-kind-without-decision-record"
          ? active
          : undefined
      );
      return {
        family: deployment,
        policy,
        streams,
        close: deployment.close,
        writeDecision(reply) {
          const payload = object(reply.json);
          if (reply.status === 200 && payload.records_accepted === 1) {
            return "accepted";
          }
          if (reply.status === 200 && payload.records_rejected === 1) {
            return "rejected";
          }
          return reply.status === 409 && payload.records_conflicted === 1 ? "conflict" : undefined;
        },
      };
    },
    async openContractChange() {
      const secondContract = "0.2-fixture";
      const initialFault = active;
      let enabled = false;
      const deployment = await startResourceStandIn(names, undefined, {
        extension: "registered-evidence",
        alternateResourceContract: () =>
          enabled
            ? {
                id: secondContract,
                selectWhenAbsent: initialFault === "8.17-8",
                shareContinuations: initialFault === "RS-11b",
              }
            : undefined,
      });
      return {
        family: deployment,
        secondContract,
        enable: () => {
          enabled = true;
          return Promise.resolve();
        },
        close: deployment.close,
      };
    },
    async openProtectedSources() {
      const second = await startResourceStandIn(
        { ...names, titles: { ...names.titles, sharedFirst: "Independent second source" } },
        undefined,
        { sourceId: "https://connector.example.test/secondary" }
      );
      const deployment = await startResourceStandIn(names, undefined, { secondSource: second }).catch(
        async (error: unknown) => {
          await second.close();
          throw error;
        }
      );
      deployment.fault(active === "8.L2038b" || active === "metadata-lists-every-source" ? active : undefined);
      return {
        sources: [deployment, secondResource(deployment.resource, second)],
        close: async () => {
          await deployment.close();
          await second.close();
        },
      };
    },
    async openExtensionDeployment(configuration) {
      const deployment = await startResourceStandIn(names, undefined, { extension: configuration });
      deployment.fault(
        active === "8.L2056a" ||
          active === "8.L2060c" ||
          active === "8.L2060d" ||
          active === "S12-extensions-2" ||
          active === "S12-extensions-1"
          ? active
          : undefined
      );
      return {
        family: deployment,
        installedProfiles: configuration === "core-only" ? [] : [EVIDENCE_DISCOVERY_MEMBER],
        requestProcessingPermission: (selection, permission) =>
          deployment.requestProcessingPermission(selection, permission),
        close: deployment.close,
      };
    },
    async openProviderAction(rights) {
      if (!rights.data) {
        return actions.open(frontUrl, randomUUID(), rights, null);
      }
      const grant = await oauthGrant([
        { name: names.streams.primary, instanceIds: [names.instances.first], fields: ["id", "title"] },
      ]);
      const { streams } = object(grant.issuedGrant);
      const stream = Array.isArray(streams)
        ? streams.find((item) => object(item).name === names.streams.primary)
        : undefined;
      const { fields: granted } = object(stream);
      const fields = Array.isArray(granted)
        ? granted.filter((field): field is string => typeof field === "string")
        : [];
      return actions.open(frontUrl, grant.token, rights, fields);
    },
    async openCollectionTimeline() {
      const collection = collectionHistory();
      const family = await startResourceStandIn(names, undefined, { collection });
      family.fault(active === "RS-25b" || active === "RS-25c" ? active : undefined);
      return { family, timeline: collection.timeline, close: family.close };
    },
    submitRecord,
    controls: { ...peer.tokenLifecycle.controls, write },
    grant: oauthGrant,
    introspection: introspection.facet,
    // The stand-in's authorization server holds the subject it bound to each grant and names it, with the grant id,
    // in its owner-authenticated introspection answer.
    subjectIdForGrant: async (grant) => ({
      grantId: grant.grantId,
      id: INTERNAL_SUBJECT_ID,
      source: "introspection",
      evidence: "owner-authenticated introspection answered active for this grant and named its subject",
    }),
    openSeparatedResources: async (options) => {
      enterSeparated();
      if (options?.signedBlobRedirect && !signedStorage) {
        signedStorage = await startSignedResourceStorage(seeded.blob.bytes, introspection.now, {
          unsignedLocation: faults.readFault === "unsigned-location",
          ageFromReceipt: faults.readFault === "redirect-deadline-from-receipt",
        });
      }
      return {
        ...introspection.facet,
        ...(signedStorage && { signedBlobStorage: signedStorage.authority }),
        ownerDetailOnlyToken: owned.detailOnlyToken,
        delayNext: introspection.delayNext,
        // Releasing a peer also leaves the separated mode this open entered, so later cases see the ordinary deployment.
        bindPeer: async (peerAddress: string) => {
          enterSeparated();
          const release = await introspection.bindPeer(peerAddress);
          return () => {
            release();
            if (ordinaryBeforeOpen) {
              separated = undefined;
              introspection.clearCache();
            }
          };
        },
        holdPositivePair: introspection.holdPositivePair,
        issuerMetadata: () => observeRequest(peer.url, peer.tokenLifecycle.metadataUrl),
        useSignedBlobDelivery() {
          signBlobs = true;
          return Promise.resolve();
        },
        revokeWithReceipt: ({ grantId }) => {
          const refresh = refreshByGrant.get(grantId);
          if (!refresh) {
            return Promise.reject(new Error("The fixture grant has no issued refresh credential."));
          }
          return observeRequest(peer.url, FIXTURE_AS_PATHS.revocation, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: peer.tokenLifecycle.client.id,
              token: refresh,
              token_type_hint: "refresh_token",
              pdpp_disposition: "keep",
            }).toString(),
          });
        },
        unstoredInstance: introspection.unstoredInstance,
        clientTokenFormat: "self-contained-jwt",
        ownerSelfExport: true,
        unsupportedVersions: { grantSchema: "9000.1.0", httpContract: "9000.1.0" },
        grantFromPreset: (preset) => oauthGrant({ preset }),
        publishPreset: (name, streams) => {
          if (!declaration) {
            throw new Error("The disposable source has no declaration.");
          }
          const next = {
            ...declaration,
            version: randomUUID(),
            presets: { ...declaration.presets, [name]: streamDetails(streams) },
          };
          peer.replaceSource(next);
          declaration = next;
          clientReads.reset();
          return Promise.resolve();
        },
        revoke: ({ grantId }) => {
          peer.endGrant(grantId, "keep");
          return Promise.resolve();
        },
      };
    },
    close: async () => {
      await closeLoopback(server);
      await signedStorage?.close();
      await introspection.close();
      await peer.close();
    },
    fault(id) {
      if (id !== undefined && !RESOURCE_FAULTS.includes(id)) {
        throw new Error(`Unknown resources fault: ${id}`);
      }
      active = id;
    },
  };
}

function faultProducerRead(reply: Reply, exchange: Exchange, fault: ProducerFault): Reply {
  const body = object(parseJson(reply.body));
  if (fault === "decodes-json-id" && Array.isArray(body.data)) {
    const data = body.data.map((value) => {
      const row = object(value);
      const { id } = row;
      return typeof id === "string" && id.startsWith("producer-key%2F") ? { ...row, id: decodeURIComponent(id) } : row;
    });
    return jsonReply(200, { ...body, data }, reply.headers);
  }
  if (fault === "sorts-lexically" && exchange.query.get("order") === "asc" && Array.isArray(body.data)) {
    const time = (row: unknown) => String(object(object(row).data).created_at);
    return jsonReply(
      200,
      { ...body, data: [...body.data].sort((a, b) => time(a).localeCompare(time(b))) },
      reply.headers
    );
  }
  if (fault === "sorts-by-key" && exchange.query.get("order") === "asc" && Array.isArray(body.data)) {
    const key = (row: unknown) => String(object(object(row).data).id);
    return jsonReply(
      200,
      { ...body, data: [...body.data].sort((a, b) => key(a).localeCompare(key(b))) },
      reply.headers
    );
  }
  if (
    fault === "sync-orders-by-update" &&
    exchange.query.get("changes_since") !== "beginning" &&
    exchange.query.has("changes_since") &&
    Array.isArray(body.data)
  ) {
    return jsonReply(200, { ...body, data: [...body.data].reverse() }, reply.headers);
  }
  return reply;
}
