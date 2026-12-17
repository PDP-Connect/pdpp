// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Absence probes for the optional features `conformance/DECLARATION.md` says the Personal Server does not offer.
//
// The signed declaration stays the statement of what is not offered. Where one ordinary request shows it, this table
// adds the request and the checks its answer must pass; the kit sends each request once in setup, and the suite judges
// the answers (`absenceProbes` on the target). A probe is not a proof that no code path offers the feature: it is one
// request whose answer would differ if the product offered the feature in the way Core describes. Each carries control
// checks, so an answer that is not a real reading (a refusal, an empty list) is `unobserved`, never `passed`.
//
// An item no ordinary request can show is a `not-observable` row with its reason and product reference, and the
// signed declaration remains its only basis. An item with no row at all is listed by the suite as owed.
//
// `items` are the suite's capability items (`basis.item` of a Not applicable record, `capabilityItemOf`); `pics` is the
// declaration item the same feature has in DECLARATION.md.

import type {
  AbsenceCheck,
  AbsenceProbeAnswer,
  AbsenceProbeRow,
  BlobFixture,
  GrantRequest,
  IssuedGrant,
} from "@pdpp/conformance-suite";

type Fetch = typeof fetch;
type Credential = "none" | "owner" | "client";
type Items = readonly [string, ...string[]];
type Checks = readonly [AbsenceCheck, ...AbsenceCheck[]];

/** What a probe's request needs set up first. The arrangement is an ordinary seeded record or a real issued grant. */
type Needs = "none" | "client-record" | "blob-grant" | "token-response";

interface RequestSpec {
  readonly checks: Checks;
  readonly coreLine: number;
  readonly credential: Credential;
  readonly items: Items;
  readonly kind: "request";
  readonly label: string;
  readonly needs: Needs;
  readonly pics: string;
  /** `{stream}`, `{id}` and `{instance}` are filled in from the arrangement. */
  readonly path: string;
  readonly productRef: string;
}

interface NotObservableSpec {
  readonly coreLine: number;
  readonly items: Items;
  readonly kind: "not-observable";
  readonly pics: string;
  readonly productRef: string;
  readonly reason: string;
}

const status200: AbsenceCheck = { role: "control", kind: "status", anyOf: [200], why: "the route answered 200" };

/** The blob route needs the record\'s `instance_id`, so the request is the `fetch_url` a record served for the blob. */
const BLOB_FETCH_URL = "{blobFetchUrl}";

/** The token endpoint's own answer for the grant: no request is sent here, the grant's real token response is read. */
const TOKEN_RESPONSE = "the token endpoint's response to the grant";

const EVIDENCE_ITEMS: Items = ["record-evidence", "core-443", "core-457", "core-466"];

export const VANA_ABSENCE_PROBES: readonly (RequestSpec | NotObservableSpec)[] = [
  {
    kind: "request",
    items: ["freshness"],
    pics: "freshness",
    coreLine: 2175,
    productRef: "packages/core/src/pdpp-http/pdpp-well-known.ts:15-26",
    label: "protected resource metadata publishes no freshness granularity",
    credential: "none",
    needs: "none",
    path: "/.well-known/oauth-protected-resource",
    checks: [
      status200,
      { role: "control", kind: "member-present", path: "resource", why: "the document names its resource" },
      { role: "absence", kind: "member-absent", path: "pdpp_freshness_granularity_seconds", why: "no pdpp_freshness_granularity_seconds member" },
    ],
  },
  {
    kind: "request",
    items: ["freshness"],
    pics: "freshness",
    coreLine: 2175,
    productRef: "packages/core/src/api/pdpp-records-list.ts:640-663",
    label: "a client record list carries no freshness array",
    credential: "client",
    needs: "client-record",
    path: "/v1/streams/{stream}/records?limit=5",
    checks: [
      status200,
      { role: "control", kind: "member-nonempty-array", path: "data", why: "the list returned records" },
      { role: "absence", kind: "member-absent", path: "freshness", why: "no top-level freshness member" },
    ],
  },
  {
    kind: "request",
    items: ["core-2054"],
    pics: "(none: RFC 9728 authorization_servers)",
    coreLine: 2054,
    productRef: "packages/core/src/pdpp-http/pdpp-well-known.ts:17-27",
    label: "protected resource metadata enumerates its authorization servers",
    credential: "none",
    needs: "none",
    path: "/.well-known/oauth-protected-resource",
    checks: [
      status200,
      { role: "control", kind: "member-present", path: "resource", why: "the document names its resource" },
      { role: "absence", kind: "member-nonempty-array", path: "authorization_servers", why: "authorization_servers is published, so the set is enumerable" },
    ],
  },
  {
    kind: "request",
    items: EVIDENCE_ITEMS,
    pics: "evidence-profiles",
    coreLine: 416,
    productRef: "packages/core/src/api/pdpp-records-list.ts:140-171,649-657",
    label: "a client record list carries no evidence member",
    credential: "client",
    needs: "client-record",
    path: "/v1/streams/{stream}/records?limit=5",
    checks: [
      status200,
      { role: "control", kind: "member-nonempty-array", path: "data", why: "the list returned records" },
      { role: "absence", kind: "member-absent", path: "data[].evidence", why: "no served record carries an evidence member" },
    ],
  },
  {
    kind: "request",
    items: EVIDENCE_ITEMS,
    pics: "evidence-profiles",
    coreLine: 416,
    productRef: "packages/core/src/api/pdpp-records-list.ts:140-171",
    label: "a client record read carries no evidence member",
    credential: "client",
    needs: "client-record",
    path: "/v1/streams/{stream}/records/{id}?instance_id={instance}",
    checks: [
      status200,
      { role: "control", kind: "member-present", path: "id", why: "the record was returned" },
      { role: "absence", kind: "member-absent", path: "evidence", why: "the record carries no evidence member" },
    ],
  },
  {
    kind: "request",
    items: ["signed-url-blob-delivery"],
    pics: "signed-blob-redirect",
    coreLine: 2372,
    productRef: "packages/core/src/pdpp-http/pdpp-blobs.ts:404-508",
    label: "a blob read is answered with the bytes, not a redirect",
    credential: "client",
    needs: "blob-grant",
    path: BLOB_FETCH_URL,
    checks: [
      status200,
      { role: "control", kind: "header-present", name: "content-type", why: "the answer is a blob response" },
      { role: "absence", kind: "header-absent", name: "location", why: "no Location header (no redirect to a signed URL)" },
    ],
  },
  {
    kind: "request",
    items: ["non-expiring-tokens", "core-2736"],
    pics: "non-expiring-tokens",
    coreLine: 2000,
    productRef: "packages/core/src/pdpp/tokens.ts:46,388-405",
    label: "a client access token is issued with a finite lifetime",
    credential: "none",
    needs: "token-response",
    path: TOKEN_RESPONSE,
    checks: [
      { role: "control", kind: "status", anyOf: [200], why: "the token endpoint issued the grant's token" },
      { role: "control", kind: "member-present", path: "access_token", why: "the response carries an access token" },
      { role: "absence", kind: "member-finite-number", path: "expires_in", why: "expires_in is a finite number" },
    ],
  },
  {
    kind: "request",
    items: ["core-2018"],
    pics: "(none: self-contained JWT access tokens)",
    coreLine: 2018,
    productRef: "packages/core/src/pdpp/tokens.ts:388-405",
    label: "a client access token is opaque, not a self-contained JWT",
    credential: "none",
    needs: "token-response",
    path: TOKEN_RESPONSE,
    checks: [
      { role: "control", kind: "status", anyOf: [200], why: "the token endpoint issued the grant's token" },
      { role: "control", kind: "member-present", path: "access_token", why: "the response carries an access token" },
      { role: "absence", kind: "member-not-jwt", path: "access_token", why: "the access token is not a three-part JWT" },
    ],
  },
  // ---- Items no ordinary request can show: the signed declaration is their only basis. ----
  {
    kind: "not-observable",
    items: ["core-231"],
    pics: "live-passthrough",
    coreLine: 231,
    productRef: "packages/server/src/pdpp/records-bootstrap.ts:648-652",
    reason:
      "Whether a read is fulfilled from a held copy or fetched live from the platform is internal to the read path; the answer to a client request is the same either way.",
  },
  {
    kind: "not-observable",
    items: ["core-1829"],
    pics: "history-compaction",
    coreLine: 1829,
    productRef: "packages/core/src/pdpp/lifecycle-store.ts:604-675",
    reason: "Compaction of resolved history is an internal store operation; no request starts or reports it.",
  },
  {
    kind: "not-observable",
    items: ["core-1979", "core-1981", "action-receipt", "core-1983", "core-1985"],
    pics: "provider-actions",
    coreLine: 1985,
    productRef: "packages/core/src/pdpp-http/pdpp-records.ts:1485-1555",
    reason:
      "Core defines no provider-action route: action permission and the action protocol belong to the provider (Core 1975-1985), so there is no Core request to send and refuse.",
  },
  {
    kind: "not-observable",
    items: ["core-1991", "core-2014", "core-2534", "core-2581", "core-2686", "core-2730"],
    pics: "separated-topology",
    coreLine: 1953,
    productRef: "packages/server/src/pdpp/records-bootstrap.ts:798-810",
    reason:
      "The AS and RS are mounted together; a public response cannot show that no separate enforcement process exists, and the advertised introspection endpoint is offered by a co-located AS too.",
  },
  {
    kind: "not-observable",
    items: ["core-942", "core-944", "declaration-retrieval"],
    pics: "(none: declaration retrieval from a pointer)",
    coreLine: 942,
    productRef: "packages/server/src/pdpp/bootstrap.ts:477-524",
    reason:
      "Core defines no request that makes an AS retrieve a declaration from a pointer; retrieval would be an outbound fetch the AS starts itself, and the only runtime route takes the declaration document in the request body (routes/pdpp-declarations.ts:64).",
  },
];

/** What the target arranged for the probes. Each member is an ordinary seeded record or a real issued grant, or null. */
export interface ProbeArrangement {
  readonly blob?: { readonly blobId: string; readonly fetchUrl: string; readonly token: string } | null;
  readonly client?: { readonly id: string; readonly instance: string; readonly stream: string; readonly token: string } | null;
  readonly tokenResponse?: {
    readonly body: unknown;
    readonly headers: Readonly<Record<string, string>>;
    readonly method: string;
    readonly status: number;
    readonly url: string;
  } | null;
}

export interface VanaAbsenceProbeDeps {
  readonly baseUrl: string;
  readonly blobFixture: () => Promise<BlobFixture | null>;
  readonly http?: Fetch;
  readonly issueGrant: (request: GrantRequest) => Promise<IssuedGrant | null>;
  readonly seed: {
    singleInstanceClientReadFixture: () => Promise<{
      readonly grant: { readonly accessToken: string };
      readonly id: string;
      readonly instanceId: string;
      readonly stream: string;
    } | null>;
  };
}

const fill = (path: string, values: Readonly<Record<string, string>>): string =>
  path.replace(/\{(\w+)\}/gu, (_all, key: string) => encodeURIComponent(values[key] ?? ""));

/** The answer headers as a plain object. */
const headersOf = (headers: Headers): Record<string, string> => Object.fromEntries(headers.entries());

/** The `fetch_url` of the blob reference to `blobId` anywhere in a record list, or undefined. */
function blobFetchUrl(value: unknown, blobId: string): string | undefined {
  if (Array.isArray(value)) {
    return value.map((item) => blobFetchUrl(item, blobId)).find((found) => found !== undefined);
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const member = value as Record<string, unknown>;
  if (member.blob_id === blobId && typeof member.fetch_url === "string") {
    return member.fetch_url;
  }
  return Object.values(member)
    .map((item) => blobFetchUrl(item, blobId))
    .find((found) => found !== undefined);
}

/** The arrangements the table asks for, each made once, each only when a row needs it. A failed arrangement is null. */
export async function arrangeProbes(deps: Pick<VanaAbsenceProbeDeps, "baseUrl" | "blobFixture" | "http" | "issueGrant" | "seed">): Promise<ProbeArrangement> {
  const guarded = async <T>(make: () => Promise<T | null>): Promise<T | null> => {
    try {
      return await make();
    } catch {
      return null;
    }
  };
  const client = await guarded(async () => {
    const fixture = await deps.seed.singleInstanceClientReadFixture();
    return fixture
      ? { id: fixture.id, instance: fixture.instanceId, stream: fixture.stream, token: fixture.grant.accessToken }
      : null;
  });
  const granted = await guarded(async () => {
    const blob = await deps.blobFixture();
    const grant = blob ? await deps.issueGrant(blob.grantRequest) : null;
    if (!(blob && grant)) {
      return null;
    }
    // The record that references the blob serves the URL that fetches it, with its instance.
    const stream = blob.grantRequest.streams[0]?.name ?? "";
    const base = deps.baseUrl.replace(/\/+$/u, "");
    const listed = await (deps.http ?? fetch)(`${base}/v1/streams/${encodeURIComponent(stream)}/records?limit=100`, {
      headers: { authorization: `Bearer ${grant.accessToken}`, "PDPP-Version": "0.1" },
    });
    const fetchUrl = listed.ok ? blobFetchUrl(await listed.json().catch(() => undefined), blob.blobId) : undefined;
    return fetchUrl ? { blob, fetchUrl: new URL(fetchUrl, `${base}/`).href, grant } : null;
  });
  return {
    client,
    blob: granted ? { blobId: granted.blob.blobId, fetchUrl: granted.fetchUrl, token: granted.grant.accessToken } : null,
    tokenResponse:
      granted?.grant.tokenResponseBody !== undefined && granted.grant.tokenResponseStatus !== undefined
        ? {
            body: granted.grant.tokenResponseBody,
            headers: granted.grant.tokenResponseHeaders ?? {},
            method: granted.grant.tokenRequest?.method ?? "POST",
            status: granted.grant.tokenResponseStatus,
            url: granted.grant.tokenRequest?.url ?? `${deps.baseUrl}/pdpp/v1/token`,
          }
        : null,
  };
}

/** Send each row's request once and keep the answer. A row whose arrangement is missing is `unsent`, which confirms nothing. */
export async function runAbsenceProbes(
  deps: Pick<VanaAbsenceProbeDeps, "baseUrl" | "http">,
  arranged: ProbeArrangement,
  table: readonly (RequestSpec | NotObservableSpec)[] = VANA_ABSENCE_PROBES
): Promise<readonly AbsenceProbeRow[]> {
  const http = deps.http ?? fetch;
  const base = deps.baseUrl.replace(/\/+$/u, "");
  const rows: AbsenceProbeRow[] = [];
  for (const spec of table) {
    const common = { coreLine: spec.coreLine, items: spec.items, pics: spec.pics, productRef: spec.productRef };
    if (spec.kind === "not-observable") {
      rows.push({ ...common, kind: "not-observable", reason: spec.reason });
      continue;
    }
    const unsent = (why: string): AbsenceProbeRow => ({ ...common, kind: "unsent", label: spec.label, why });
    if (spec.needs === "token-response") {
      const issued = arranged.tokenResponse;
      rows.push(
        issued
          ? {
              ...common,
              kind: "request",
              label: spec.label,
              request: { credential: "none", method: issued.method, url: issued.url },
              answer: { status: issued.status, headers: issued.headers, body: JSON.stringify(issued.body) },
              checks: spec.checks,
            }
          : unsent("the grant's token response was not available")
      );
      continue;
    }
    const token =
      spec.needs === "client-record" ? arranged.client?.token : spec.needs === "blob-grant" ? arranged.blob?.token : undefined;
    if ((spec.needs === "client-record" && !arranged.client) || (spec.needs === "blob-grant" && !arranged.blob)) {
      rows.push(unsent(`the ${spec.needs} arrangement was not available`));
      continue;
    }
    const url =
      spec.path === BLOB_FETCH_URL
        ? (arranged.blob?.fetchUrl ?? "")
        : `${base}${fill(spec.path, {
            stream: arranged.client?.stream ?? "",
            id: arranged.client?.id ?? "",
            instance: arranged.client?.instance ?? "",
          })}`;
    const headers: Record<string, string> = { "PDPP-Version": "0.1", ...(token ? { authorization: `Bearer ${token}` } : {}) };
    try {
      const response = await http(url, { method: "GET", headers, redirect: "manual" });
      const answer: AbsenceProbeAnswer = {
        status: response.status,
        headers: headersOf(response.headers),
        body: await response.text(),
      };
      rows.push({
        ...common,
        kind: "request",
        label: spec.label,
        request: { credential: spec.credential, method: "GET", url },
        answer,
        checks: spec.checks,
      });
    } catch (error) {
      rows.push(unsent(`the request failed to send: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  return rows;
}

/** The probes as a target member: `capture()` once in setup, then `rows()` for the suite to judge. */
export function vanaAbsenceProbes(deps: VanaAbsenceProbeDeps) {
  let captured: readonly AbsenceProbeRow[] | undefined;
  return {
    async capture(): Promise<void> {
      captured = await runAbsenceProbes(deps, await arrangeProbes(deps));
    },
    rows: (): readonly AbsenceProbeRow[] | undefined => captured,
  };
}
