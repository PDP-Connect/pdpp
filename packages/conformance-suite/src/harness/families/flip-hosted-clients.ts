// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Clients identified by the URL of a client metadata document (Core Section 6), for a version 3 kit:
//
//  1. `clients` registration `metadata-document`: the suite writes the client's document into the document host the run
//     was given (run/flip-hosted-document-host.ts) and uses the document's URL as the client's id. The document names
//     the suite's own redirect address, so the product reads the redirect from the document it fetched. Nothing is sent
//     to a registration route.
//  2. The two members that judge a hosted identity (clauses 6.1-2, 6.1-4): `openUrlHostedClientDocument` hands out a
//     document address the case writes, and `offerUrlHostedClientIdentity` pushes a request naming it on the kit's
//     `pushedRequest` route and reports what the product answered and whether the host saw the product's own fetch.
//
// What is reported is observed, never decided here: the status and error of the product's reply, and the host's fetch
// count. No error code is mapped to another. A run given no document host stops naming that input; it never falls back
// to a client registered by another means.

import { createHash, randomUUID } from "node:crypto";
import { stop } from "../case-stop.ts";
import { ownerPageNotice, ownerPageNoticeText } from "../owner-page-notice.ts";
import { matchingOwnerCallback, type OwnerCallbackExpectation } from "../journey/authorization-journey.ts";
import type { TargetAdapter } from "../adapter.ts";
import { baseValues, declaredOrigins, holdSignedClient, type KitRun, routeContext } from "../kit/kit-config.ts";
import { createSignedClient } from "../kit/signed-client.ts";
import { callRoute, declaredAddress, expandAddress } from "../kit/route-template.ts";
import type { PushedOwner } from "./flip-auth-pushed-approval.ts";
import { productSourceId } from "../journey/api-approval.ts";
import { DOCUMENT_HOST_ENV, documentHostStateFile, type DocumentHost, SharedDocumentHost } from "../../run/flip-hosted-document-host.ts";

type Json = Record<string, unknown>;
type Offer = Parameters<NonNullable<TargetAdapter["offerUrlHostedClientIdentity"]>>[0];
type Outcome = NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["offerUrlHostedClientIdentity"]>>>>;
type Hosted = NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["openUrlHostedClientDocument"]>>>>;

const VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});

/** The document a hosted client publishes: its id is its own address, and it lists the redirect addresses it uses. */
export function clientMetadataDocument(clientId: string, redirectUris: readonly string[], name?: string, sectorIdentifierUri?: string, signed?: ReturnType<typeof createSignedClient>["metadata"]): string {
  return JSON.stringify({
    client_id: clientId,
    redirect_uris: [...redirectUris],
    ...(name === undefined ? {} : { client_name: name }),
    ...(sectorIdentifierUri === undefined ? {} : { sector_identifier_uri: sectorIdentifierUri }),
    ...signed,
  });
}

/** The clients a run registered by document, keyed by their contract name, and the means to remove their documents. */
export interface HostedClients {
  /** Each client's id (its document's address) and the redirect address its document lists. */
  readonly byName: ReadonlyMap<string, { readonly clientId: string; readonly redirectUri: string }>;
  /** The three hosted identities the hosted-identity cases judge (AS-50a, AS-50b, 6.R1033). */
  readonly identities: HostedIdentities;
  /** A client registered by a document of its own, in the sector `client2` sits in: a new id on every call, so no other case holds a grant on it. */
  readonly fresh: () => { readonly clientId: string; readonly redirectUri: string };
  readonly close: () => Promise<void>;
}

export interface HostedIdentities {
  /** A document whose `client_id` is its own address and whose redirect addresses name the suite's. */
  readonly valid: { readonly id: string; readonly redirectUri: string };
  /** A document that answers, but whose `client_id` names another address than the one fetched (Core 6.1-4). */
  readonly invalid: { readonly id: string; readonly redirectUri: string };
  /** An address on a host no admission policy lists, so the product denies it by local policy before any fetch. */
  readonly policyDenied: { readonly id: string; readonly redirectUri: string };
}

/** The suite's own listener under another host name. Core 1429: with no sector identifier, the redirect host is the sector. */
export const otherSectorRedirect = (redirectUri: string): string => {
  const url = new URL(redirectUri);
  url.hostname = "localhost";
  return url.href;
};

/** An address under a reserved domain, so it is never fetched and no host admits it. */
const POLICY_DENIED_ID = "https://not-admitted.conformance.invalid/client-metadata.json";

/**
 * Publish the document of every `clients` entry registered `metadata-document`. `redirectUri` is the suite's own redirect
 * address. Returns undefined when no entry asks for it. A run that asks and was given no host (or one that is down)
 * stops naming the run input.
 */
export async function registerMetadataClients(run: KitRun, redirectUri: string): Promise<HostedClients | undefined> {
  const wanted = (run.parameters.clients ?? []).filter((client) => client.registration === "metadata-document");
  if (wanted.length === 0) return undefined;
  const stateFile = documentHostStateFile();
  const shared = stateFile === undefined ? undefined : new SharedDocumentHost(stateFile);
  const host = await shared?.get();
  if (!shared || !host) {
    await shared?.close();
    throw stop.control("clients.client", `A public HTTPS host for the client's metadata document (the machine's document host named by ${DOCUMENT_HOST_ENV}, answering now)`);
  }
  const byName = new Map<string, { readonly clientId: string; readonly redirectUri: string }>();
  for (const client of wanted) {
    const document = host.publish("");
    const signed = client.name === "confidential" && client.type === "confidential"
      ? createSignedClient(document.url)
      : undefined;
    // The second client sits in another sector, so identifiers the product gives each client can be told apart. Its
    // redirect host alone (localhost against the first client's 127.0.0.1) is two names for one loopback listener,
    // which a product may canonicalize into one sector; the signed run's second client sat on a genuinely
    // different host. So the second client also names a sector identifier: a document on the shared host listing
    // its redirect addresses, whose host is its sector (Core 1429).
    const redirect = client.name === "client2" ? otherSectorRedirect(redirectUri) : redirectUri;
    let sectorIdentifierUri: string | undefined;
    if (client.name === "client2") {
      const sector = host.publish("");
      sector.set(JSON.stringify([redirect]));
      sectorIdentifierUri = sector.url;
    }
    document.set(
      clientMetadataDocument(document.url, [redirect], client.name === "client2" ? "Conformance second client" : signed ? "Conformance signed client" : undefined, sectorIdentifierUri, signed?.metadata)
    );
    byName.set(client.name, { clientId: document.url, redirectUri: redirect });
    if (signed) {
      holdSignedClient(run, {
        clientId: document.url,
        authenticate: () => signed.authenticate(run.bases.as ?? ""),
        misauthenticate: () => signed.misauthenticate(run.bases.as ?? ""),
      });
    }
  }
  const valid = host.publish("");
  const invalid = host.publish("");
  valid.set(clientMetadataDocument(valid.url, [redirectUri], "Conformance hosted client"));
  invalid.set(clientMetadataDocument(valid.url, [redirectUri], "Conformance hosted client"));
  const identities: HostedIdentities = {
    valid: { id: valid.url, redirectUri },
    invalid: { id: invalid.url, redirectUri },
    policyDenied: { id: POLICY_DENIED_ID, redirectUri },
  };
  const fresh = () => {
    const document = host.publish("");
    const redirect = otherSectorRedirect(redirectUri);
    const sector = host.publish("");
    sector.set(JSON.stringify([redirect]));
    document.set(clientMetadataDocument(document.url, [redirect], "Conformance case-private client", sector.url));
    return { clientId: document.url, redirectUri: redirect };
  };
  return { byName, identities, fresh, close: () => shared.close() };
}

/** What the offer needs of the run, from the parameters' `hostedClients` and the suite's seeded source. */
export interface HostedMemberParts {
  readonly run: KitRun;
  readonly sourceId: () => Promise<string>;
  /** The owner's browser: a product that fetches the document when the owner's page opens the request needs it to admit the identity. */
  readonly owner?: () => Promise<PushedOwner>;
}

interface OfferTerms {
  readonly purposeCode: string;
  readonly stream: { readonly name: string; readonly fields: readonly string[] };
}

function offerTermsOf(run: KitRun): OfferTerms | undefined {
  const offer = object(object((run.parameters as unknown as Json).hostedClients).offer);
  const stream = object(offer.stream);
  const fields = Array.isArray(stream.fields) ? stream.fields.filter((field): field is string => typeof field === "string") : [];
  return typeof stream.name === "string" && fields.length > 0 && typeof offer.purposeCode === "string"
    ? { purposeCode: offer.purposeCode, stream: { name: stream.name, fields } }
    : undefined;
}

const errorCodeOf = (body: unknown): string | undefined => {
  const error = object(body).error;
  if (typeof error === "string") return error;
  const code = object(error).code;
  return typeof code === "string" ? code : undefined;
};

/** An opened review admits the identity. Only the correlated, error-only protocol callback can refuse it. */
export async function openIdentityRequest(
  owner: Pick<PushedOwner, "openReview" | "shownRefusal" | "decideOpenReview">,
  start: string,
  expected: OwnerCallbackExpectation
): Promise<IdentityOpening> {
  const opened = await owner.openReview(start, undefined, expected);
  if (opened.outcome.kind === "awaiting-decision") {
    await owner.decideOpenReview("deny", opened).catch(() => undefined);
    return { admitted: true };
  }
  const url = opened.outcome.kind === "returned" && opened.arrivalUrl !== undefined ? URL.parse(opened.arrivalUrl) : null;
  const arrival = url && matchingOwnerCallback([url], 0, expected)?.searchParams;
  const errors = arrival ? arrival.getAll("error") : [];
  const error = errors[0];
  if (arrival && errors.length === 1 && error !== undefined && error.trim() !== "" && !arrival.has("code")) {
    return { admitted: false, refusal: { error }, errorCode: error };
  }
  const refusal = await owner.shownRefusal();
  const detail = refusal === undefined ? "" : ` ${ownerPageNoticeText(ownerPageNotice(refusal))}.`;
  return { undecided: `The owner's page ended as "${opened.outcome.kind}" with no deciding response.${detail}` };
}

/** The product's answer to the owner's opening of a pushed request that names a hosted identity. */
export type IdentityOpening =
  | { readonly admitted: true }
  | { readonly admitted: false; readonly refusal: Record<string, unknown>; readonly errorCode?: string }
  | { readonly undecided: string };

/**
 * The two hosted-identity members, or none when the run was given no document host or the kit declares no
 * `pushedRequest` route and `hostedClients.offer` terms. A target without them keeps the reason it had without them.
 */
export function hostedClientMembers(parts: HostedMemberParts): Pick<TargetAdapter, "offerUrlHostedClientIdentity" | "openUrlHostedClientDocument"> {
  const { run } = parts;
  const stateFile = documentHostStateFile();
  const push = run.parameters.routes?.pushedRequest;
  const terms = offerTermsOf(run);
  if (stateFile === undefined || !push || !terms) return {};
  const shared = new SharedDocumentHost(stateFile);

  const offer = async (request: Offer): Promise<Outcome | null> => {
    // No host answering: the identity cannot be offered, which the suite reports as the missing member.
    const host: DocumentHost | undefined = await shared.get();
    if (!host) return null;
    const path = new URL(request.documentUrl).pathname;
    const before = host.fetches(path);
    const details = [
      {
        type: "https://pdpp.dev/data-access",
        source: { id: productSourceId(parts.run, await parts.sourceId()) },
        purpose_code: terms.purposeCode,
        access_mode: "continuous",
        streams: [{ name: terms.stream.name, fields: [...terms.stream.fields] }],
      },
    ];
    const values = {
      ...baseValues(run),
      clientId: request.documentUrl,
      redirectUri: request.redirectUri,
      state: randomUUID(),
      responseType: "code",
      codeChallenge: CHALLENGE,
      codeChallengeMethod: "S256",
      authorizationDetails: details,
      authorizationDetailsJson: JSON.stringify(details),
    };
    let pushed = await callRoute(push, values, routeContext(run));
    // A product that limits pushes says how long to wait; the same request is sent again (at most three times).
    for (let attempt = 0; attempt < 3 && pushed.reply.status === 429; attempt += 1) {
      const seconds = Number(pushed.reply.headers.get("retry-after") ?? "5");
      await new Promise((done) => setTimeout(done, Math.min(Math.max(Number.isFinite(seconds) ? seconds : 5, 1), 65) * 1000));
      pushed = await callRoute(push, values, routeContext(run));
    }
    const { reply } = pushed;
    const errorCode = errorCodeOf(reply.json);
    const pushedOk = reply.status >= 200 && reply.status < 300 && errorCode === undefined && typeof object(reply.json).request_uri === "string";
    // The product fetches the document when the owner's page opens the request, not when it is pushed: the owner opens it, and the
    // product's answer to that opening is the identity decision. The owner then declines, so no grant is issued.
    const entry = run.parameters.addresses?.consentEntry;
    const requestUri = pushedOk ? object(reply.json).request_uri : undefined;
    if (typeof requestUri === "string" && entry !== undefined && parts.owner !== undefined) {
      const opening = await openIdentityRequest(await parts.owner(), declaredAddress(expandAddress(entry, { ...values, requestUri }, run.secrets), declaredOrigins(run), "consent entry address"), values);
      if ("undecided" in opening) {
        throw stop.fixture("identity-decision-shown", `A review or a refusal the product showed for the hosted identity; none was: ${opening.undecided}`);
      }
      // The product's answer is a page or a redirect, not a status of its own: an admitted identity keeps the push's status, a
      // refused one has none.
      return {
        accepted: opening.admitted,
        body: opening.admitted ? reply.json : opening.refusal,
        documentFetched: host.fetches(path) > before,
        ...(!opening.admitted && opening.errorCode === "unauthorized_client" && { policyDenied: true }),
        ...(!opening.admitted && opening.errorCode && { errorCode: opening.errorCode }),
        request: reply.evidence.request,
        ...(opening.admitted && { status: reply.status }),
      };
    }
    const accepted = pushedOk;
    return {
      accepted,
      body: reply.json,
      documentFetched: host.fetches(path) > before,
      // Local admission policy answers `unauthorized_client` before any fetch; it is not a refusal of the identity form.
      ...(errorCode === "unauthorized_client" && { policyDenied: true }),
      ...(errorCode && { errorCode }),
      request: reply.evidence.request,
      status: reply.status,
    };
  };

  const open = async (): Promise<Hosted | null> => {
    const host = await shared.get();
    if (!host) return null;
    const document = host.publish("");
    return { url: document.url, setBody: (body) => document.set(body), close: async () => document.drop() };
  };

  return { offerUrlHostedClientIdentity: offer, openUrlHostedClientDocument: open };
}
