// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// URL-hosted client identity (Core Section 6, clauses 6.1-2 and 6.1-4), observed through the server's own
// authorization endpoint.
//
// The server fetches a `client_id` document exactly as it does in production: HTTPS only, public addresses only,
// no redirect (packages/server/src/pdpp/client-document-fetch.ts). A loopback host or a private address is refused
// before any request leaves, so the suite's own 127.0.0.1 document host can never be fetched. A document is
// therefore served from the test machine's shared document host (vana-ps-doc-host.ts): one public HTTPS tunnel per
// machine, kept up by the offload tooling. The server reaches it over the public internet with a CA-valid
// certificate. The server needs no hook, no allowed host and no test trust.
//
// Hosted identities are off unless the launch sets PDPP_VANA_CLIENT_DOCUMENT_TUNNEL; the machine's state file is
// PDPP_VANA_CLIENT_DOCUMENT_HOST. With the first unset, neither member is supplied and the cases read Not run naming
// `offerUrlHostedClientIdentity`. With the machine's host missing or down, the cases read Not run naming the trusted
// HTTPS document fixture. A run never opens a tunnel of its own.
//
// What the run reports is observed, never decided here: the status and error of the server's reply to the
// authorization request, and whether this document host saw the server's own GET for the document. Nothing here
// maps one error code to another.

import { createHash } from "node:crypto";
import type { TargetAdapter } from "@pdpp/conformance-suite";
import { pdppRequest, stop } from "@pdpp/conformance-suite";
import { openSharedDocumentHost, sharedDocumentOrigin } from "./vana-ps-doc-host.ts";
import { inAccountEntry, ownerPageFor, refuseKitOwnerSession } from "./vana-account-routes.ts";

type Offer = Parameters<NonNullable<TargetAdapter["offerUrlHostedClientIdentity"]>>[0];
type Outcome = NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["offerUrlHostedClientIdentity"]>>>>;
type Hosted = NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["openUrlHostedClientDocument"]>>>>;

const PKCE_VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";
const PKCE_CHALLENGE = createHash("sha256").update(PKCE_VERIFIER).digest("base64url");
/** One run's part of a document host: its documents, the public origin they are served from, and their fetch counts. */
export interface DocumentHost {
  readonly close: () => Promise<void>;
  /** Requests for a document path that the run's own readiness probe did not make. */
  readonly fetches: (path: string) => number;
  readonly publish: (body: string) => { readonly path: string; readonly set: (body: string) => void; readonly drop: () => void };
  readonly publicOrigin: string;
}

function errorCodeOf(body: unknown): string | undefined {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  if (typeof error === "string") return error;
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : undefined;
}

export interface HostedIdentityOptions {
  readonly baseUrl: string;
  readonly ownerToken: () => Promise<string | null>;
  readonly purposeCode: string;
  readonly sourceId: string;
  readonly stream: { readonly name: string; readonly fields: readonly string[] };
  /** The machine's document host state file (vana-ps-doc-host.ts) when the launch asks for hosted identities. */
  readonly documentHost: string | undefined;
}

/** The two members, or none when the launch asks for no hosted identity; `close` removes this run's documents. */
export function vanaHostedClientIdentity(options: HostedIdentityOptions): {
  readonly close: () => Promise<void>;
  readonly members: Pick<TargetAdapter, "offerUrlHostedClientIdentity" | "openUrlHostedClientDocument">;
} {
  const { documentHost } = options;
  if (!documentHost) return { members: {}, close: async () => {} };

  // The machine's tunnel address changes when the tunnel restarts, so the opened host is kept only while the machine
  // still names the same origin; a failed open is not kept, and the next case reads the state again.
  let opening: Promise<DocumentHost | undefined> | undefined;
  const host = async (): Promise<DocumentHost | undefined> => {
    const current = sharedDocumentOrigin(documentHost);
    const held = await opening;
    if (held && held.publicOrigin === current) return held;
    // A directory under an old origin is left for the machine's daily clean-up: a case may still be reading it.
    opening = openSharedDocumentHost(documentHost);
    return await opening;
  };

  /**
   * Account entry: the app pushes the request naming the hosted identity to Account, Account's page opens the owner's
   * session at the Personal Server (which fetches the document), and the page shows the review of that session. The
   * server's own reply to the review of the session the page opened is the identity decision's evidence: a session the
   * server serves a review for was admitted, and the review names the client. The owner then declines, so no grant is
   * issued. When the page shows no review, the server's reply to the opening is not visible to the app or to this kit,
   * so the case is not run rather than read as a refusal.
   */
  const offerThroughAccount = async (request: Offer, owner: string, document: DocumentHost): Promise<Outcome | null> => {
    const page = ownerPageFor(options.baseUrl);
    if (!page) {
      throw stop.control(
        "account-entry.owner-page",
        `Vana Account's owner page in front of ${new URL(options.baseUrl).origin} (an offer of a hosted client identity)`
      );
    }
    const path = new URL(request.documentUrl).pathname;
    const before = document.fetches(path);
    const opened = await page.open({
      client_id: request.documentUrl,
      redirect_uri: request.redirectUri,
      code_challenge: PKCE_CHALLENGE,
      code_challenge_method: "S256",
      authorization_details: [
        {
          type: "https://pdpp.dev/data-access",
          source: { id: options.sourceId },
          purpose_code: options.purposeCode,
          access_mode: "continuous",
          streams: [{ name: options.stream.name, fields: [...options.stream.fields] }],
        },
      ],
    });
    if (opened.kind !== "review") {
      throw stop.control(
        "account-entry.hosted-identity",
        `the app's request naming the hosted identity did not reach a review on Account's page: ${opened.reason}`
      );
    }
    try {
      const reply = await pdppRequest(options.baseUrl, `/pdpp/v1/authorize/${encodeURIComponent(opened.review.session)}/review`, {
        method: "GET",
        token: owner,
      });
      const errorCode = errorCodeOf(reply.json);
      return {
        accepted: reply.status === 200 && errorCode === undefined,
        body: reply.json,
        documentFetched: document.fetches(path) > before,
        ...(errorCode && { errorCode }),
        request: reply.evidence.request,
        status: reply.status,
      };
    } finally {
      await opened.review.decide("decline").catch(() => undefined);
    }
  };

  const offer = async (request: Offer): Promise<Outcome | null> => {
    const owner = await options.ownerToken();
    if (!owner) return null;
    // No document host answering: the identity cannot be offered, which the suite reports as the missing hook.
    const document = await host();
    if (!document) return null;
    if (inAccountEntry()) {
      return await offerThroughAccount(request, owner, document);
    }
    refuseKitOwnerSession("an offer of a hosted client identity");
    const path = new URL(request.documentUrl).pathname;
    const before = document.fetches(path);
    const reply = await pdppRequest(options.baseUrl, "/pdpp/v1/authorize", {
      method: "POST",
      token: owner,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_id: request.documentUrl,
        redirect_uri: request.redirectUri,
        code_challenge: PKCE_CHALLENGE,
        code_challenge_method: "S256",
        authorization_details: [
          {
            type: "https://pdpp.dev/data-access",
            source: { id: options.sourceId },
            purpose_code: options.purposeCode,
            access_mode: "continuous",
            streams: [{ name: options.stream.name, fields: [...options.stream.fields] }],
          },
        ],
      }),
    });
    const errorCode = errorCodeOf(reply.json);
    const accepted = reply.status === 201 && typeof (reply.json as { session_id?: unknown } | undefined)?.session_id === "string";
    return {
      accepted,
      body: reply.json,
      documentFetched: document.fetches(path) > before,
      // Local admission policy answers `unauthorized_client` before any fetch; it is not a refusal of the identity form.
      ...(errorCode === "unauthorized_client" && { policyDenied: true }),
      ...(errorCode && { errorCode }),
      request: reply.evidence.request,
      status: reply.status,
    };
  };

  const open = async (): Promise<Hosted | null> => {
    const document = await host();
    if (!document) return null;
    const published = document.publish("");
    const url = `${document.publicOrigin}${published.path}`;
    return {
      url,
      setBody: (body) => published.set(body),
      close: async () => {
        published.drop();
      },
    };
  };

  return {
    members: { offerUrlHostedClientIdentity: offer, openUrlHostedClientDocument: open },
    close: async () => {
      const started = opening;
      opening = undefined;
      await (await started)?.close();
    },
  };
}

/** The host name of a public origin: what the server's admission policy names (`urlHostedClientHosts`). */
export function hostOf(origin: string): string {
  return new URL(origin).hostname;
}

/** The three hosted client identities AS-50a and AS-50b judge. Only identifiers: the documents live on the host. */
export interface HostedClientIds {
  readonly valid: string;
  readonly invalid: string;
  readonly policyDenied: string;
}

/**
 * Publish the client ID metadata documents of the three identities on the document host.
 * - valid: a document whose `client_id` is its own URL and whose redirect URIs name `redirectUri`.
 * - invalid: a document that answers, but whose `client_id` is another URL than the one fetched (Core 6.1-4 mismatch).
 * - policy denied: a client ID on a host the server's admission policy does not list. It is never fetched, so no
 *   document exists for it; the server denies it by its own local policy.
 */
export function publishHostedClients(document: DocumentHost, redirectUri: string): HostedClientIds {
  const document_ = (clientId: string) => JSON.stringify({ client_id: clientId, redirect_uris: [redirectUri], client_name: "Conformance hosted client" });
  const url = (published: { readonly path: string }) => `${document.publicOrigin}${published.path}`;
  const valid = document.publish("");
  const invalid = document.publish("");
  const validUrl = url(valid);
  valid.set(document_(validUrl));
  invalid.set(document_(validUrl));
  return { valid: validUrl, invalid: url(invalid), policyDenied: "https://not-admitted.conformance.invalid/client-metadata.json" };
}
