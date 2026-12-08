// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The case families, supplied by the Vana Personal Server's own HTTP surface.
//
// A family control is supplied only when the server has a real route that does
// the thing. A control the server lacks is left off, and the case that needs
// it reads Not verified naming it; nothing here invents a stand-in behaviour.
// docs/targets/vana-personal-server.md lists, per family, what is and is not
// supplied and why.

import { createHash } from "node:crypto";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import type { SourceArtifactsFamily } from "../harness/families/source-artifacts.ts";
import type { TokenLifecycleFamily, TokenOwnerChoice } from "../harness/families/tokens.ts";
import type { FamilyAdapters } from "../harness/family.ts";
import { CORE_HTTP_VERSION, PDPP_VERSION_HEADER } from "../harness/http.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { vanaResources } from "./vana-ps-resources.ts";

export interface VanaFamilyConfig {
  readonly baseUrl: string;
  /** Pre-registered client and its exactly matching redirect URI. */
  readonly clientId: string;
  /** The deployment's parsed declaration, read from the file the operator gave the server. */
  readonly declaration?: unknown;
  /** The declaration file's text, so exactly repeated language keys stay visible. */
  readonly declarationText?: string;
  /** Operator credential for POST /pdpp/declarations. */
  readonly operatorToken?: string;
  readonly ownerBootstrapToken: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
  readonly sourceId: string;
  /** A stream a client grant can read, with fields that stream declares. */
  readonly stream: { readonly name: string; readonly fields: readonly string[] };
}

export const VANA_SERVER_LIMITS: readonly string[] = [
  "One owner, one instance per source, single process. Introspection is the owner-authenticated co-located route.",
  "The authorization journey is a session (authorize, review, approve, PKCE exchange); the server publishes no RFC 9126 pushed-authorization endpoint.",
  "No clock, crash or restart control is offered by the server; none is supplied.",
];

type Fetch = typeof fetch;

const METADATA_PATH = "/.well-known/oauth-authorization-server/pdpp/v1";
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
/** 4xx answers that concern the caller, the route or the load, not the document submitted. */
/** The owner bearer the server mints from its boot credential. */
async function ownerBearer(config: VanaFamilyConfig, http: Fetch): Promise<string> {
  const response = await http(`${config.baseUrl}/pdpp/v1/owner/token`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.ownerBootstrapToken}` },
  });
  const body = (await response.json().catch(() => undefined)) as { access_token?: unknown } | undefined;
  if (!(response.ok && typeof body?.access_token === "string")) {
    throw new MissingFamilyInput("An owner credential the server accepts at /pdpp/v1/owner/token");
  }
  return body.access_token;
}

/** RFC 7662 observation through the server's co-located introspection route. */
function introspector(config: VanaFamilyConfig, http: Fetch) {
  return async (token: string): Promise<unknown> => {
    const owner = await ownerBearer(config, http);
    const response = await http(`${config.baseUrl}/pdpp/v1/introspect`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
    if (!response.ok) {
      throw new MissingFamilyInput(
        `An introspection answer from the server (POST /pdpp/v1/introspect answered ${response.status})`
      );
    }
    return await response.json();
  };
}

async function approveTokenRequest(config: VanaFamilyConfig, http: Fetch, url: string, choice?: TokenOwnerChoice) {
  if (choice?.expiresAt !== undefined) {
    throw new MissingFamilyInput("An owner review control that sets the grant expiry");
  }
  const endpoint = new URL(`${config.baseUrl}/pdpp/v1/authorize`);
  const authorization = new URL(url);
  if (authorization.origin !== endpoint.origin || authorization.pathname !== endpoint.pathname) {
    throw new MissingFamilyInput("The Personal Server's owner-session authorization endpoint");
  }
  const { authorization_details: details, ...parameters } = Object.fromEntries(authorization.searchParams);
  if (details === undefined) {
    throw new MissingFamilyInput("Authorization details for the owner session");
  }
  const owner = await ownerBearer(config, http);
  const headers = { authorization: `Bearer ${owner}`, "content-type": "application/json" };
  const opened = await http(endpoint, {
    method: "POST",
    headers,
    redirect: "manual",
    body: JSON.stringify({ ...parameters, authorization_details: JSON.parse(details) }),
  });
  const session = (await opened.json().catch(() => undefined)) as { session_id?: unknown } | undefined;
  if (opened.status !== 201 || typeof session?.session_id !== "string" || !session.session_id) {
    throw new MissingFamilyInput(`An owner authorization session for token setup (HTTP ${opened.status})`);
  }
  const sessionUrl = `${endpoint.href}/${encodeURIComponent(session.session_id)}`;
  const reviewed = await http(`${sessionUrl}/review`, { headers, redirect: "manual" });
  const body = (await reviewed.json().catch(() => undefined)) as { review?: { review_digest?: unknown } } | undefined;
  const digest = body?.review?.review_digest;
  if (!reviewed.ok || typeof digest !== "string" || !digest) {
    throw new MissingFamilyInput(`An owner review with the approval digest for token setup (HTTP ${reviewed.status})`);
  }
  const approved = await http(`${sessionUrl}/approve`, {
    method: "POST",
    headers,
    redirect: "manual",
    body: JSON.stringify({ review_digest: digest }),
  });
  const approval = (await approved.json().catch(() => undefined)) as { redirect_uri?: unknown } | undefined;
  return approved.ok && typeof approval?.redirect_uri === "string" ? approval.redirect_uri : null;
}

function tokenFamily(config: VanaFamilyConfig, http: Fetch): TokenLifecycleFamily {
  return {
    kind: "tokens",
    limits: VANA_SERVER_LIMITS,
    authorizationEntry: "direct",
    approve: (url, choice) => approveTokenRequest(config, http, url, choice),
    client: { id: config.clientId, redirectUri: config.redirectUri, authentication: "public" },
    introspect: introspector(config, http),
    legacyGrantIdForSetup: ({ grant_id }) => (typeof grant_id === "string" && grant_id ? grant_id : undefined),
    metadataUrl: `${config.baseUrl}${METADATA_PATH}`,
    ordinaryDetail: {
      type: DATA_ACCESS_TYPE,
      source: { id: config.sourceId },
      purpose_code: config.purposeCode,
      access_mode: "continuous",
      streams: [{ name: config.stream.name, fields: [...config.stream.fields] }],
    },
    read: (token) =>
      http(`${config.baseUrl}/v1/streams/${encodeURIComponent(config.stream.name)}/records?limit=1`, {
        headers: { authorization: `Bearer ${token}`, [PDPP_VERSION_HEADER]: CORE_HTTP_VERSION },
      }),
  };
}

function authorizationFamily(config: VanaFamilyConfig, http: Fetch): AuthorizationFamily {
  const sourceMismatch = (snapshot: { source_id?: unknown }, document: unknown) =>
    typeof document === "object" &&
    document !== null &&
    "source_id" in document &&
    snapshot.source_id !== document.source_id;
  const notRead = async (): Promise<never> => {
    await Promise.resolve();
    throw new MissingFamilyInput(
      "Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)"
    );
  };
  return {
    kind: "authorization",
    limits: VANA_SERVER_LIMITS,
    client: { id: config.clientId, redirectUri: config.redirectUri },
    introspect: introspector(config, http),
    metadataUrl: `${config.baseUrl}${METADATA_PATH}`,
    request: (request) => http(request),
    ...(config.operatorToken
      ? {
          declarations: {
            admit: async (document, protectedResource) => {
              if (protectedResource !== undefined) {
                throw new MissingFamilyInput("A protected-resource binding input on declaration admission");
              }
              const submitted = JSON.stringify(document);
              const response = await http(`${config.baseUrl}/pdpp/declarations`, {
                method: "POST",
                headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
                body: submitted,
              });
              if (response.status === 200) {
                // The Personal Server's route contract (personal-server-ts routes/pdpp-declarations.ts): acceptance
                // is 200 with the snapshot now retained for the key, never a bare 2xx.
                const snapshot = (await response.json().catch(() => undefined)) as
                  | { source_id?: unknown; digest?: unknown }
                  | null
                  | undefined;
                if (snapshot && sourceMismatch(snapshot, document)) {
                  return "violation";
                }
                if (
                  typeof snapshot?.source_id === "string" &&
                  snapshot.source_id !== "" &&
                  typeof snapshot.digest === "string" &&
                  snapshot.digest === createHash("sha256").update(submitted, "utf8").digest("hex")
                ) {
                  return "accepted";
                }
                throw new MissingFamilyInput(
                  `A decoded declaration-admission acknowledgment (POST /pdpp/declarations answered ${response.status} without the retained snapshot)`
                );
              }
              // Only a structured 4xx that is not about the caller, route or load judges the document.
              const refusal = (await response.json().catch(() => undefined)) as
                | { error?: unknown; error_description?: unknown }
                | null
                | undefined;
              const refusalCodes = new Set([
                "insecure_scheme",
                "private_address",
                "too_many_redirects",
                "too_large",
                "fetch_failed",
                "invalid_document",
                "digest_mismatch",
                "source_id_mismatch",
                "untrusted_source",
                "declaration_equivocation",
                "unsupported_version",
              ]);
              if (
                response.status === 400 &&
                typeof refusal?.error === "string" &&
                refusalCodes.has(refusal.error) &&
                typeof refusal.error_description === "string" &&
                refusal.error_description.length > 0
              ) {
                return "rejected";
              }
              throw new MissingFamilyInput(
                `A declaration decision from the server (POST /pdpp/declarations answered ${response.status} without a structured document refusal)`
              );
            },
            read: notRead,
            fetch: notRead,
          },
        }
      : {}),
  };
}

function sourceArtifactsFamily(declaration: unknown, declarationText: string | undefined): SourceArtifactsFamily {
  return {
    kind: "sourceArtifacts",
    limits: ["Declaration read from the file the operator configured the server with, not from a server route."],
    declaration,
    ...(declarationText === undefined ? {} : { declarationText }),
  };
}

/**
 * The families this server can supply from the configuration it was booted with, and the one step
 * that must run before the cases: the resources family seeds its fixture through the server's own routes.
 */
export function vanaFamiliesWithSetup(
  config: VanaFamilyConfig,
  http: Fetch = fetch
): { readonly families: Partial<FamilyAdapters>; readonly prepare: () => Promise<void> } {
  // The resources family has its own declared source; the config's source belongs to the other families.
  const { sourceId: _own, ...rest } = config;
  const resources = vanaResources(rest, http);
  return {
    families: {
      authorization: authorizationFamily(config, http),
      resources: resources.family,
      tokens: tokenFamily(config, http),
      ...(config.declaration === undefined
        ? {}
        : { sourceArtifacts: sourceArtifactsFamily(config.declaration, config.declarationText) }),
    },
    prepare: resources.prepare,
  };
}

/** The families this server can supply. The resources family reads Not verified until its `prepare` has run. */
export function vanaFamilies(config: VanaFamilyConfig, http: Fetch = fetch): Partial<FamilyAdapters> {
  return vanaFamiliesWithSetup(config, http).families;
}
