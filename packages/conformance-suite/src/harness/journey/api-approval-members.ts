// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Target members for a product whose owner approves through its own routes (adapter contract: flow `api-approval`). Each
// member runs the same steps the authorization journey runs for a grant (api-approval.ts): the suite starts the request as
// the client, reads and compares the review, sends the owner's decision and redeems the code with PKCE. The kit names the
// routes and where each reply carries a value; every value a case judges is the product's own reply.
//
// A member whose routes the kit does not declare is left out, so the case that needs it stops on the member's name, as it
// did before this file. A request the shared steps cannot send as the case asked it (a view or client claims)
// gets no grant: the member answers null and the case is not run, rather than judged on a grant it did not ask for.

import { stop } from "../case-stop.ts";
import type { GrantRequest, IssuedGrant, RefreshableGrant, RefreshRefusal, StagedApproval } from "../adapter.ts";
import type { CapturedRequest } from "../http-evidence-shape.ts";
import type { ResourceStreamSelection } from "../families/resources.ts";
import type { RequestingClient } from "../families/flip-auth-pushed-approval.ts";
import { returnedGrantStreams } from "../grant-readback.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, type RouteReply, type RouteTemplate } from "../kit/route-template.ts";
import { REQUIRED_GRANT_VERSION } from "../grant-schema.ts";
import { ProductAnswer } from "../product-answer.ts";
import { kitEndGrant } from "../seed/grant-end.ts";
import { type ApiDecision, type ApiRequestTerms, type ApiStage, productSourceId, sentRequestOf, sourceAliasOf, stageByApi } from "./api-approval.ts";
import { grantedHandles } from "./authorization-journey.ts";

/** What the members need from the run: the client the journey registered, the owner's session, the source the suite seeded. */
export interface ApiApprovalMemberParts {
  readonly run: KitRun;
  /** The client that asks: the kit's `client`, or the one a case names (`GrantRequest.client`). */
  readonly client: (name?: string) => Promise<RequestingClient>;
  readonly session: () => Promise<{ readonly cookie: string; readonly origin: string } | undefined>;
  readonly sourceId: () => Promise<string>;
  /**
   * The run's launcher `fault` verb, when the run offers it (adapter contract 6.4): changes the stored record of one grant on
   * the running instance and brings the product back. Resolved late, because the run says whether it offers the verb only
   * once it is open.
   */
  readonly storedFault?: () => Promise<StoredFaultVerb | undefined>;
  /** The owner's grant list row for one grant, as the kit's own view declaration decodes it; undefined when the list does not show it. */
  readonly ownerGrantRow?: (grantId: string) => Promise<Readonly<Record<string, unknown>> | undefined>;
}

export type StoredFaultVerb = (change: string, grantId: string, selector?: string) => Promise<unknown>;

export interface ApiApprovalMembers {
  readonly issueGrant: (wanted: GrantRequest) => Promise<IssuedGrant | null>;
  readonly issueRefreshableGrant: (wanted: GrantRequest) => Promise<RefreshableGrant | null>;
  readonly stageApproval: (wanted: GrantRequest) => Promise<StagedApproval | null>;
  /**
   * The owner's ordinary approval of a fresh request, stopping before the code is redeemed: the grant the approval created
   * (when the product's decision answer names it) and the ordinary code exchange.
   */
  readonly stageUnredeemed: (wanted: GrantRequest) => Promise<{ readonly grantId?: string; readonly attempt: () => Promise<{ readonly status: number; readonly body: unknown; readonly request: CapturedRequest }> } | null>;
  readonly reviewExchange: (handle: string) => { readonly request: CapturedRequest; readonly status: number } | undefined;
  readonly reviewedStreams: (handle: string) => Promise<readonly { readonly name: string; readonly fields: readonly string[] }[] | null>;
  readonly revokeGrant?: (grantId: string) => Promise<void>;
  readonly grantWithSchemaVersion?: (version: string, wanted: GrantRequest) => Promise<{ readonly accessToken: string; readonly grantId: string } | null>;
}

/** True when a route carries the placeholder, required or optional. */
export const routeCarries = (route: RouteTemplate | undefined, name: string): boolean =>
  route !== undefined && (JSON.stringify(route).includes(`{${name}}`) || JSON.stringify(route).includes(`{${name}?}`));

/** The request a case asked for, as the shared steps send it: streams (by fields or by view), time window, terms and the client's claims. */
function requestOf(wanted: GrantRequest): { readonly selection: ResourceStreamSelection[]; readonly terms: ApiRequestTerms } {
  return {
    selection: wanted.streams.map((stream) => ({
      name: stream.name,
      fields: [...stream.fields],
      instanceIds: [],
      ...(stream.resources && { resources: [...stream.resources] }),
      ...(stream.view !== undefined && { view: stream.view }),
      // The window the case asked for, on the stream's own declared consent-time field (the product freezes that field into the grant).
      ...(wanted.timeConstraint && (wanted.timeConstraint.from !== undefined || wanted.timeConstraint.to !== undefined) && {
        timeRange: { ...(wanted.timeConstraint.from !== undefined && { since: wanted.timeConstraint.from }), ...(wanted.timeConstraint.to !== undefined && { until: wanted.timeConstraint.to }) },
      }),
    })),
    terms: {
      ...(wanted.accessMode && { accessMode: wanted.accessMode }),
      ...(wanted.purposeCode && { purposeCode: wanted.purposeCode }),
      ...(wanted.retention && { retention: wanted.retention }),
      ...(wanted.clientClaims?.commitments?.length && { clientClaims: { commitments: [...wanted.clientClaims.commitments] } }),
    },
  };
}

const lowerHeaders = (headers: Headers): Record<string, string> => Object.fromEntries([...headers].map(([name, value]) => [name.toLowerCase(), value]));

/** The grant a token reply carried, with the exchange that carried it. Streams fall back to the request only when the reply names none. */
function issuedOf(decided: Extract<ApiDecision, { kind: "granted" }>, wanted: GrantRequest): IssuedGrant {
  const { grant, exchanged } = decided;
  const tokenRequest = sentRequestOf(exchanged);
  return {
    grantId: grant.grantId,
    accessToken: grant.token,
    streams: returnedGrantStreams(grant.issuedGrant, grant.grantId) ?? wanted.streams.map(({ name, fields }) => ({ name, fields: [...fields] })),
    ...(grant.issuedGrant !== undefined && { rawGrant: grant.issuedGrant, rawGrantExchange: { request: tokenRequest, status: exchanged.reply.status } }),
    tokenRequest,
    tokenResponseBody: exchanged.reply.json,
    tokenResponseHeaders: lowerHeaders(exchanged.reply.headers),
    tokenResponseStatus: exchanged.reply.status,
    issuanceCapture: exchanged.reply,
  };
}

/** The members, or undefined when the product's owner does not approve by its own routes. */
export function apiApprovalMembers(parts: ApiApprovalMemberParts): ApiApprovalMembers | undefined {
  const { run } = parts;
  const routes = run.parameters.routes ?? {};
  if (run.parameters.authorizationEntry?.flow !== "api-approval" || !(routes.authorizeRequest && routes.reviewRead && routes.reviewDecision && routes.tokenExchange)) {
    return undefined;
  }
  return approvalMembersOver({
    run,
    client: parts.client,
    requestRoute: routes.authorizeRequest,
    tokenExchange: routes.tokenExchange,
    ...(parts.storedFault && { storedFault: parts.storedFault }),
    ...(parts.ownerGrantRow && { ownerGrantRow: parts.ownerGrantRow }),
    sourceId: parts.sourceId,
    stage: async ({ selection, terms, values, client }) =>
      stageByApi(selection, {
        clientId: client.id,
        redirectUri: client.redirectUri,
        run,
        session: await parts.session(),
        sourceId: await parts.sourceId(),
        handlesOf: grantedHandles,
        terms,
        ...(values && { values }),
      }),
  });
}

/** One request staged by an entry: the case's streams and terms, the case's route values, and the client that asks. */
export interface StageInput {
  readonly selection: ResourceStreamSelection[];
  readonly terms: ApiRequestTerms;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly client: Awaited<ReturnType<ApiApprovalMemberParts["client"]>>;
  /** The kit identity that approves, when the case named one (`GrantRequest.owner`). */
  readonly owner?: GrantRequest["owner"];
}

/**
 * The grant members over one entry's staging. Each entry (api-approval: the request on the kit's own route; pushed
 * authorization request: the request pushed and the owner on the product's page) only says how a request is started and
 * decided; issuing, refreshing, staging, the review reads and the schema-version grant are the same steps for both.
 */
export function approvalMembersOver(parts: {
  readonly run: KitRun;
  readonly client: ApiApprovalMemberParts["client"];
  /** The route the client's request is sent on; a grant version is asked for only when this route carries it. */
  readonly requestRoute: RouteTemplate;
  /** The client's token route: the refresh request is sent to its address, as its actor. */
  readonly tokenExchange: RouteTemplate;
  readonly stage: (input: StageInput) => Promise<ApiStage>;
  /** The launcher's stored-grant fault, for a product that never issues a grant at a version it does not support. */
  readonly storedFault?: ApiApprovalMemberParts["storedFault"];
  readonly ownerGrantRow?: ApiApprovalMemberParts["ownerGrantRow"];
  /** The seeded source: an ending the product refuses under the owner's own credential is sent again under one minted for it. */
  readonly sourceId?: () => Promise<string>;
}): ApiApprovalMembers {
  const { run, tokenExchange } = parts;
  const reviews = new Map<string, RouteReply>();

  const stage = async (wanted: GrantRequest, given?: Readonly<Record<string, unknown>>): Promise<{ readonly staged: ApiStage; readonly clientId: string } | null> => {
    const asked = requestOf(wanted);
    const values = wanted.ownerExpiresAt === undefined ? given : { ...given, ownerExpiresAt: wanted.ownerExpiresAt };
    const client = await parts.client(wanted.client);
    const staged = await parts.stage({ selection: asked.selection, terms: asked.terms, client, ...(values && { values }), ...(wanted.owner !== undefined && { owner: wanted.owner }) });
    reviews.set(staged.sessionId, staged.read);
    return { staged, clientId: client.id };
  };

  const issue = async (wanted: GrantRequest, values?: Readonly<Record<string, unknown>>) => {
    const staged = await stage(wanted, values);
    if (staged === null) return null;
    const decided = await staged.staged.decide("approve");
    if (decided.kind !== "granted") {
      // The product refused an approval the owner gave: its answer, as the journey reports it.
      const reply = decided.kind === "approval-refused" ? decided.decided.reply : undefined;
      throw new ProductAnswer("issueGrant", { status: reply?.status ?? 0, body: reply?.json ?? decided });
    }
    return decided;
  };

  /** RFC 6749 section 6: the client's refresh request, sent to the token address the kit names, as the actor it names. */
  const refreshWith = async (client: Pick<RequestingClient, "authenticate" | "id">, refreshToken: string): Promise<RefreshableGrant | RefreshRefusal | null> => {
    const refresh: RouteTemplate = {
      as: tokenExchange.as,
      method: "POST",
      url: tokenExchange.url,
      // A confidential client presents its secret on the refresh as on the code exchange: the suite adds the header (route-template.ts).
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=refresh_token&refresh_token={refreshToken}&client_id={clientId}",
    };
    const sent = await callRoute(
      refresh,
      { ...baseValues(run), clientId: encodeURIComponent(client.id), ...(client.authenticate !== undefined && { clientAuthentication: client.authenticate }), refreshToken: encodeURIComponent(refreshToken) },
      routeContext(run)
    );
    const body = plainObject(sent.reply.json);
    if (sent.reply.status >= 400 && sent.reply.status < 500) {
      const errorCode = text(body.error);
      return { refused: true, status: sent.reply.status, ...(errorCode && { errorCode }) };
    }
    return refreshableOf(client, sent, sent.reply.status);
  };

  const refreshableOf = (client: Pick<RequestingClient, "authenticate" | "id">, exchanged: RouteReply, status: number): RefreshableGrant | null => {
    const body = plainObject(exchanged.reply.json);
    const accessToken = text(body.access_token);
    const refreshToken = text(body.refresh_token);
    if (status !== 200 || accessToken === undefined) {
      throw new ProductAnswer("issueRefreshableGrant", { status, body: exchanged.reply.json });
    }
    // A token reply with no refresh token: this deployment issues none, and the case is not run.
    if (refreshToken === undefined) return null;
    return { accessToken, refreshToken, tokenResponseBody: exchanged.reply.json, refresh: (token) => refreshWith(client, token) };
  };

  const endGrant = kitEndGrant(
    run,
    parts.sourceId &&
      (async () => {
        const source = await (parts.sourceId as () => Promise<string>)();
        return { source, sourceAlias: sourceAliasOf(run, source) };
      })
  );
  return {
    issueGrant: async (wanted) => {
      const decided = await issue(wanted);
      return decided === null ? null : issuedOf(decided, wanted);
    },
    issueRefreshableGrant: async (wanted) => {
      const decided = await issue(wanted);
      return decided === null ? null : refreshableOf(await parts.client(wanted.client), decided.exchanged, decided.exchanged.reply.status);
    },
    stageApproval: async (wanted) => {
      const staged = await stage(wanted);
      if (staged === null) return null;
      const { staged: approval, clientId } = staged;
      let last: Extract<ApiDecision, { kind: "granted" }> | undefined;
      const approveOnce = async (revision?: string) => {
        const decided = await approval.decide("approve", revision);
        if (decided.kind === "granted") last = decided;
        return decided;
      };
      // The review's artifact as the product published it, where the kit says it sits in the review reply. Unparsed.
      // The reference format is the whole reply: the review with the revision that digests it and the request it answers.
      const wholeReply = run.parameters.approvalArtifactFormat === "reference-approval-review-v1" && "approval_review" in plainObject(approval.read.reply.json);
      const artifact = wholeReply ? approval.read.reply.json : approval.read.returned.artifact;
      return {
        handle: approval.sessionId,
        requestClientId: clientId,
        issuanceBinding: "oauth-rar",
        ...(approval.reviewDigest !== undefined && { reviewRevision: approval.reviewDigest }),
        ...(artifact !== undefined && { approvalArtifact: () => Promise.resolve(artifact) }),
        ...(artifact !== undefined && run.parameters.approvalArtifactFormat !== undefined && { approvalArtifactFormat: run.parameters.approvalArtifactFormat }),
        // The owner's own listing of the grant: a read, nothing is written. Its read state is the status the list shows.
        ...(parts.ownerGrantRow && {
          storedGrant: async (grantId: string) => {
            const row = await parts.ownerGrantRow?.(grantId);
            return row === undefined ? null : { rawGrant: { ...row, status: row.status ?? row.readState } };
          },
        }),
        approve: async (revision) => {
          const decided = await approveOnce(revision);
          return decided.kind === "granted" ? issuedOf(decided, wanted) : null;
        },
        approveWithTokenResponse: async (revision) => {
          const decided = await approveOnce(revision);
          if (decided.kind === "granted") {
            return { grant: issuedOf(decided, wanted), tokenResponseBody: decided.exchanged.reply.json };
          }
          if (decided.kind === "approval-refused") {
            // The OAuth form (`error` is the code) or Core's error envelope (`error.code`).
            const { error } = plainObject(decided.decided.reply.json);
            const code = text(error) ?? text(plainObject(error).code);
            return {
              grant: null,
              ...(code && { approvalRefusal: { code, status: decided.decided.reply.status, request: sentRequestOf(decided.decided) } }),
            };
          }
          return { grant: null };
        },
        replayLastCode: async () => {
          if (last === undefined) return null;
          const again = await last.redeemAgain();
          const body = plainObject(again.reply.json);
          const accessToken = text(body.access_token);
          const errorCode = text(body.error);
          return { status: again.reply.status, ...(accessToken && { accessToken }), ...(errorCode && { errorCode }) };
        },
      };
    },
    stageUnredeemed: async (wanted) => {
      const staged = await stage(wanted);
      if (staged === null) return null;
      const decided = await staged.staged.decide("approve", undefined, { withhold: true });
      if (decided.kind !== "unredeemed") {
        const reply = decided.kind === "approval-refused" ? decided.decided.reply : undefined;
        throw new ProductAnswer("issueGrant", { status: reply?.status ?? 0, body: reply?.json ?? decided });
      }
      return {
        ...(decided.grantId !== undefined && { grantId: decided.grantId }),
        attempt: async () => {
          const reply = await decided.exchange();
          return { status: reply.reply.status, body: reply.reply.json, request: reply.reply.evidence.request };
        },
      };
    },
    reviewExchange: (handle) => {
      const read = reviews.get(handle);
      return read && { request: sentRequestOf(read), status: read.reply.status };
    },
    reviewedStreams: (handle) => {
      const listed = reviews.get(handle)?.returned.streams;
      const rows = Array.isArray(listed) ? listed.map(plainObject) : [];
      // A stream whose fields the review does not list leaves the resolution unread, never an empty field list.
      const read = rows.map(({ name, fields }) => (typeof name === "string" && Array.isArray(fields) && fields.every((field) => typeof field === "string") ? { name, fields: fields as string[] } : undefined));
      return Promise.resolve(read.length > 0 && read.every((row) => row !== undefined) ? (read as { name: string; fields: string[] }[]) : null);
    },
    ...(endGrant && { revokeGrant: (grantId: string) => endGrant(grantId, "keep") }),
    // A product whose request route carries the grant version is asked for it. A product that refuses to issue one it does
    // not support is given an ordinary grant, and the run's launcher then rewrites that grant's stored version, as a
    // writer of another build would have left it (Core 7.4-2 puts the duty on the RS that enforces it, not on issuance).
    ...(routeCarries(parts.requestRoute, "grantVersion")
      ? {
          grantWithSchemaVersion: async (version: string, wanted: GrantRequest) => {
            const decided = await issue(wanted, { grantVersion: version });
            return decided === null ? null : { accessToken: decided.grant.token, grantId: decided.grant.grantId };
          },
        }
      : parts.storedFault && {
          grantWithSchemaVersion: async (version: string, wanted: GrantRequest) => {
            const decided = await issue(wanted);
            if (decided === null) return null;
            const issued = { accessToken: decided.grant.token, grantId: decided.grant.grantId };
            if (version === REQUIRED_GRANT_VERSION) return issued;
            const fault = await parts.storedFault?.();
            if (!fault) {
              throw stop.control(
                "grantWithSchemaVersion",
                "A launcher `fault` verb that changes the stored record of a grant and brings the product back (contract 6.4), or a request route that carries the grant version"
              );
            }
            await fault("grant-major", issued.grantId, version);
            return issued;
          },
        }),
  };
}

